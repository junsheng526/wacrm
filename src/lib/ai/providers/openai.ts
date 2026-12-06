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
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'

interface OpenAiToolCall {
  id?: unknown
  type?: unknown
  function?: {
    name?: unknown
    arguments?: unknown
  } | null
}

interface ValidatedOpenAiToolCall {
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

interface OpenAiResponse {
  choices?: {
    message?: {
      content?: string | null
      tool_calls?: OpenAiToolCall[]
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

function parseOpenAiToolCalls(
  toolCalls: OpenAiToolCall[] | undefined,
): ValidatedOpenAiToolCall[] {
  if (!Array.isArray(toolCalls)) return []
  const out: ValidatedOpenAiToolCall[] = []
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

/**
 * Call OpenAI's Chat Completions endpoint with the caller's own key.
 * Supports multi-turn tool calling when `tools` + `executeTool` are
 * provided; otherwise sends a single-shot request.
 */
export async function generateOpenAi(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs, tools, executeTool } =
    args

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
      max_completion_tokens: MAX_OUTPUT_TOKENS,
    }
    if (openAiTools) {
      body.tools = openAiTools
      body.tool_choice = isFinalIteration && iteration > 0 ? 'none' : 'auto'
    }

    let res: Response
    try {
      res = await fetch(OPENAI_URL, {
        method: 'POST',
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

    if (!res.ok) {
      throw await providerHttpError('OpenAI', res)
    }

    const data = (await res.json().catch(() => null)) as OpenAiResponse | null
    const stepUsage = normalizeUsage({
      prompt: data?.usage?.prompt_tokens,
      completion: data?.usage?.completion_tokens,
      total: data?.usage?.total_tokens,
    })
    totalUsage = addUsage(totalUsage, stepUsage)

    const message = data?.choices?.[0]?.message
    const validToolCalls = parseOpenAiToolCalls(message?.tool_calls)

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
      throw new AiError(t('ai.emptyResponse', { provider: 'OpenAI' }), {
        code: 'empty_response',
      })
    }
    return { text, usage: totalUsage }
  }

  throw new AiError(t('ai.emptyResponse', { provider: 'OpenAI' }), {
    code: 'empty_response',
  })
}
