import { AiError, type AiUsage, type ChatMessage, type ProviderResult } from '../types'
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

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages'
const ANTHROPIC_VERSION = '2023-06-01'

interface AnthropicContentBlock {
  type?: string
  text?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
}

interface AnthropicResponse {
  content?: AnthropicContentBlock[]
  usage?: { input_tokens?: number; output_tokens?: number }
}

/**
 * Anthropic's Messages API requires strictly alternating roles that
 * begin with `user`. Merge consecutive turns, then drop any leading
 * assistant turns (an agent greeting before the customer said anything)
 * so the transcript always starts on the customer. Guarantees a valid,
 * non-empty payload.
 */
function normalizeForAnthropic(messages: ChatMessage[]): ChatMessage[] {
  const merged = mergeConsecutive(messages)
  while (merged.length > 0 && merged[0].role === 'assistant') {
    merged.shift()
  }
  if (merged.length === 0) {
    return [{ role: 'user', content: '(The customer has not sent a message yet.)' }]
  }
  return merged
}

/**
 * Call Anthropic's Messages endpoint with the caller's own key.
 * Supports multi-turn tool calling when `tools` + `executeTool` are
 * provided; otherwise sends a single-shot request.
 */
export async function generateAnthropic(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs, tools, executeTool } =
    args

  const hasTools = Boolean(tools && tools.length > 0 && executeTool)
  const anthropicTools = hasTools
    ? tools!.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters,
      }))
    : undefined

  const conversation: Record<string, unknown>[] = normalizeForAnthropic(
    messages,
  ).map((m) => ({
    role: m.role,
    content: m.content,
  }))

  let totalUsage: AiUsage | null = null
  const maxIterations = hasTools ? MAX_TOOL_ITERATIONS : 1

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const isFinalIteration = iteration === maxIterations - 1
    const body: Record<string, unknown> = {
      model,
      system: systemPrompt,
      max_tokens: MAX_OUTPUT_TOKENS,
      messages: conversation,
    }
    if (anthropicTools) {
      body.tools = anthropicTools
      if (isFinalIteration && iteration > 0) {
        body.tool_choice = { type: 'none' }
      }
    }

    let res: Response
    try {
      res = await fetch(ANTHROPIC_URL, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw toNetworkError(err)
    }

    if (!res.ok) {
      throw await providerHttpError('Anthropic', res)
    }

    const data = (await res.json().catch(() => null)) as AnthropicResponse | null
    const stepUsage = normalizeUsage({
      prompt: data?.usage?.input_tokens,
      completion: data?.usage?.output_tokens,
    })
    totalUsage = addUsage(totalUsage, stepUsage)

    const blocks = data?.content ?? []
    const toolUseBlocks = blocks.filter(
      (b): b is Required<Pick<AnthropicContentBlock, 'id' | 'name'>> & AnthropicContentBlock =>
        b.type === 'tool_use' &&
        typeof b.id === 'string' &&
        typeof b.name === 'string',
    )

    if (
      hasTools &&
      executeTool &&
      toolUseBlocks.length > 0 &&
      iteration < maxIterations - 1
    ) {
      conversation.push({
        role: 'assistant',
        content: blocks,
      })

      const toolResults: Record<string, unknown>[] = []
      for (const tb of toolUseBlocks) {
        const input =
          tb.input && typeof tb.input === 'object' && !Array.isArray(tb.input)
            ? tb.input
            : {}
        let toolOutput: Record<string, unknown>
        try {
          toolOutput = await executeTool(tb.name, input)
        } catch (err) {
          toolOutput = {
            error: err instanceof Error ? err.message : 'Tool execution failed',
          }
        }
        toolResults.push({
          type: 'tool_result',
          tool_use_id: tb.id,
          content: JSON.stringify(toolOutput),
        })
      }

      conversation.push({
        role: 'user',
        content: toolResults,
      })
      continue
    }

    const text = blocks
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
      .trim()

    if (!text) {
      throw new AiError(t('ai.emptyResponse', { provider: 'Anthropic' }), {
        code: 'empty_response',
      })
    }
    return { text, usage: totalUsage }
  }

  throw new AiError(t('ai.emptyResponse', { provider: 'Anthropic' }), {
    code: 'empty_response',
  })
}
