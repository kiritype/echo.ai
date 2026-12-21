import { RefreshCw, X } from 'lucide-react'
import { jobLabel, running, type Job } from '../../shared/jobs.ts'
import type { Room, Turn } from '../../shared/types.ts'
import type { useJobResult } from '../app/jobs.tsx'
import { PinShortfallError } from '../shared/api/api.ts'
import type { SessionTab } from './session/SessionPanel.tsx'

export function chatProgress(
  room: Room,
  job: Job | undefined,
  result: ReturnType<typeof useJobResult>,
  sending: boolean,
  dismissed: string,
) {
  const { messages } = room
  const activeJob = job && running(job) ? job : undefined
  const visible = activeJob ?? result.preview
  const generating = !!activeJob || sending || result.pending
  const issue = job?.issue && job.id !== dismissed ? job.issue : ''
  const draft =
    visible && visible.kind !== 'summary'
      ? {
          retry: visible.kind === 'retry',
          content: visible.text || '',
          summary: visible.stage === 'memory',
          prompt: visible.prompt || '',
          imageId: visible.imageId,
        }
      : undefined
  const rendered: Turn[] =
    draft && job
      ? draft.retry
        ? messages.slice(0, job.baseCount - 1)
        : [...messages.slice(0, job.baseCount), { role: 'user', content: draft.prompt }]
      : messages
  return { job, activeJob, result, sending, generating, issue, draft, rendered }
}

export type ChatProgress = ReturnType<typeof chatProgress>

type Props = {
  room: Room
  progress: ChatProgress
  error: string | PinShortfallError
  locked: boolean
  panel: (tab: SessionTab) => void
  retrySummary: () => void
  close: () => void
}

export function ChatStatus({ room, progress, error, locked, panel, retrySummary, close }: Props) {
  const { job, activeJob, result, issue } = progress
  const recording = activeJob?.stage === 'memory'
  return (
    <>
      {activeJob && (
        <div className="job-progress row" role="status">
          <span className="job-dot" />
          {jobLabel(activeJob)} · {activeJob.stage === 'memory' ? activeJob.memoryModel : activeJob.chatModel}
          <span className="spacer" />
          <small>{recording ? '다음 메시지를 미리 작성할 수 있어요' : '다른 화면에서도 계속됩니다'}</small>
        </div>
      )}
      {result.error ? (
        <div className="error row" role="alert">
          <span>작업 후 최신 대화를 불러오지 못했습니다. {result.error}</span>
          <button type="button" className="secondary" onClick={result.retry}>
            <RefreshCw size={14} />
            다시 불러오기
          </button>
        </div>
      ) : (
        result.pending && (
          <div className="job-progress row" role="status">
            최신 대화를 불러오는 중…
          </div>
        )
      )}
      {(error || issue) && (
        <div className="error row" role="alert">
          {error instanceof PinShortfallError ? (
            <div>
              {error.message}
              <div className="row pin-recovery">
                <button disabled={locked} onClick={() => panel('memory')}>
                  기억·관계 열기
                </button>
                <button disabled={locked} onClick={() => panel('output')}>
                  입력 한도 조정
                </button>
              </div>
            </div>
          ) : (
            error || issue
          )}
          {!error && issue && (job?.saved || job?.kind === 'summary') && room.processed < room.count && (
            <button className="secondary" disabled={locked} onClick={retrySummary}>
              기억 갱신 재시도
            </button>
          )}
          <button className="icon" title="안내 닫기" onClick={close}>
            <X size={15} />
          </button>
        </div>
      )}
    </>
  )
}
