import { useEffect, useRef, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { lastPair } from '../../../shared/chat/conversationPair.ts'
import type { Room } from '../../../shared/types.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { Modal } from '../../shared/ui/Modal.tsx'

export type PairSelection = { room: Room; index: number }

export function DeletePair({
  selection,
  stale,
  locked,
  close,
  done,
}: {
  selection: PairSelection
  stale: boolean
  locked: boolean
  close: () => void
  done: (room: Room) => void
}) {
  const { room, index } = selection
  const pair = lastPair(room, index)
  const cancel = useRef<HTMLButtonElement>(null)
  const submitting = useRef(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => cancel.current?.focus(), [])
  if (!pair) return null
  const { pos, inputId, answerId } = pair
  const reset = (room.memoryPosition ?? room.processed) > pos
  const problem = stale
    ? '대화가 변경됐습니다. 창을 닫고 마지막 입력과 답변을 다시 확인하세요.'
    : locked
      ? '이 방의 작업이 끝나면 대화를 다시 확인하세요.'
      : error

  async function remove() {
    if (submitting.current || stale || locked) return
    submitting.current = true
    setSaving(true)
    setError('')
    try {
      const saved = await request<Room>('rooms/' + room.id + '/delete-pair', {
        inputId,
        answerId,
        baseUpdated: room.updated,
      })
      done(saved)
    } catch (e) {
      setError(errorText(e))
      submitting.current = false
      setSaving(false)
    }
  }
  return (
    <Modal title="마지막 입력과 답변을 삭제할까요?" width={480} close={() => !submitting.current && close()}>
      <div className="delete-pair stack">
        <div className="pair-preview">
          {room.messages.slice(pos, pos + 2).map((m) => (
            <div key={m.role}>
              <strong>{m.role === 'user' ? '내 입력' : '답변'}</strong>
              <p>{m.content.replace(/\s+/g, ' ').trim()}</p>
            </div>
          ))}
        </div>
        <p>채팅방과 앞선 대화는 유지됩니다. 삭제한 두 메시지는 복원할 수 없습니다.</p>
        {reset && (
          <p className="error">
            기억과 관계는 이 대화 전의 마지막 기록으로 돌아갑니다. 이후 직접 수정한 기록도 영향을 받을 수 있습니다.
          </p>
        )}
        <p className="hint">이 방에서만 삭제합니다. 기존 기억 이력과 다른 분기에는 내용이 남을 수 있습니다.</p>
        {problem && <div role="alert" className="error">{problem}</div>}
        <div className="row">
          <span className="spacer" />
          <button className="secondary" ref={cancel} disabled={saving} onClick={close}>취소</button>
          <button className="primary" disabled={saving || stale || locked} onClick={remove}>
            <Trash2 size={15} />
            {saving ? '삭제 중…' : '한 쌍 삭제'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function DeletedNotice({ room, open, close, locked }: {
  room: Room
  open: () => void
  close: () => void
  locked: boolean
}) {
  const pending = room.messages.slice(room.processed).filter((m) => m.role === 'user').length
  return (
    <div className="deleted-pair row" role="status">
      <span>마지막 입력과 답변을 삭제했습니다.</span>
      {pending > 0 && (
        <button disabled={locked} onClick={open}>기억 갱신 · 미반영 {pending}턴</button>
      )}
      <button className="icon" title="삭제 안내 닫기" onClick={close}><X size={15} /></button>
    </div>
  )
}
