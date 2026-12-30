import type { Provider } from '../../../shared/models/config.ts'
import type { TokenUsage } from '../../../shared/chat/tokenReceipt.ts'
import { routerParameters } from '../../../shared/models/openRouterReasoning.ts'
import { supportsEffort } from '../../../shared/models/reasoning.ts'
import { ProviderError, generationError, routerError, type ServerError } from '../providerErrors.ts'
import {
  cachedInstructions,
  checkFlex,
  packetReader,
  receiveTier,
  updateInput,
  updateOutput,
  type GenerationInput,
  type GenerationProtocol,
} from './protocol.ts'

type Completion = {
  annotations?: unknown
  content?: string | null
  reasoning?: string
  reasoning_content?: string
  reasoning_details?: unknown[]
  refusal?: string
}
type Packet = {
  service_tier?: unknown
  error?: ServerError
  type?: string
  choices?: { delta?: Completion; message?: Completion; finish_reason?: string; error?: ServerError }[]
  usage?: {
    prompt_tokens?: number
    cost?: number
    server_tool_use_details?: { web_search_requests?: number }
    prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number }
    completion_tokens?: number
    completion_tokens_details?: { reasoning_tokens?: number }
  }
}

function recordUsage(provider: Provider, counts: TokenUsage, packet: Packet) {
  const usage = packet.usage
  if (!usage) return
  updateInput(
    counts,
    usage.prompt_tokens,
    usage.prompt_tokens_details?.cached_tokens,
    usage.prompt_tokens_details?.cache_write_tokens,
  )
  if (
    provider === 'openrouter' &&
    typeof usage.cost === 'number' &&
    Number.isFinite(usage.cost) &&
    usage.cost >= 0
  )
    counts.costUsd = usage.cost
  updateOutput(counts, usage.completion_tokens, usage.completion_tokens_details?.reasoning_tokens)
}

// Keep only a boolean, never the model's private reasoning.
class RouterReply {
  reasoning = false

  inspect(packet: Packet) {
    const choice = packet.choices?.[0]
    if (packet.error || choice?.error || packet.type === 'error' || choice?.finish_reason === 'error')
      throw routerError(packet.error ?? choice?.error)
    const part = choice?.delta ?? choice?.message
    if (choice?.finish_reason === 'content_filter' || part?.refusal)
      throw new ProviderError('OpenRouter 모델 제공업체의 콘텐츠 필터로 답변이 제한되었습니다.')
    this.reasoning ||= !!(part?.reasoning || part?.reasoning_content || part?.reasoning_details?.length)
  }

  empty(maxTokens: number, reachedLimit: boolean, memory: boolean, counts: TokenUsage) {
    const format = (n: number) => n.toLocaleString('ko-KR')
    const destination = memory
      ? '채팅방 설정 → 입출력에서 기억 총 출력 한도를'
      : '채팅방 설정 → 입출력에서 총 출력 한도를'
    const limit = reachedLimit || (counts.output ?? 0) >= maxTokens
    const start = limit
      ? `OpenRouter가 답변을 쓰기 전에 출력 한도(${format(maxTokens)}토큰)에 도달했습니다.`
      : 'OpenRouter가 답변 본문을 보내지 않았습니다.'
    if (counts.reasoning || this.reasoning) {
      const usage =
        counts.output && counts.reasoning
          ? `출력 ${format(counts.output)}토큰 중 ${format(counts.reasoning)}토큰을 추론에 썼습니다.`
          : '추론만 수신했습니다.'
      return new ProviderError(
        `${start} ${usage} ${destination} 늘려 보세요. 지원 모델은 추론 강도도 낮출 수 있습니다.`,
      )
    }
    if (limit) return new ProviderError(`${start} ${destination} 늘려 보세요.`)
    return new ProviderError(`${start} OpenRouter 로그에서 종료 사유와 요청 제한 여부를 확인하세요.`)
  }
}

function terminalError(packet: Packet) {
  const choice = packet.choices?.[0]
  return !!(packet.error || packet.type === 'error' || choice?.error || choice?.finish_reason)
}

// Keep compatible servers on their supported subset of Chat Completions.
// OpenRouter uses the same wire format even when routing a different family.
export function chatCompletions(input: GenerationInput): GenerationProtocol {
  const { config, model, messages, schema, usage, tier, search } = input
  const { provider, temperature, maxTokens, reasoningEffort } = config
  const effort = supportsEffort(config, reasoningEffort, config.info) ? reasoningEffort : undefined
  const instructions = cachedInstructions(input)
  const router = provider === 'openrouter' ? new RouterReply() : undefined
  const engine = search?.routerEngine
  const openai = provider === 'openai'
  const reasoning =
    openai && (/^(?:o\d|gpt-(?:[5-9]|sol))/i.test(model) || !!config.info?.reference?.levels?.length)
  if (
    provider === 'openrouter' &&
    typeof config.routerReasoning === 'number' &&
    config.routerReasoning >= maxTokens
  )
    throw new ProviderError('모델 배정의 추론 예산은 현재 총 출력 한도보다 작아야 합니다.')
  return {
    path: '/chat/completions',
    body: {
      model,
      messages: [{ role: reasoning ? 'developer' : 'system', content: instructions }, ...messages],
      stream: true,
      // OpenRouter always includes usage. Other compatible servers may reject this field.
      ...(usage && (openai || provider === 'lmstudio') ? { stream_options: { include_usage: true } } : {}),
      ...(openai && effort ? { reasoning_effort: effort } : {}),
      ...(provider === 'lmstudio' && config.disableReasoning ? { reasoning_effort: 'none' } : {}),
      ...(provider === 'openrouter' ? routerParameters(model, config.routerReasoning) : {}),
      ...(schema && provider === 'openrouter' ? { provider: { require_parameters: true } } : {}),
      ...(schema && provider !== 'custom'
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'record_memory', strict: true, schema },
            },
          }
        : {}),
      ...(reasoning ? {} : { temperature }),
      ...(openai ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
      ...(engine && { tools: [{ type: 'openrouter:web_search', parameters: { engine } }] }),
      ...(tier && (openai || router) && { service_tier: tier.requested === 'flex' ? 'flex' : 'default' }),
    },
    consume: packetReader<Packet>(
      (packet) => {
        const choice = packet.choices?.[0]
        search?.observeRouter(
          choice?.delta?.annotations ?? choice?.message?.annotations,
          packet.usage?.server_tool_use_details?.web_search_requests,
        )
        receiveTier(tier, packet.service_tier)
        checkFlex(tier, packet.error?.code ?? choice?.error?.code)
        router?.inspect(packet)
        if (packet.error || packet.type === 'error') throw generationError()
        return {
          text: choice?.delta?.content ?? choice?.message?.content,
          done: !!choice?.finish_reason,
          finish: choice?.finish_reason,
        }
      },
      (counts, packet) => recordUsage(provider, counts, packet),
      terminalError,
    ),
    emptyError(reachedLimit, counts) {
      if (router) return router.empty(maxTokens, reachedLimit, !!schema, counts)
      if (reachedLimit && provider === 'lmstudio')
        return new ProviderError(
          '답변을 쓰기 전에 출력 한도에 도달했습니다. 채팅방 설정 → 입출력에서 총 출력 한도를 늘리거나 지원 모델의 추론을 끄세요.',
        )
    },
  }
}
