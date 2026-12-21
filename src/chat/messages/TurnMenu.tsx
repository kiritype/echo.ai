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
      aria-label="메시지 메뉴"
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
            pinned ? '기억 고정 해제' : '기억 고정',
            () => changeRule(id, pinned ? 'auto' : 'pin'),
            false,
            pinned
              ? '이 대화의 원문 고정 해제'
              : external
                ? '매번 입력과 답변 원문을 외부로 전송'
                : '매번 입력과 답변 원문을 함께 전송',
          )}
          {action(
            <CirclePlus />,
            once ? '이번 응답 선택 해제' : '이번 응답만 포함',
            () => changeOnce(once ? onceIds.filter((item) => item !== id) : [...onceIds, id]),
            !!pinned || limit || off,
            pinned
              ? '이미 원문이 고정됨'
              : off
                ? '최근 원문을 1턴 이상으로 설정하세요'
                : limit
                  ? '최대 ' + maxOnceTurns + '턴까지 선택 가능'
                  : once
                    ? undefined
                    : '최근 원문 밖에서는 요약 기록 사용',
          )}
          {action(
            <Ban />,
            excluded ? '검색 제외 해제' : '검색 제외',
            () => changeRule(id, excluded ? 'auto' : 'exclude'),
            false,
            pinned
              ? '고정을 해제하고 기억 검색에서 제외'
              : excluded
                ? undefined
                : '기억 검색에서만 제외 · 최근 원문 유지',
          )}
          <hr />
        </>
      )}
      {action(<Pencil />, '메시지 수정', edit)}
      {room.messages[index].role === 'assistant' && action(<GitBranch />, '여기서 분기', branch)}
      {action(<Copy />, '원문 복사', copy)}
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
            마지막 입력과 답변 삭제
          </button>
        </>
      )}
    </dialog>
  )
}
