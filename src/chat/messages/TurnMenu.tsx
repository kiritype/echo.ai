import { t } from '../../i18n/index.ts'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Ban, CirclePlus, Copy, GitBranch, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import { maxOnceTurns, type Room, type TurnRecallMode } from '../../../shared/types.ts'
import { lastPair, pairAt } from '../../../shared/chat/conversationPair.ts'

export type MenuAnchor = {
  index: number
  offset?: number
  left: number
  top: number
  bottom: number
  updated: number
}

type Props = {
  room: Room
  alternative?: boolean
  anchor: MenuAnchor
  onceIds: string[]
  external: boolean
  close: () => void
  changeRule: (id: string, mode: TurnRecallMode | 'auto') => void
  changeOnce: (ids: string[]) => void
  edit: () => void
  branch: () => void
  copy: () => void
  remove: () => void
}

export function TurnMenu({
  room,
  alternative,
  anchor,
  onceIds,
  external,
  close,
  changeRule,
  changeOnce,
  edit,
  branch,
  copy,
  remove,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const { index } = anchor
  const id = pairAt(room, index)?.answerId
  const pinned = id && room.turnRecall?.[id] === 'pin'
  const excluded = id && room.turnRecall?.[id] === 'exclude'
  const once = !!id && onceIds.includes(id)
  const limit = !once && onceIds.length >= maxOnceTurns
  const off = !once && !room.prefs.historyTurns
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    function position() {
      const { width, height } = el.getBoundingClientRect()
      const under = anchor.bottom + 5
      const y = under + height < window.innerHeight - 8 ? under : anchor.top - height - 5
      el.style.left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)) + 'px'
      el.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + 'px'
    }
    position()
    window.addEventListener('resize', position)
    return () => {
      window.removeEventListener('resize', position)
      el.close()
    }
  }, [anchor])

  function action(icon: ReactNode, label: string, run: () => void, disabled = false, hint?: string) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          close()
          run()
        }}
      >
        {icon}
        <span>
          {label}
          {hint && <small>{hint}</small>}
        </span>
      </button>
    )
  }

  return (
    <dialog
      ref={ref}
      className="turn-menu"
      aria-label={t('chat.messageMenu')}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const box = e.currentTarget.getBoundingClientRect()
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
          close()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const buttons = Array.from(e.currentTarget.querySelectorAll('button:enabled')) as HTMLButtonElement[]
        const current = buttons.findIndex((item) => item === document.activeElement)
        const next =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? buttons.length - 1
              : current + (e.key === 'ArrowDown' ? 1 : -1)
        buttons[(next + buttons.length) % buttons.length]?.focus()
      }}
    >
      {id && (
        <>
          {action(
            pinned ? <PinOff /> : <Pin />,
            pinned ? t('chat.unpinMemory') : t('chat.pinMemory'),
            () => changeRule(id, pinned ? 'auto' : 'pin'),
            false,
            pinned
              ? t('chat.unpinFullText')
              : external
                ? t('chat.alwaysSendExternal')
                : t('chat.alwaysSendFullText'),
          )}
          {action(
            <CirclePlus />,
            once ? t('chat.removeOnce') : t('chat.includeOnce'),
            () => changeOnce(once ? onceIds.filter((item) => item !== id) : [...onceIds, id]),
            !!pinned || limit || off,
            pinned
              ? t('chat.alreadyPinned')
              : off
                ? t('chat.onceNeedsRecent')
                : limit
                  ? t('chat.onceTurnLimit', maxOnceTurns)
                  : once
                    ? undefined
                    : t('chat.useSummaryOutsideHistory'),
          )}
          {action(
            <Ban />,
            excluded ? t('chat.restoreToSearch') : t('chat.excludeFromSearch'),
            () => changeRule(id, excluded ? 'auto' : 'exclude'),
            false,
            pinned ? t('chat.unpinAndExclude') : excluded ? undefined : t('chat.excludeRecallOnly'),
          )}
          <hr />
        </>
      )}
      {action(<Pencil />, t('chat.editMessage'), edit)}
      {room.messages[index].role === 'assistant' &&
        action(
          <GitBranch />,
          alternative ? t('chat.versions.branch') : t('chat.branchHere'),
          branch,
          false,
          alternative ? t('chat.versions.branchHint') : undefined,
        )}
      {action(<Copy />, t('chat.copySource'), copy)}
      {lastPair(room, index) && (
        <>
          <hr />
          <button
            type="button"
            className="delete-pair-action"
            onClick={() => {
              close()
              remove()
            }}
          >
            <Trash2 />
            {t('chat.deleteLatestPair')}
          </button>
        </>
      )}
    </dialog>
  )
}
