// Never persist free-form provider text or a partial response as a diagnostic.
export const memoryFinishReasons = [
  'MAX_TOKENS',
  'STOP',
  'length',
  'stop',
  'max_tokens',
  'end_turn',
  'stop_sequence',
] as const
export type MemoryFinish = (typeof memoryFinishReasons)[number]

export function outputLimitReached(reason?: MemoryFinish) {
  return reason === 'MAX_TOKENS' || reason === 'length' || reason === 'max_tokens'
}

export const memoryOutputMessages = {
  empty: 'error.memory.emptyResponse',
  json: 'error.memory.invalidJson',
  shape: 'error.memory.invalidStructure',
  turn: 'error.memory.invalidTurn',
  summary: 'error.memory.invalidSummary',
} as const
export type MemoryFailure = keyof typeof memoryOutputMessages
