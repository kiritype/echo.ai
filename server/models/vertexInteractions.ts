import type { ModelConfig, ModelInfo, Turn, Settings } from '../../shared/types.ts'
import type { TokenUsage } from '../../shared/chat/tokenReceipt.ts'
import { catalogModelId } from '../../shared/models/modelCatalog.ts'
import { interactionsSupport } from '../../shared/models/cacheOptimization.ts'
import { supportsEffort } from '../../shared/models/reasoning.ts'
import { vertexTarget } from '../../shared/models/vertexTarget.ts'

export class InteractionsError extends Error {
  readonly usage?: TokenUsage

  constructor(usage?: TokenUsage) {
    super('모델의 응답 생성 중 오류가 발생했습니다.')
    this.usage = usage
  }
}

function step(type: 'user_input' | 'model_output' | 'system_input', text: string) {
  return { type, content: [{ type: 'text', text }] }
}

// https://docs.cloud.google.com/gemini/platform/models/capabilities/interactions/developer-guide
// system_input is a v1beta1 preview. Reconstruct each request locally to avoid
// carrying a previous retry's instructions, a deleted turn or a stale memory.
export function interactionsRequest(
  config: ModelConfig & Pick<Settings, 'featureCatalog'> & { info?: ModelInfo },
  system: string,
  turns: Turn[],
  prefixLength: number,
) {
  const target = vertexTarget(config.baseUrl)
  const model = catalogModelId(config)
  if (!target || !interactionsSupport(config, config.featureCatalog))
    throw new Error('Vertex AI 글로벌 연결과 입력 캐시 최적화 지원 모델을 확인하세요.')
  if (
    !Number.isSafeInteger(prefixLength) ||
    prefixLength <= 0 ||
    prefixLength >= system.length ||
    turns.at(-1)?.role !== 'user' ||
    turns.some((turn, i) => turn.role !== (i % 2 ? 'assistant' : 'user'))
  )
    throw new Error('캐시 최적화에 필요한 고정 지침과 대화 순서를 확인하세요.')

  const input = turns.map(({ role, content }) =>
    step(role === 'user' ? 'user_input' : 'model_output', content),
  )
  input.splice(input.length - 1, 0, step('system_input', system.slice(prefixLength)))
  const effort = config.reasoningEffort
  return {
    path: `https://aiplatform.googleapis.com/v1beta1/projects/${target.project}/locations/global/interactions`,
    body: {
      model,
      store: false,
      stream: true,
      system_instruction: system.slice(0, prefixLength),
      input,
      generation_config: {
        max_output_tokens: config.maxTokens,
        // Carbon ignores sampling parameters. Preserve the selected reasoning level.
        ...(effort && supportsEffort(config, effort, config.info) && { thinking_level: effort }),
      },
    },
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

// Carbon reports visible output and reasoning separately. The receipt's output
// is their billable sum. A missing detail is distinct from an explicit zero.
function usageOf(value: unknown): TokenUsage | undefined {
  if (!record(value)) return
  const {
    total_input_tokens: input,
    total_cached_tokens: cached,
    total_output_tokens: visible,
    total_thought_tokens: reasoning,
    total_tokens: total,
    total_tool_use_tokens: tools = 0,
  } = value
  const usage: TokenUsage = {}
  if (count(input)) usage.input = input
  if (count(cached) && count(input) && cached <= input) usage.cacheRead = cached
  if (count(visible)) usage.visible = visible
  if (count(reasoning)) usage.reasoning = reasoning
  if (count(visible) && count(reasoning) && count(visible + reasoning)) {
    usage.output = visible + reasoning
  } else if (count(total) && count(input) && count(tools)) {
    const generated = total - input - tools
    if (generated >= (usage.visible ?? usage.reasoning ?? 0)) usage.output = generated
  }
  if (Object.keys(usage).length) return usage
}

type StreamPart = { text?: string; usage?: TokenUsage; done?: boolean; limit?: boolean }

// https://docs.cloud.google.com/gemini/platform/reference/models/interactions-api
// A thought step can also contain text. Only stream deltas of model_output
// steps, never the full history repeated by a terminal interaction.
export class InteractionsStream {
  private outputs = new Set<number>()
  private finished = false

  consume(event: unknown): StreamPart {
    if (!record(event)) throw new InteractionsError()
    const { event_type: type, index, step, delta } = event
    const interaction = record(event.interaction) ? event.interaction : event
    if (
      type === 'error' ||
      event.error ||
      interaction.error ||
      interaction.status === 'failed' ||
      interaction.status === 'cancelled' ||
      interaction.status === 'requires_action'
    )
      throw new InteractionsError(usageOf(interaction.usage))
    if (this.finished) return {}
    switch (type) {
      case 'interaction.created':
      case 'interaction.status_update':
        return {}
      case 'step.start':
        if (!count(index) || !record(step) || typeof step.type !== 'string') throw new InteractionsError()
        if (step.type === 'model_output') this.outputs.add(index)
        else this.outputs.delete(index)
        return {}
      case 'step.delta':
        if (!count(index) || !record(delta) || typeof delta.type !== 'string') throw new InteractionsError()
        if (this.outputs.has(index) && delta.type === 'text') {
          if (typeof delta.text !== 'string') throw new InteractionsError()
          return { text: delta.text }
        }
        return {}
      case 'step.stop':
        if (!count(index)) throw new InteractionsError()
        this.outputs.delete(index)
        return {}
      case 'interaction.completed': {
        const usage = usageOf(interaction.usage)
        const limit = interaction.status === 'incomplete'
        if (!limit && interaction.status !== 'completed') throw new InteractionsError(usage)
        this.finished = true
        return { done: true, limit, usage }
      }
      default:
        throw new InteractionsError()
    }
  }
}
