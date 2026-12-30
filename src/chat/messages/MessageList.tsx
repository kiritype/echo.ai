import { t } from '../../i18n/index.ts'
import { useMemo, useState } from 'react'
import { Ban, CirclePlus, Pin, Ellipsis, Pencil, RefreshCw, CheckCheck } from 'lucide-react'
import type { Bot, Room } from '../../../shared/types.ts'
import { jobLabel } from '../../../shared/jobs.ts'
import type { AssetBinding } from '../../../shared/works/gallery.ts'
import { lastPair, pairAt } from '../../../shared/chat/conversationPair.ts'
import { RichText } from '../../shared/ui/RichText.tsx'
import { SpeakerLabel } from '../../shared/ui/SpeakerLabel.tsx'
import { speakerDisplay } from '../../../shared/chat/speakers.ts'
import { setOnceRecall, type useRetryDraft } from '../../app/jobs.tsx'
import { AnswerReceiptButton } from '../context/TokenReceipts.tsx'
import { SearchChatSources } from './SearchChatSources.tsx'
import { VariableOutcome } from './VariableOutcome.tsx'
import { VersionControls, type useAnswerVersions } from './AnswerVersions.tsx'
import type { MenuAnchor } from './TurnMenu.tsx'
import type { PairSelection } from './DeletePair.tsx'
import type { useTranscriptScroll } from './useTranscriptScroll.ts'
import type { ChatProgress } from '../ChatStatus.tsx'
import { editPosition } from './readingPosition.ts'

const noAssets: AssetBinding[] = []
export type MessageEdit = { pos: number; content: string; baseUpdated: number; offset: number }

export function useMessageActions() {
  const [receipt, showReceipt] = useState<number | 'room'>()
  const [more, menu] = useState<MenuAnchor>()
  const [deleting, confirmPair] = useState<PairSelection>()
  const [deletedAt, setDeletedAt] = useState<number>()
  const [editing, modify] = useState<MessageEdit>()
  const [copied, copy] = useState(-1)
  return {
    receipt,
    showReceipt,
    more,
    menu,
    deleting,
    confirmPair,
    deletedAt,
    setDeletedAt,
    editing,
    modify,
    copied,
    copy,
  }
}

type Props = {
  room: Room
  bot: Bot
  progress: ChatProgress
  busy: boolean
  actions: ReturnType<typeof useMessageActions>
  versions: ReturnType<typeof useAnswerVersions>
  highlight: ReturnType<typeof useTranscriptScroll>['highlight']
  retryInput: ReturnType<typeof useRetryDraft>
  onceIds: string[]
  clearRule: (answerId: string) => void
  closePopup: () => void
}

export function MessageList({
  room,
  bot,
  progress,
  busy,
  actions,
  versions,
  highlight,
  retryInput,
  onceIds,
  clearRule,
  closePopup,
}: Props) {
  const { prefs, messages } = room
  const speakers = useMemo(() => speakerDisplay(bot, prefs), [bot, prefs])
  const { rendered, generating } = progress
  const { editing, modify, more, menu, copied, showReceipt, deleting } = actions
  const { search, match, jump, jumpPair, start = 0, end } = highlight
  const highlighted =
    deleting && deleting.room.updated === room.updated ? lastPair(deleting.room, deleting.index) : undefined
  return rendered.slice(start, end).map((m, index) => {
    const i = start + index
    const answerId = pairAt(room, i)?.answerId
    const sent = m.role === 'user' ? room.variableInputs?.[room.messageIds?.[i] ?? ''] : undefined
    const replacing =
      generating && i === messages.length - 1 && (progress.job?.kind === 'retry' || progress.draft?.retry)
    const attribution =
      m.role === 'assistant' &&
      answerId &&
      !replacing &&
      editing?.pos !== i &&
      room.searchAttributions?.[answerId]
    const rule = answerId && room.turnRecall?.[answerId]
    const continuing = progress.draft && progress.job?.continuation && i === progress.job.baseCount
    const selected = answerId && onceIds.includes(answerId)
    return (
      <article
        id={'turn-' + i}
        key={room.messageIds?.[i] ?? i}
        tabIndex={-1}
        onContextMenu={(e) => {
          if (
            busy ||
            editing ||
            e.defaultPrevented ||
            (e.target as Element).closest(
              'input,textarea,button,select,a,summary,.search-chat-suggestions,[contenteditable]',
            )
          )
            return
          const selection = window.getSelection()
          if (selection && !selection.isCollapsed && selection.containsNode(e.currentTarget, true)) return
          e.preventDefault()
          closePopup()
          const { left, top, bottom } = e.currentTarget.getBoundingClientRect()
          menu({
            index: i,
            updated: room.updated,
            left: e.clientX || left,
            top: e.clientY || top,
            bottom: e.clientY || bottom,
            offset: editPosition(i, m.content, { left: e.clientX, top: e.clientY }),
          })
        }}
        data-deleting={highlighted && (i === highlighted.pos || i === highlighted.pos + 1) ? '' : undefined}
        className={
          'turn ' +
          m.role +
          ((search && i === match) ||
          (!search && (i === jump?.index || (answerId && answerId === jumpPair?.answerId)))
            ? ' match'
            : '')
        }
      >
        {m.role === 'user' ? (
          <SpeakerLabel kind="user" name={prefs.userName} image={prefs.avatar} />
        ) : (
          <SpeakerLabel kind="work" name={bot.title} image={bot.cover} />
        )}
        {m.role === 'user' && (room.continuations?.[i] || continuing) && (
          <small className="continue-marker">{t('chat.continueStory')}</small>
        )}
        <RichText
          showMessageImages={prefs.showMessageImages}
          replyVersion={answerId ? room.answerVersions?.[answerId]?.id : undefined}
          bot={bot}
          replyId={
            prefs.externalImages !== false && m.role === 'assistant' && messages[i - 1]?.role === 'user'
              ? room.messageIds?.[i]
              : undefined
          }
          snapshot={room.turnAssets?.[i] ?? noAssets}
          content={m.content}
          nameRanges={i === 0 ? room.openingNames : undefined}
          userName={prefs.userName}
          dialogue={prefs.dialogue}
          speakers={m.role === 'assistant' ? speakers : undefined}
        />
        {attribution && <SearchChatSources data={attribution} />}
        {sent !== undefined && (
          <details className="variable-outcome">
            <summary>{t('variables.sent')}</summary>
            <div>{sent}</div>
          </details>
        )}
        {m.role === 'assistant' && answerId && !replacing && (
          <VariableOutcome result={room.variableResults?.[answerId]} />
        )}
        <div className="answer-footer">
          {!generating && (
            <div className="turn-actions row" inert={busy || !!editing}>
              {i === messages.length - 1 && lastPair(room) && (
                <button
                  className="icon"
                  title={t('chat.regenerate')}
                  aria-label={t('chat.regenerate')}
                  aria-expanded={retryInput.guidance !== undefined}
                  onClick={() => retryInput.edit(retryInput.guidance === undefined ? '' : undefined)}
                >
                  <RefreshCw size={15} />
                </button>
              )}
              <button
                className="icon"
                title={t('chat.editMessage')}
                onClick={() =>
                  modify({
                    pos: i,
                    content: m.content,
                    baseUpdated: room.updated,
                    offset: editPosition(i, m.content),
                  })
                }
              >
                <Pencil size={15} />
              </button>
              <button
                className="icon"
                data-action="more"
                title={t('common.more')}
                aria-expanded={more?.index === i}
                aria-haspopup="dialog"
                onClick={(e) => {
                  const { left, top, bottom } = e.currentTarget.getBoundingClientRect()
                  menu({ index: i, updated: room.updated, left, top, bottom })
                }}
              >
                <Ellipsis size={18} />
              </button>
              {i > 0 && m.role === 'assistant' && (
                <AnswerReceiptButton
                  latest={i === messages.length - 1}
                  lore={room.lastAnswerLore}
                  open={() => showReceipt(i)}
                />
              )}
              {copied === i && <CheckCheck size={14} />}
              {answerId && rule === 'pin' && (
                <button
                  className="turn-flag"
                  title={t('chat.unpinMemory')}
                  aria-label={t('chat.unpinMemory')}
                  onClick={() => clearRule(answerId)}
                >
                  <Pin size={13} fill="currentColor" />
                  {t('chat.pinMemory')}
                </button>
              )}
              {answerId && rule === 'exclude' && (
                <button
                  className="turn-flag excluded"
                  title={t('chat.restoreToSearch')}
                  onClick={() => clearRule(answerId)}
                >
                  <Ban size={13} />
                  {t('chat.excludeFromSearch')}
                </button>
              )}
              {answerId && selected && (
                <button
                  className="turn-flag"
                  title={t('chat.removeOnce')}
                  onClick={() =>
                    setOnceRecall(
                      room,
                      onceIds.filter((id) => id !== answerId),
                    )
                  }
                >
                  <CirclePlus size={13} />
                  {t('chat.thisReplyOnly')}
                </button>
              )}
            </div>
          )}
          {answerId && m.role === 'assistant' && !replacing && (
            <VersionControls
              room={room}
              answerId={answerId}
              show={(ordinal) => versions.browse(i, ordinal)}
              locked={busy || !!editing}
            />
          )}
        </div>
      </article>
    )
  })
}

export function DraftAnswer({
  progress,
  bot,
  assets,
  prefs,
}: {
  progress: ChatProgress
  bot: Bot
  assets: Bot['assets']
  prefs: Room['prefs']
}) {
  const { draft, activeJob } = progress
  const speakers = useMemo(() => speakerDisplay(bot, prefs), [bot, prefs])
  if (!draft) return null
  return (
    <div className="turn assistant">
      <SpeakerLabel kind="work" name={bot.title} image={bot.cover} />
      {draft.content ? (
        <RichText
          showMessageImages={prefs.showMessageImages}
          content={draft.content}
          userName={prefs.userName}
          dialogue={prefs.dialogue}
          bot={bot}
          snapshot={assets ?? noAssets}
          speakers={speakers}
          replyId={prefs.externalImages !== false ? draft.imageId : undefined}
          streaming
        />
      ) : (
        <span className="pending">{activeJob && t(jobLabel(activeJob))}…</span>
      )}
    </div>
  )
}
