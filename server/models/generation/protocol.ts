import type { ModelConfig, Turn } from '../../../shared/models/config.ts'
import type { TokenUsage } from '../../../shared/chat/tokenReceipt.ts'
import type { MemoryFinish } from '../../../shared/chat/memoryOutput.ts'
import type { ModelInfo, Settings } from '../../../shared/types.ts'
import type { FlexInfo, RequestedTier, ServiceTier } from '../../../shared/models/serviceTier.ts'
import { roomCacheMode, type PromptCache } from '../../../shared/models/promptCache.ts'
import { flexUnavailable, generationError, ProviderError } from '../providerErrors.ts'
import type { SearchChat } from '../searchChat.ts'

export type CacheRequest =
  | { preference: PromptCache; prefixLength?: number; mode?: never }
  | { mode: 'interactions'; prefixLength?: number; preference?: never }
export type GenerationConfig = ModelConfig &
  Pick<Settings, 'featureCatalog'> & {
    info?: ModelInfo
    onMemoryFinish?: (reason?: MemoryFinish) => void
    onIncompleteAnswer?: (reason: 'limit' | 'incomplete') => void
  }
export type TierRequest = {
  requested: RequestedTier
  info?: FlexInfo
  received: (actual: ServiceTier) => void
}

export type GenerationInput = {
  config: GenerationConfig
  model: string
  system: string
  messages: Turn[]
  schema?: object
  usage: boolean
  cache?: CacheRequest
  tier?: TierRequest
  search?: SearchChat
}

type StreamState = { counts: TokenUsage; json: boolean; report: (usage: TokenUsage) => void }
type Frame = { text?: string | null; done?: boolean; finish?: string }

// Each request owns its decoder and any provider-specific state. Transport only
// sees completed text, a finish reason and normalized cumulative token usage.
export type GenerationProtocol = {
  path: string
  body: object
  explicitCompletion?: boolean
  onHeaders?: (headers: Headers) => void
  consume: (packet: unknown, stream: StreamState) => Frame
  emptyError?: (reachedLimit: boolean, counts: TokenUsage) => ProviderError | undefined
}
export type PrepareGeneration = (input: GenerationInput) => GenerationProtocol

// JSON and SSE use the same packet format within each family. A rejected
// request may be billed, but provisional counts from earlier frames must not
// leak into a failed receipt.
export function packetReader<T>(
  read: (packet: T) => Frame,
  recordUsage: (counts: TokenUsage, packet: T) => void,
  terminalError: (packet: T) => boolean = () => true,
): GenerationProtocol['consume'] {
  return (value, stream) => {
    if (!value) throw generationError()
    const packet = value as T
    let frame
    try {
      frame = read(packet)
    } catch (error) {
      if (error instanceof ProviderError && (stream.json || terminalError(packet))) {
        const rejected: TokenUsage = {}
        recordUsage(rejected, packet)
        stream.report(rejected)
      }
      throw error
    }
    recordUsage(stream.counts, packet)
    return frame
  }
}

export function checkFlex(tier: TierRequest | undefined, code: unknown) {
  if (tier?.requested !== 'flex') return
  const status = Number(code)
  if (status === 429 || status === 503) throw flexUnavailable(status)
}

function reportedTier(value: unknown): ServiceTier | undefined {
  if (typeof value !== 'string' || !value.trim()) return
  const name = value
    .trim()
    .toLowerCase()
    .replace(/^service_tier_/, '')
  if (name === 'standard' || name === 'default') return 'standard'
  if (name === 'flex' || name === 'priority') return name
  if (name !== 'unspecified') return 'other'
}

export function receiveTier(tier: TierRequest | undefined, value: unknown) {
  const actual = tier && reportedTier(value)
  if (actual) tier.received(actual)
}

// Direct Anthropic and routed Claude share this exact breakpoint format.
export function cachedInstructions({ config, system, schema, cache }: GenerationInput) {
  // No breakpoint or write preference on structured memory calls. Only the
  // server's prompt builder supplies the split, never text markers from a work.
  const mode = !schema && roomCacheMode(config, cache?.preference)
  const end = cache?.prefixLength ?? 0
  return mode === 'prefix' && Number.isSafeInteger(end) && end > 0 && end < system.length
    ? [
        { type: 'text', text: system.slice(0, end), cache_control: { type: 'ephemeral' } },
        { type: 'text', text: system.slice(end) },
      ]
    : system
}

export function count(n: number | undefined): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
}

// A breakdown belongs to a particular total. A new total without details
// invalidates an earlier reasoning count, including a provisional zero.
export function updateOutput(counts: TokenUsage, output?: number, reasoning?: number) {
  if (count(output) && output !== counts.output) {
    counts.output = output
    delete counts.reasoning
    delete counts.visible
  }
  if (count(reasoning)) counts.reasoning = reasoning
}

export function updateInput(counts: TokenUsage, input?: number, read?: number, write?: number) {
  if (count(input) && input !== counts.input) {
    if (counts.input !== undefined) {
      delete counts.cacheRead
      delete counts.cacheWrite
    }
    counts.input = input
  }
  if (count(read)) counts.cacheRead = read
  if (count(write)) counts.cacheWrite = write
}
