import { useRef, useState } from 'react'
import type { Room, Bot, Settings } from '../../shared/types.ts'
import type { Job } from '../../shared/jobs.ts'
import { stopJob, submitJob, useJobResult, useRetryDraft, useRoomJob } from '../app/jobs.tsx'
import { t } from '../i18n/index.ts'
import { errorText, HistoryShortfallError, PinShortfallError } from '../shared/api/api.ts'
import { Modal } from '../shared/ui/Modal.tsx'
import { chatProgress } from './ChatStatus.tsx'
import type { useChatInput } from './Composer.tsx'
import { continueText } from './continuation.ts'
import { ContextPreview } from './context/ContextPreview.tsx'
import type { useAnswerVersions } from './messages/AnswerVersions.tsx'
import { HistoryWarning, RetryPanel } from './messages/RetryPanel.tsx'

type Props = {
  room: Room
  bot: Bot
  settings: Settings
  composer: ReturnType<typeof useChatInput>
  versions: ReturnType<typeof useAnswerVersions>
  locked: boolean
  editing: boolean
  keepHistory: { current: boolean }
  onCommit: (room: Room) => void
  onSubmit: () => void
  openOutput: () => void
}

// The job store keeps recoverable drafts by room. This hook owns the current
// attempt, including the checks before a user accepts a shorter history.
export function useChatSubmission({
  room,
  bot,
  settings,
  composer,
  versions,
  locked,
  editing,
  keepHistory,
  onCommit,
  onSubmit,
  openOutput,
}: Props) {
  const job = useRoomJob(room.id)
  const { input, set, area, pop, warn } = composer
  const model = settings.chat.model
  const [context, inspect] = useState<boolean | 'retry'>(false)
  const answerSelection = versions.targetAt(room.count - 1)
  const [sending, setSending] = useState(false)
  const retryInput = useRetryDraft(room)
  const [shortfall, confirmShortfall] = useState<{
    tokens: number
    retry: boolean
    message: string
    continuation?: string
    versionId?: string
    updated: number
    model: string
  }>()
  const submitted = useRef(false)
  const result = useJobResult(job, onCommit, keepHistory)
  const [dismissed, dismiss] = useState('')
  const progress = chatProgress(versions.view, job, result, sending, dismissed)
  const { activeJob, generating } = progress
  const busy = generating || composer.pending || locked || versions.pending

  function sendWidget(text: string) {
    if (busy || submitted.current || editing) {
      warn(t('chat.waitForMessageEdit'))
      return
    }
    if (input.trim()) {
      set(input + '\n\n' + text)
      area.current?.focus()
      return
    }
    void submit({ message: text })
  }
  async function summarize() {
    if (busy || editing || submitted.current) return
    submitted.current = true
    setSending(true)
    try {
      await submitJob(room, 'summary')
    } finally {
      submitted.current = false
      setSending(false)
    }
  }
  async function submit({
    retry = false,
    message = input,
    allowNoHistory = false,
    continuation = false,
  }: {
    retry?: boolean
    message?: string
    allowNoHistory?: boolean
    continuation?: boolean
  }) {
    if (retry && retryInput.guidance === undefined) return
    if (continuation && (input.trim() || composer.pending)) return
    if (busy || submitted.current || editing || (!retry && !message.trim())) return
    if (!model) {
      if (!retry && !continuation) set(message)
      openOutput()
      return
    }
    submitted.current = true
    setSending(true)
    warn('')
    pop(undefined)
    onSubmit()
    try {
      await submitJob(room, retry ? 'retry' : 'send', retry ? '' : message, {
        retryGuidance: retry ? retryInput.guidance : undefined,
        answerSelection: retry ? undefined : answerSelection,
        allowNoHistory,
        continuation,
      })
    } catch (e) {
      if (e instanceof HistoryShortfallError && !allowNoHistory) {
        confirmShortfall({
          tokens: e.historyShortfall,
          retry,
          message,
          continuation: continuation ? message : undefined,
          versionId: answerSelection?.versionId,
          updated: room.updated,
          model,
        })
      } else if (e instanceof PinShortfallError) {
        warn(e)
      } else {
        warn(errorText(e))
      }
    } finally {
      submitted.current = false
      setSending(false)
    }
  }

  function stop(activeJob: Job) {
    warn('')
    stopJob(activeJob).catch((e) => warn(errorText(e)))
  }
  function dismissNotice() {
    warn('')
    dismiss(job?.id ?? '')
  }
  const retryPanel = retryInput.guidance !== undefined && !activeJob && !result.pending && !editing && (
    <RetryPanel
      room={room}
      settings={settings}
      guidance={retryInput.guidance}
      edit={retryInput.edit}
      disabled={busy}
      openSettings={() => openOutput()}
      preview={() => inspect('retry')}
      send={() => submit({ retry: true })}
    />
  )
  const dialogs = (
    <>
      {shortfall && (
        <HistoryWarning
          tokens={shortfall.tokens}
          settings={settings}
          close={() => confirmShortfall(undefined)}
          openSettings={() => {
            confirmShortfall(undefined)
            openOutput()
          }}
          proceed={() => {
            confirmShortfall(undefined)
            if (
              room.updated !== shortfall.updated ||
              (!shortfall.retry && answerSelection?.versionId !== shortfall.versionId) ||
              model !== shortfall.model ||
              busy ||
              editing ||
              (!shortfall.retry && !shortfall.continuation && input !== shortfall.message) ||
              (shortfall.continuation && input.trim())
            ) {
              warn(t('chat.requestChanged'))
              return
            }
            void submit({
              retry: shortfall.retry,
              message: shortfall.continuation ?? input,
              allowNoHistory: true,
              continuation: !!shortfall.continuation,
            })
          }}
        />
      )}
      {context && (
        <Modal title={t('chat.contextPreview')} width={760} close={() => inspect(false)}>
          <ContextPreview
            room={room}
            bot={bot}
            settings={settings}
            input={context === 'retry' ? '' : input}
            answerSelection={context === 'retry' ? undefined : answerSelection}
            guidance={context === 'retry' ? retryInput.guidance : undefined}
          />
        </Modal>
      )}
    </>
  )
  return {
    progress,
    busy,
    answerSelection,
    retryInput,
    retryPanel,
    dialogs,
    preview: () => inspect(true),
    send: (continuation: boolean) =>
      submit({ message: continuation ? continueText(room.prefs) : input, continuation }),
    sendWidget,
    summarize,
    stop,
    dismissNotice,
  }
}
