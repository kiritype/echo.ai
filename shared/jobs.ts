import { defaultMessage, type MessageKey } from './i18n.ts'
import type { MemoryFailure } from './chat/memoryOutput.ts'
// Only active jobs carry transient chat text. No credentials or model inputs are in the journal.
export type Job = {
  id: string
  roomId: string
  kind: 'send' | 'retry' | 'summary'
  stage: 'answer' | 'memory' | 'done' | 'error' | 'stopped'
  queued: boolean
  saved: boolean
  baseCount: number
  started: number
  ended?: number
  chatModel: string
  memoryModel: string
  // Older journals recorded assignments only. An empty list means no request started.
  requested?: ('answer' | 'memory')[]
  prompt?: string
  continuation?: true
  text?: string
  // Server-issued, transient relay ID, followed by the actual saved answer ID.
  imageId?: string
  replyId?: string
  issue?: string
  memoryFailure?: MemoryFailure
}
export type JobEvent =
  { snapshot: Job[] } | { job: Job } | { roomId: string; id: string; delta: string } | { removed: string }

// In-memory change markers only. A replacement API key can keep the same connection ID.
export type RouterRevision = { assignment: string; completed: number }
export type JobFeedSnapshot = { snapshot: Job[]; router: RouterRevision }
export type AnswerOutcome = { status: 'running' | 'saved' | 'failed' | 'unknown' }

export function running(job?: Job) {
  return job?.stage === 'answer' || job?.stage === 'memory'
}
export function jobModels(job: Job, translate = defaultMessage) {
  const chat = translate('app.chatModelPrefix') + job.chatModel
  const memory = translate('app.memoryModelPrefix') + job.memoryModel
  if (!job.requested) {
    return translate('app.priorAssignmentPrefix') + (job.kind === 'summary' ? memory : chat + ' · ' + memory)
  }
  const labels = job.requested.map((stage) => (stage === 'answer' ? chat : memory))
  if ((job.stage === 'answer' || job.stage === 'memory') && !job.requested.includes(job.stage)) {
    labels.push(
      (job.stage === 'answer' ? chat : memory) +
        translate(job.queued ? 'app.queuedSuffix' : 'app.preparingSuffix'),
    )
  }
  return labels.join(' · ') || translate('app.noModelRequest')
}
export function jobLabel(job: Job): MessageKey {
  if (job.queued) return job.stage === 'memory' ? 'app.memoryQueued' : 'app.replyQueued'
  switch (job.stage) {
    case 'answer':
      return 'app.writingReply'
    case 'memory':
      return 'app.updatingMemory'
    case 'done':
      return job.issue ? 'app.memoryUpdateFailed' : 'app.saveComplete'
    case 'stopped':
      return 'app.stopped'
    case 'error':
      return 'app.taskFailed'
  }
}
