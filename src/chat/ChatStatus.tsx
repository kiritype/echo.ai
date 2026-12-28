import { localizeMessage, t } from '../i18n/index.ts'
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
          {t(jobLabel(activeJob))} ·{' '}
          {activeJob.stage === 'memory' ? activeJob.memoryModel : activeJob.chatModel}
          <span className="spacer" />
          <small>{recording ? t('chat.draftNextHint') : t('chat.backgroundTaskHint')}</small>
        </div>
      )}
      {result.error ? (
        <div className="error row" role="alert">
          <span>{t('chat.refreshAfterJobFailed', result.error)}</span>
          <button type="button" className="secondary" onClick={result.retry}>
            <RefreshCw size={14} />
            {t('common.reload')}
          </button>
        </div>
      ) : (
        result.pending && (
          <div className="job-progress row" role="status">
            {t('chat.loadingLatest')}
          </div>
        )
      )}
      {(error || issue) && (
        <div className="error row" role="alert">
          {error instanceof PinShortfallError ? (
            <div>
              {localizeMessage(error.original)}
              <div className="row pin-recovery">
                <button disabled={locked} onClick={() => panel('memory')}>
                  {t('chat.openMemory')}
                </button>
                <button disabled={locked} onClick={() => panel('output')}>
                  {t('chat.adjustInputLimit')}
                </button>
              </div>
            </div>
          ) : (
            error || localizeMessage(issue)
          )}
          {!error && issue && (job?.saved || job?.kind === 'summary') && room.processed < room.count && (
            <>
              {job.memoryFailure && (
                <a href={'#chat/' + room.id + '/memory-output'}>{t('chat.memoryModelSettings')}</a>
              )}
              <button className="secondary" disabled={locked} onClick={retrySummary}>
                {t('chat.retryMemoryUpdate')}
              </button>
            </>
          )}
          <button className="icon" title={t('chat.dismissNotice')} onClick={close}>
            <X size={15} />
          </button>
        </div>
      )}
    </>
  )
}
