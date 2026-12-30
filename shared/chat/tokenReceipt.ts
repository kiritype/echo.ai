import type { Provider, Rates } from '../types.ts'
import type { RequestedTier, ServiceTier } from '../models/serviceTier.ts'
import type { RouterSearchEngine } from '../models/searchChat.ts'
import type { MemoryFailure, MemoryFinish } from './memoryOutput.ts'

// Provider totals are optional. A missing reasoning count must never be treated as zero.
export type TokenUsage = {
  input?: number
  output?: number
  reasoning?: number
  visible?: number
  cacheRead?: number
  cacheWrite?: number
  costUsd?: number
}

export const inputLabels = {
  system: 'usage.systemPrompt',
  work: 'usage.storyPrompt',
  characters: 'common.character',
  lore: 'common.lorebook',
  room: 'usage.roomInstructions',
  variables: 'usage.sessionVariables',
  persona: 'common.persona',
  memory: 'usage.storyMemory',
  recall: 'usage.recalledChunks',
  assets: 'usage.imagesAndComponents',
  history: 'usage.priorMessages',
  input: 'usage.currentInput',
  format: 'usage.messageFormat',
} as const
export type InputParts = Record<keyof typeof inputLabels, number>

// Request-time metadata only. Don't retain prompts, matched text or lore bodies here.
export type LoreTrigger = 'always' | 'input' | 'history' | 'opening' | 'state' | 'inverse' | 'session'
export type LoreExclusion =
  | 'sessionCondition'
  | 'loreBudget'
  | 'context'
  | 'group'
  | 'dependency'
  | 'duplicate'
  | 'empty'
  | 'condition'
  | 'variable'
  | 'position'
  | 'bothBudgets'
export type LoreTrace = {
  id: string
  title: string
  trigger: LoreTrigger
  dependencies?: number
  group?: string
  linked?: true
  chars?: number
}
export type LoreReport = {
  included: (LoreTrace & { tokens: number })[]
  excluded: (LoreTrace & { reason: LoreExclusion })[]
  budget?: number
}

export function loreCounts(report: LoreReport) {
  const linked = report.included.filter((item) => item.linked).length
  return { count: report.included.length - linked, linked, excluded: report.excluded.length }
}

export function emptyInputParts(): InputParts {
  return {
    system: 0,
    work: 0,
    room: 0,
    variables: 0,
    characters: 0,
    lore: 0,
    persona: 0,
    memory: 0,
    recall: 0,
    assets: 0,
    input: 0,
    history: 0,
    format: 0,
  }
}

export type MemoryUsage = { summary: boolean; facts: number; relations: number }

// No conversation text or matched words persist in the receipt.
export type RecallReport = {
  enabled: boolean
  method?: 'hybrid' | 'keyword' | 'fallback'
  rejected?: number
  recentTurns: number
  sensitivity?: number
  chunkTurns?: number
  chunkAvailable?: number
  filtered?: number
  uncovered?: number
  budget: number
  limit: number
  matches: number
  recentMatches?: number
  omittedPinned?: number
  omittedSummary?: boolean
  omittedCharacters?: number
  excludedCount?: number
  selected?: {
    turn: number
    mode: 'pin' | 'once'
    outcome: 'history' | 'included' | 'budget' | 'limit' | 'disabled' | 'empty' | 'unavailable'
    // Full user/assistant pair, including message framing. Absent on legacy summary pins.
    originalTokens?: number
  }[]
  included: {
    turn: number
    tokens: number
    source: 'input' | 'recent' | 'both' | 'pin' | 'once' | 'chunk' | 'semantic' | 'past' | 'current'
    semantic?: boolean
    score?: number
    hits: number
    excerpt: boolean
    recentFallback?: boolean
  }[]
}

export type TokenReceipt = {
  cacheOptimization?: 'interactions'
  searchChat?: {
    queries?: number
    unitUsd?: number
    billing?: 'query' | 'request'
    routerEngine?: RouterSearchEngine
  }
  requestedTier?: RequestedTier
  serviceTier?: ServiceTier
  standardRates?: Rates
  recallReport?: RecallReport
  memoryUsage?: MemoryUsage
  memoryFinish?: MemoryFinish
  memoryFailure?: MemoryFailure
  // Link an answer to its own automatic update even after another retry.
  batchId?: string
  memoryUpdate?: {
    revision: number
    chunkCount?: number
    localCount?: number
    consumed: number
    remaining: number
    interval?: number
    throughTurn?: number
    pendingTurns?: number
  }
  loreReport?: LoreReport
  connectionId?: string
  rates?: Rates
  pricedAt?: string
  inputLimit?: number
  turnNumber?: number
  historyIncluded?: number
  historyAvailable?: number
  at: number
  kind: 'chat' | 'retry' | 'memory'
  failed?: boolean
  position: number
  // Keep position as issued. Only successful chat requests link to a stored answer.
  messageId?: string
  answerVersionId?: string
  detached?: boolean
  model: string
  provider: Provider
  maxTokens: number
  usage: TokenUsage
  estimatedInput: number
  estimatedVisible?: number
  inputParts?: InputParts
}

// Version numbers and selection can change after generation. They belong to
// the room's receipt view, never to the stored usage record.
export type RoomReceipt = TokenReceipt & {
  replyVersion?: { ordinal: number; total: number; status?: 'saved' | 'confirmed' }
}

export function summarizeReceipts(entries: TokenReceipt[]) {
  function sum(field: keyof TokenUsage) {
    let value = 0,
      estimated = 0,
      missing = 0
    for (const entry of entries) {
      const reported = entry.usage[field]
      if (reported !== undefined) value += reported
      else {
        const fallback =
          field === 'input' ? entry.estimatedInput : field === 'visible' ? entry.estimatedVisible : undefined
        if (fallback === undefined) missing++
        else {
          value += fallback
          estimated++
        }
      }
    }
    return { value, estimated, missing }
  }
  const parts = emptyInputParts()
  for (const { inputParts } of entries) {
    if (!inputParts) continue
    for (const key of Object.keys(parts) as (keyof InputParts)[]) parts[key] += inputParts[key] ?? 0
  }
  return {
    parts,
    input: sum('input'),
    output: sum('output'),
    visible: sum('visible'),
    reasoning: sum('reasoning'),
  }
}
