import { useState } from 'react'
import { Ban, CirclePlus, Pin, Ellipsis, Pencil, RefreshCw, CheckCheck } from 'lucide-react'
import type { Bot, Room } from '../../../shared/types.ts'
import { jobLabel } from '../../../shared/jobs.ts'
import type { AssetBinding } from '../../../shared/works/gallery.ts'
import { lastPair, pairAt } from '../../../shared/chat/conversationPair.ts'
import { RichText } from '../../shared/ui/RichText.tsx'
import { setOnceRecall, type useRetryDraft } from '../../app/jobs.tsx'
import { AnswerReceiptButton } from '../context/TokenReceipts.tsx'
import { SearchChatSources } from './SearchChatSources.tsx'
import type { MenuAnchor } from './TurnMenu.tsx'
import type { PairSelection } from './DeletePair.tsx'
import type { useTranscriptScroll } from './useTranscriptScroll.ts'
import type { ChatProgress } from '../ChatStatus.tsx'

const noAssets: AssetBinding[] = []
export type MessageEdit = { pos: number; content: string; baseUpdated: number }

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
  highlight: ReturnType<typeof useTranscriptScroll>['highlight']
  retryInput: ReturnType<typeof useRetryDraft>
  onceIds: string[]
  saveEdit: (edit: MessageEdit) => void
  clearRule: (answerId: string) => void
  closePopup: () => void
}

export function MessageList({
  room,
  bot,
  progress,
  busy,
  actions,
  highlight,
  retryInput,
  onceIds,
  saveEdit,
  clearRule,
  closePopup,
}: Props) {
  const { prefs, messages } = room
  const { rendered, generating } = progress
  const { editing, modify, more, menu, copied, showReceipt, deleting } = actions
  const { search, match, jump, jumpPair } = highlight
  const highlighted =
    deleting && deleting.room.updated === room.updated ? lastPair(deleting.room, deleting.index) : undefined
  const staleEdit = !!editing && editing.baseUpdated !== room.updated

  return rendered.map((m, i) => {
    const answerId = pairAt(room, i)?.answerId
    const replacing =
      generating && i === messages.length - 1 && (progress.job?.kind === 'retry' || progress.draft?.retry)
    const attribution =
      m.role === 'assistant' &&
      answerId &&
      !replacing &&
      editing?.pos !== i &&
      room.searchAttributions?.[answerId]
    const rule = answerId && room.turnRecall?.[answerId]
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
        {m.role === 'user' && (
          <div className="me">
            {prefs.avatar && <img className="portrait" src={prefs.avatar} alt="" />}
            {prefs.userName}
          </div>
        )}
        {editing?.pos === i ? (
          <div className="stack">
            <textarea
              autoFocus
              rows={8}
              value={editing.content}
              onChange={(e) => modify({ ...editing, content: e.target.value })}
            />
            {staleEdit && (
              <div className="error" role="alert">
                편집 중 대화가 변경되었습니다. 필요한 내용을 복사한 뒤 취소하고 다시 수정하세요.
              </div>
            )}
            <div className="row">
              <button className="secondary" onClick={() => modify(undefined)}>
                취소
              </button>
              <button
                className="primary"
                disabled={busy || staleEdit || !editing.content.trim()}
                onClick={() => saveEdit(editing)}
              >
                저장
              </button>
            </div>
          </div>
        ) : (
          <RichText
            bot={bot}
            replyId={
              prefs.externalImages !== false && m.role === 'assistant' && messages[i - 1]?.role === 'user'
                ? room.messageIds?.[i]
                : undefined
            }
            snapshot={room.turnAssets?.[i] ?? noAssets}
            content={m.content}
            dialogue={prefs.dialogue && m.role === 'assistant'}
          />
        )}
        {attribution && <SearchChatSources data={attribution} />}
        {!generating && !editing && (
          <div className="turn-actions row" inert={busy}>
            {i === messages.length - 1 && lastPair(room) && (
              <button
                className="icon"
                title="다시 생성"
                aria-label="다시 생성"
                aria-expanded={retryInput.guidance !== undefined}
                onClick={() => retryInput.edit(retryInput.guidance === undefined ? '' : undefined)}
              >
                <RefreshCw size={15} />
              </button>
            )}
            <button
              className="icon"
              title="메시지 수정"
              onClick={() => modify({ pos: i, content: m.content, baseUpdated: room.updated })}
            >
              <Pencil size={15} />
            </button>
            <button
              className="icon"
              title="더 보기"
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
                title="기억 고정 해제"
                aria-label="기억 고정 해제"
                onClick={() => clearRule(answerId)}
              >
                <Pin size={13} fill="currentColor" />
                기억 고정
              </button>
            )}
            {answerId && rule === 'exclude' && (
              <button
                className="turn-flag excluded"
                title="검색 제외 해제"
                onClick={() => clearRule(answerId)}
              >
                <Ban size={13} />
                검색 제외
              </button>
            )}
            {answerId && selected && (
              <button
                className="turn-flag"
                title="이번 응답 선택 해제"
                onClick={() =>
                  setOnceRecall(
                    room,
                    onceIds.filter((id) => id !== answerId),
                  )
                }
              >
                <CirclePlus size={13} />
                이번 응답만
              </button>
            )}
          </div>
        )}
      </article>
    )
  })
}

export function DraftAnswer({
  progress,
  bot,
  assets,
  dialogue,
}: {
  progress: ChatProgress
  bot: Bot
  assets: Bot['assets']
  dialogue: boolean
}) {
  const { draft, activeJob } = progress
  if (!draft) return null
  return (
    <div className="turn">
      {draft.content ? (
        <RichText content={draft.content} dialogue={dialogue} bot={bot} snapshot={assets ?? noAssets} />
      ) : (
        <span className="pending">{activeJob && jobLabel(activeJob)}…</span>
      )}
    </div>
  )
}
