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
  prompt?: string
  text?: string
  issue?: string
}
export type JobEvent =
  { snapshot: Job[] } | { job: Job } | { roomId: string; id: string; delta: string } | { removed: string }

export function running(job?: Job) {
  return job?.stage === 'answer' || job?.stage === 'memory'
}
export function jobLabel(job: Job) {
  if (job.queued) return job.stage === 'memory' ? '기억 갱신 대기' : '응답 대기'
  switch (job.stage) {
    case 'answer':
      return '응답 작성 중'
    case 'memory':
      return '기억·관계 갱신 중'
    case 'done':
      return job.issue ? '기억 갱신 실패' : '저장 완료'
    case 'stopped':
      return '중지됨'
    case 'error':
      return '처리 실패'
  }
}
