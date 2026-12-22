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
  text?: string
  // Server-issued, transient relay ID, followed by the actual saved answer ID.
  imageId?: string
  replyId?: string
  issue?: string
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
export function jobModels(job: Job) {
  const chat = '대화 ' + job.chatModel
  const memory = '기억 ' + job.memoryModel
  if (!job.requested) {
    return '당시 배정 (요청 여부 미기록) · ' + (job.kind === 'summary' ? memory : chat + ' · ' + memory)
  }
  const labels = job.requested.map((stage) => (stage === 'answer' ? chat : memory))
  if ((job.stage === 'answer' || job.stage === 'memory') && !job.requested.includes(job.stage)) {
    labels.push((job.stage === 'answer' ? chat : memory) + (job.queued ? ' (대기)' : ' (준비 중)'))
  }
  return labels.join(' · ') || '모델 요청 없음'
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
