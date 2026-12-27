import { defaultMessage } from '../../shared/i18n.ts'
import {
  memoryOutputMessages,
  outputLimitReached,
  type MemoryFailure,
} from '../../shared/chat/memoryOutput.ts'
import type { TokenReceipt } from '../../shared/chat/tokenReceipt.ts'

// The provider's stop reason is evidence of a limit, never a substitute for
// validation. A valid recording at the limit does not go through this path.
export class MemoryOutputError extends Error {
  readonly failure: MemoryFailure

  constructor(failure: MemoryFailure) {
    super(defaultMessage(memoryOutputMessages[failure]))
    this.failure = failure
  }

  describe(receipt: TokenReceipt) {
    const { memoryFinish, maxTokens, usage } = receipt
    if (!outputLimitReached(memoryFinish)) return
    const count = (n?: number) => n?.toLocaleString('ko-KR') ?? '—'
    const values = [count(maxTokens), count(usage.output), count(usage.reasoning), memoryFinish, this.message]
    this.message = defaultMessage('error.memory.outputLimit').replace(
      /\{(\d+)\}/g,
      (_, i) => values[i] ?? '—',
    )
  }
}
