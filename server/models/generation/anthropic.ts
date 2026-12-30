import type { TokenUsage } from '../../../shared/chat/tokenReceipt.ts'
import { generationError, type ServerError } from '../providerErrors.ts'
import {
  cachedInstructions,
  count,
  packetReader,
  receiveTier,
  updateOutput,
  type GenerationInput,
  type GenerationProtocol,
} from './protocol.ts'

type TextPart = { type?: string; text?: string; stop_reason?: string }
type ClaudeUsage = {
  input_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
  output_tokens?: number
  output_tokens_details?: { thinking_tokens?: number }
}
type Packet = {
  service_tier?: unknown
  stop_reason?: string
  error?: ServerError
  type?: string
  delta?: TextPart
  content?: TextPart[]
  message?: { usage?: ClaudeUsage }
  usage?: ClaudeUsage
}

function recordUsage(counts: TokenUsage, packet: Packet) {
  const usage = packet.message?.usage ?? packet.usage
  if (!usage) return
  const input = usage.input_tokens
  const created = usage.cache_creation_input_tokens ?? counts.cacheWrite ?? 0
  const cached = usage.cache_read_input_tokens ?? counts.cacheRead ?? 0
  if (count(usage.cache_read_input_tokens)) counts.cacheRead = cached
  if (count(usage.cache_creation_input_tokens)) counts.cacheWrite = created
  if (count(input) && count(created) && count(cached) && count(input + created + cached))
    counts.input = input + created + cached
  // The message_start count is provisional. message_delta reports the total.
  if (packet.type !== 'message_start')
    updateOutput(counts, usage.output_tokens, usage.output_tokens_details?.thinking_tokens)
}

export function anthropic(input: GenerationInput): GenerationProtocol {
  const { model, messages, schema, tier } = input
  const instructions = cachedInstructions(input)
  const { maxTokens } = input.config
  return {
    path: '/messages',
    body: {
      model,
      system: instructions,
      messages,
      stream: true,
      max_tokens: maxTokens,
      ...(schema ? { output_config: { format: { type: 'json_schema', schema } } } : {}),
    },
    consume: packetReader<Packet>((packet) => {
      receiveTier(tier, packet.service_tier)
      if (packet.error || packet.type === 'error') throw generationError()
      const text =
        packet.delta?.type === 'text_delta'
          ? packet.delta.text
          : packet.content
              ?.filter((p) => p.type === 'text')
              .map((p) => p.text)
              .join('')
      return {
        text,
        done: packet.type === 'message_stop',
        finish: packet.delta?.stop_reason ?? packet.stop_reason,
      }
    }, recordUsage),
  }
}
