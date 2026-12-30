import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, History } from 'lucide-react'
import type { AnswerPreview, AnswerSelection, Room } from '../../../shared/types.ts'
import { t } from '../../i18n/index.ts'
import { draftChoice, rememberDraftChoice } from '../../app/jobs.tsx'
import { errorText, request, type AnswerTarget } from '../../shared/api/api.ts'
import './answer-versions.css'

type Choice = { position: number; answerId: string; expectedVersionId: string; ordinal: number }

// Keep the saved transcript available to editors, exports and regeneration.
// The rendered answer, its assets, variable outcome and receipt belong to this view.
export function displayAnswer(room: Room, preview?: AnswerPreview): Room {
  if (!preview || preview.position !== room.count - 1) return room
  const { position, version } = preview
  const id = room.messageIds?.[position]
  if (!id || room.answerVersions?.[id]?.id !== preview.current.id) return room
  const messages = room.messages.slice()
  messages[position] = { ...messages[position], content: version.content }
  const searchAttributions = { ...room.searchAttributions }
  delete searchAttributions[id]
  const variableResults = { ...room.variableResults }
  if (version.variableResult) variableResults[id] = version.variableResult
  else delete variableResults[id]
  return {
    ...room,
    messages,
    searchAttributions,
    variableResults,
    answerVersions: { ...room.answerVersions, [id]: version },
    turnAssets: { ...room.turnAssets, [position]: version.assets },
    lastAnswerLore: version.lore,
    lastAnswerTokens: undefined,
  }
}

function useCandidate(room: Room, latest: boolean, warn: (error: string) => void) {
  const [choice, choose] = useState<Choice | undefined>(() => (latest ? draftChoice(room) : undefined))
  const [loaded, load] = useState<AnswerPreview>()
  const target =
    choice &&
    latest === (choice.position === room.count - 1) &&
    room.messageIds?.[choice.position] === choice.answerId &&
    room.answerVersions?.[choice.answerId]?.id === choice.expectedVersionId
      ? choice
      : undefined
  const inputId = target && room.messageIds?.[target.position - 1]
  const visible =
    target &&
    loaded?.position === target.position &&
    loaded.current.id === target.expectedVersionId &&
    loaded.inputId === inputId
      ? loaded
      : undefined
  const pending =
    !!target && (visible?.updated !== room.updated || visible.version.ordinal !== target.ordinal)
  useEffect(() => {
    if (!target) {
      choose(undefined)
      load(undefined)
      return
    }
    if (!pending) return
    const controller = new AbortController()
    const path = 'rooms/' + room.id + '/answers/' + target.answerId + '/versions?ordinal=' + target.ordinal
    request<AnswerPreview>(path, undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        if (
          result.updated !== room.updated ||
          result.position !== target.position ||
          result.inputId !== inputId ||
          result.current.id !== target.expectedVersionId ||
          result.version.ordinal !== target.ordinal
        )
          throw Error(t('chat.conversationChanged'))
        load(result)
      })
      .catch((e) => {
        if (controller.signal.aborted) return
        choose(
          visible?.updated === room.updated ? { ...target, ordinal: visible.version.ordinal } : undefined,
        )
        warn(errorText(e))
      })
    return () => controller.abort()
  }, [target, room.id, room.updated, inputId, visible, pending, warn])
  return { visible, choose, pending }
}

export function versionTarget(answerId: string, preview: AnswerPreview): AnswerTarget | undefined {
  if (preview.current.id === preview.version.id) return
  return {
    answerId,
    inputId: preview.inputId,
    expectedVersionId: preview.current.id,
    versionId: preview.version.id,
  }
}

export function useAnswerVersions(room: Room, warn: (error: string) => void) {
  // Reading a different ending further up must not replace the choice for the next send.
  const last = useCandidate(room, true, warn)
  const past = useCandidate(room, false, warn)
  useEffect(() => {
    if (last.pending) return
    const choice = last.visible
    rememberDraftChoice(
      room.id,
      choice && { expectedVersionId: choice.current.id, ordinal: choice.version.ordinal },
    )
  }, [room.id, last.visible, last.pending])
  const view = useMemo(() => displayAnswer(room, last.visible), [room, last.visible])
  function browse(position: number, ordinal: number) {
    const answerId = room.messageIds?.[position]
    const current = answerId && room.answerVersions?.[answerId]
    if (!answerId || !current || ordinal < 1 || ordinal > current.total) return
    const choice = { position, answerId, expectedVersionId: current.id, ordinal }
    if (position === room.count - 1) last.choose(ordinal === current.ordinal ? undefined : choice)
    else past.choose(choice)
  }
  function targetAt(position: number): AnswerTarget | undefined {
    const preview = last.visible
    const answerId = room.messageIds?.[position]
    if (answerId && preview?.position === position) return versionTarget(answerId, preview)
  }
  return {
    view,
    pending: last.pending || past.pending,
    browse,
    targetAt,
    history: past.visible,
    candidate: last.pending ? undefined : last.visible,
    closeHistory: () => past.choose(undefined),
  }
}

export function VersionControls({
  room,
  answerId,
  show,
  locked,
}: {
  room: Room
  answerId: string
  show: (ordinal: number) => void
  locked: boolean
}) {
  const current = room.answerVersions?.[answerId]
  if (!current || current.total < 2) return null
  if (room.messageIds?.[room.count - 1] !== answerId) {
    const label = t('chat.versions.history', current.ordinal, current.total)
    return (
      <button
        type="button"
        className="answer-history-open"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        disabled={locked}
        onClick={() => show(current.ordinal)}
      >
        <History size={15} aria-hidden="true" />
        {current.ordinal + ' / ' + current.total}
      </button>
    )
  }
  return <VersionPager current={current} show={show} locked={locked} />
}

export function VersionPager({
  current,
  show,
  locked,
}: {
  current: AnswerSelection
  show: (ordinal: number) => void
  locked: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const top = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    const pager = ref.current
    const log = pager?.closest('.scroll')
    if (log && pager && top.current !== undefined)
      log.scrollTop += pager.getBoundingClientRect().top - top.current
    top.current = undefined
  }, [current.ordinal])
  const { ordinal, total } = current
  function step(value: number) {
    if (locked || value < 1 || value > total) return
    top.current = ref.current?.getBoundingClientRect().top
    show(value)
  }
  return (
    <div
      ref={ref}
      className="answer-pager"
      role="group"
      aria-label={t('chat.versions.title')}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
        e.preventDefault()
        step(ordinal + (e.key === 'ArrowLeft' ? -1 : 1))
      }}
    >
      <button
        className="icon"
        type="button"
        aria-label={t('chat.versions.previous')}
        onClick={() => step(ordinal - 1)}
        aria-disabled={locked || ordinal === 1}
      >
        <ChevronLeft size={17} />
      </button>
      <span
        className="answer-number"
        aria-live="polite"
        aria-atomic="true"
        title={
          current.priorInput
            ? t('chat.versions.priorInput')
            : current.edited
              ? t('chat.versions.edited')
              : undefined
        }
      >
        {ordinal + ' / ' + total}
      </span>
      <button
        className="icon"
        type="button"
        aria-label={t('chat.versions.next')}
        onClick={() => step(ordinal + 1)}
        aria-disabled={locked || ordinal === total}
      >
        <ChevronRight size={17} />
      </button>
    </div>
  )
}
