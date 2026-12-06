import { AiError, type AiUsage, type ProviderResult } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  addUsage,
  MAX_TOOL_ITERATIONS,
  mergeConsecutive,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

const PRIVATE_HOST_ALLOWLIST_ENV = 'AI_PROVIDER_ALLOWED_PRIVATE_HOSTS'

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

function allowedPrivateHosts(): Set<string> {
  return new Set(
    (process.env[PRIVATE_HOST_ALLOWLIST_ENV] ?? '')
      .split(',')
      .map(normalizeHost)
      .filter(Boolean),
  )
}

export function normalizeOpenAiCompatibleBaseUrl(baseUrl: string): string {
  const value = baseUrl.trim().replace(/\/+$/, '')
  if (!value) {
    throw new AiError(t('ai.compatBaseUrlRequired'), {
      code: 'invalid_base_url',
      status: 400,
    })
  }

  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new AiError(t('ai.compatBaseUrlInvalid'), {
      code: 'invalid_base_url',
      status: 400,
    })
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AiError(t('ai.compatBaseUrlProtocol'), {
      code: 'invalid_base_url',
      status: 400,
    })
  }

  if (
    parsed.protocol === 'http:' &&
    !allowedPrivateHosts().has(normalizeHost(parsed.hostname))
  ) {
    throw new AiError(
      t('ai.compatBaseUrlHttpsRequired', { envVar: PRIVATE_HOST_ALLOWLIST_ENV }),
      {
        code: 'invalid_base_url',
        status: 400,
      },
    )
  }

  if (parsed.username || parsed.password) {
    throw new AiError(t('ai.compatBaseUrlCredentials'), {
      code: 'invalid_base_url',
      status: 400,
    })
  }

  if (parsed.search || parsed.hash) {
    throw new AiError(t('ai.compatBaseUrlQuery'), {
      code: 'invalid_base_url',
      status: 400,
    })
  }

  const normalized = parsed.toString().replace(/\/+$/, '')
  return normalized.endsWith('/chat/completions')
    ? normalized
    : `${normalized}/chat/completions`
}

interface OpenAiCompatToolCall {
  id?: unknown
  type?: unknown
  function?: {
    name?: unknown
    arguments?: unknown
  } | null
}

interface ValidatedCompatToolCall {
  id: string
  name: string
  input: Record<string, unknown>
  raw: {
    id: string
    type: 'function'
    function: {
      name: string
      arguments: string
    }
  }
}

interface OpenAiCompatibleResponse {
  choices?: {
    message?: {
      content?: string | null
      tool_calls?: OpenAiCompatToolCall[]
    }
  }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
}

function safeParseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function parseCompatToolCalls(
  toolCalls: OpenAiCompatToolCall[] | undefined,
): ValidatedCompatToolCall[] {
  if (!Array.isArray(toolCalls)) return []
  const out: ValidatedCompatToolCall[] = []
  for (const tc of toolCalls) {
    if (!tc || typeof tc !== 'object') continue
    const id = typeof tc.id === 'string' ? tc.id : ''
    const fnName =
      tc.function && typeof tc.function.name === 'string'
        ? tc.function.name.trim()
        : ''
    if (!id || !fnName) continue

    const rawArgs = tc.function?.arguments
    let input: Record<string, unknown>
    let serializedArgs: string
    if (typeof rawArgs === 'string') {
      input = safeParseJsonObject(rawArgs)
      serializedArgs = rawArgs
    } else if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
      input = rawArgs as Record<string, unknown>
      serializedArgs = JSON.stringify(input)
    } else {
      input = {}
      serializedArgs = '{}'
    }

    out.push({
      id,
      name: fnName,
      input,
      raw: {
        id,
        type: 'function',
        function: { name: fnName, arguments: serializedArgs },
      },
    })
  }
  return out
}

export async function generateOpenAiCompatible(
  args: ProviderArgs,
): Promise<ProviderResult> {
  const {
    apiKey,
    model,
    systemPrompt,
    messages,
    timeoutMs,
    baseUrl,
    tools,
    executeTool,
  } = args
  const endpoint = normalizeOpenAiCompatibleBaseUrl(baseUrl ?? '')

  let deliverable = false
  try {
    deliverable = await isDeliverableUrl(endpoint, {
      allowPrivateHosts: allowedPrivateHosts(),
    })
  } catch {
    deliverable = false
  }

  if (!deliverable) {
    throw new AiError(
      t('ai.compatBlockedUrl', { envVar: PRIVATE_HOST_ALLOWLIST_ENV }),
      {
        code: 'blocked_url',
        status: 400,
      },
    )
  }

  const hasTools = Boolean(tools && tools.length > 0 && executeTool)
  const openAiTools = hasTools
    ? tools!.map((tool) => ({
        type: 'function' as const,
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }))
    : undefined

  const conversation: Record<string, unknown>[] = [
    { role: 'system', content: systemPrompt },
    ...mergeConsecutive(messages).map((m) => ({
      role: m.role,
      content: m.content,
    })),
  ]

  let totalUsage: AiUsage | null = null
  const maxIterations = hasTools ? MAX_TOOL_ITERATIONS : 1

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const isFinalIteration = iteration === maxIterations - 1
    const body: Record<string, unknown> = {
      model,
      messages: conversation,
      max_tokens: MAX_OUTPUT_TOKENS,
    }
    if (openAiTools) {
      body.tools = openAiTools
      body.tool_choice = isFinalIteration && iteration > 0 ? 'none' : 'auto'
    }

    let res: Response
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw toNetworkError(err)
    }

    if (!res.ok) throw await providerHttpError('OpenAI-compatible provider', res)

    const data = (await res
      .json()
      .catch(() => null)) as OpenAiCompatibleResponse | null
    const stepUsage = normalizeUsage({
      prompt: data?.usage?.prompt_tokens,
      completion: data?.usage?.completion_tokens,
      total: data?.usage?.total_tokens,
    })
    totalUsage = addUsage(totalUsage, stepUsage)

    const message = data?.choices?.[0]?.message
    const validToolCalls = parseCompatToolCalls(message?.tool_calls)

    if (
      hasTools &&
      executeTool &&
      validToolCalls.length > 0 &&
      !isFinalIteration
    ) {
      conversation.push({
        role: 'assistant',
        content: message?.content ?? null,
        tool_calls: validToolCalls.map((tc) => tc.raw),
      })

      for (const tc of validToolCalls) {
        let toolOutput: Record<string, unknown>
        try {
          toolOutput = await executeTool(tc.name, tc.input)
        } catch (err) {
          toolOutput = {
            error: err instanceof Error ? err.message : 'Tool execution failed',
          }
        }
        conversation.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(toolOutput),
        })
      }
      continue
    }

    const text = message?.content
    if (!text || typeof text !== 'string' || !text.trim()) {
      throw new AiError(
        t('ai.emptyResponse', { provider: 'OpenAI-compatible provider' }),
        {
          code: 'empty_response',
        },
      )
    }

    return { text, usage: totalUsage }
  }

  throw new AiError(
    t('ai.emptyResponse', { provider: 'OpenAI-compatible provider' }),
    {
      code: 'empty_response',
    },
  )
}
