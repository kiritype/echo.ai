import { t, locale } from '../../i18n/index.ts'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, ChevronDown, ChevronRight, Pin, PinOff } from 'lucide-react'
import { pairAt } from '../../../shared/chat/conversationPair.ts'
import { runsLocally } from '../../../shared/models/modelRoutes.ts'
import type { Context, Settings } from '../../../shared/types.ts'
import { errorText, type AnswerTarget } from '../../shared/api/api.ts'
import { useContextEstimate } from '../../shared/hooks/useContextEstimate.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
import { useFullTranscript } from './useTranscriptData.ts'
import type { ReadingRoom } from '../../../shared/chat/transcriptPage.ts'

export type PinnedTurnActions = {
  answerSelection?: AnswerTarget
  selectedText?: string
  loadAll: (signal: AbortSignal) => Promise<void>
  input: string
  onJump: (inputIndex: number) => void
  onUnpin: (answerId: string) => Promise<void>
}

type Props = PinnedTurnActions & { room: ReadingRoom; settings: Settings; locked?: boolean }
const number = (value: number) => value.toLocaleString(locale())

export function PinnedTurns({ dirty, ...props }: Props & { dirty: boolean }) {
  const [open, show] = useState(false)
  const count = Object.values(props.room.turnRecall ?? {}).filter((mode) => mode === 'pin').length
  const label = t('chat.pinnedTurns', number(count))
  return (
    <>
      <button
        type="button"
        id="pinned-turns-trigger"
        className="sp-link sp-pinned-turns"
        aria-haspopup="dialog"
        disabled={dirty || props.locked}
        onClick={() => show(true)}
      >
        <Pin size={16} />
        <span>
          <strong>{label}</strong>
        </span>
        {dirty && <small>{t('chat.saveToInspectPins')}</small>}
        <ChevronRight size={15} />
      </button>
      {open &&
        createPortal(
          <Modal title={label} width={660} close={() => show(false)}>
            {count ? (
              <PinnedPreview
                {...props}
                onJump={(index) => {
                  show(false)
                  props.onJump(index)
                }}
              />
            ) : (
              <p role="status" className="hint">
                {t('chat.noPinnedTurns')}
              </p>
            )}
          </Modal>,
          document.body,
        )}
    </>
  )
}

// Only estimate the current draft while the list is open. Even if the estimate
// fails (e.g. the prompt alone exceeds the limit), unpinning must remain possible.
function PinnedPreview(props: Props) {
  const { error, retry } = useFullTranscript(!!props.room.partial, props.loadAll)
  if (props.room.partial)
    return error ? (
      <p role="alert">
        {error}{' '}
        <button type="button" onClick={retry}>
          {t('common.retry')}
        </button>
      </p>
    ) : (
      <p role="status">{t('chat.loadingPinnedTurns')}</p>
    )
  return <LoadedPins {...props} />
}
function LoadedPins(props: Props) {
  const { spec, error, reload } = useContextEstimate(props)
  return (
    <div className="stack">
      {error ? (
        <div className="error pin-error" role="alert">
          {error}
          <button type="button" onClick={reload}>
            {t('program.checkAgain')}
          </button>
        </div>
      ) : !spec ? (
        <small role="status">{t('chat.estimatingInputTokens')}</small>
      ) : null}
      <PinnedTurnList {...props} context={spec && 'inputParts' in spec ? spec : undefined} />
    </div>
  )
}

export function PinnedTurnList({
  room,
  answerSelection,
  selectedText,
  settings,
  input,
  context,
  locked,
  onJump,
  onUnpin,
}: Props & { context?: Context }) {
  const [saving, save] = useState('')
  const [error, warn] = useState('')
  const selected = context?.recallReport?.selected?.filter((entry) => entry.mode === 'pin') ?? []
  const report = new Map(selected.map((entry) => [entry.turn, entry]))
  const pins = []
  let turn = 0
  for (const [index, message] of room.messages.entries()) {
    if (message.role !== 'user') continue
    turn++
    const pair = pairAt(room, index)
    if (!pair || room.turnRecall?.[pair.answerId] !== 'pin') continue
    pins.push({ turn, ...pair, entry: report.get(turn) })
  }
  const total = pins.every((pin) => pin.entry?.originalTokens !== undefined)
    ? pins.reduce((sum, pin) => sum + (pin.entry?.originalTokens ?? 0), 0)
    : undefined
  const shortfall = context?.pinShortfall ?? 0
  const disabled = locked || !!saving
  async function unpin(id: string) {
    save(id)
    warn('')
    try {
      await onUnpin(id)
    } catch (e) {
      warn(errorText(e))
    } finally {
      save('')
    }
  }
  return (
    <div className="pinned-turns stack">
      <div className="pin-estimate" aria-live="polite">
        {total !== undefined && <strong>{t('chat.pinnedTokenEstimate', number(total))}</strong>}
        {context && (
          <small>
            {input.trim() ? t('chat.currentInputEstimate') : t('chat.continueStory')} ·{' '}
            {!shortfall && t('chat.totalInputEstimate', number(context.estimatedTokens))}
            {t('chat.inputTokenLimit', number(context.inputLimit ?? settings.contextSize))}
          </small>
        )}
        <small>
          {t('chat.pinnedTurnsHint')}
          {!runsLocally(settings.chat) && t('chat.pinnedExternalCost')}
        </small>
      </div>
      {shortfall > 0 && (
        <p className="error" role="alert">
          {t('chat.pinnedTokenShortfall', number(shortfall))}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {pins.reverse().map(({ turn, pos, answerId, entry }) => {
        const answer =
          answerSelection?.answerId === answerId && selectedText !== undefined
            ? selectedText
            : room.messages[pos + 1].content
        return (
          <article key={answerId} className="panel pin-pair" aria-label={t('chat.turn', number(turn))}>
            <div className="pin-heading">
              <strong>{t('chat.turn', number(turn))}</strong>
              {entry && (
                <small>
                  {entry.outcome === 'history'
                    ? t('chat.includedInRecent')
                    : entry.outcome === 'included'
                      ? t('chat.fullTextIncluded')
                      : t('chat.notIncluded')}
                  {entry.originalTokens !== undefined &&
                    t('chat.tokenEstimateSuffix', number(entry.originalTokens))}
                </small>
              )}
            </div>
            <div className="pin-actions">
              <button type="button" disabled={disabled} onClick={() => onJump(pos)}>
                <ArrowUpRight size={15} />
                {t('chat.jumpToMessage')}
              </button>
              <button type="button" disabled={disabled} onClick={() => unpin(answerId)}>
                <PinOff size={14} />
                {saving === answerId ? t('chat.unpinning') : t('common.unpin')}
              </button>
            </div>
            <details>
              <summary aria-label={t('chat.fullTurn', number(turn))}>
                <span className="pin-teaser">
                  <span>{room.messages[pos].content.slice(0, 120)}</span>
                  <span>{answer.slice(0, 120)}</span>
                </span>
                <span className="pin-collapse">{t('chat.collapseFullText')}</span>
                <ChevronDown size={15} />
              </summary>
              <p>
                <b>{t('chat.self')}</b>
                {room.messages[pos].content}
              </p>
              <p>
                <b>{t('common.reply')}</b>
                {answer}
              </p>
            </details>
          </article>
        )
      })}
    </div>
  )
}
