import { useLayoutEffect, useRef, useState } from 'react'
import type { Room } from '../../../shared/types.ts'
import { errorText } from '../../shared/api/api.ts'

type Props = {
  room: Pick<Room, 'title' | 'updated'>
  locked: boolean
  save: (title: string, baseUpdated: number) => Promise<void>
  close: () => void
}

export function RoomNameEditor({ room, locked, save, close }: Props) {
  const [baseUpdated] = useState(room.updated)
  const [name, setName] = useState(room.title)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const stale = room.updated !== baseUpdated
  const problem = stale
    ? '편집 중 세션이 변경됐습니다. 취소하고 최신 이름을 확인하세요.'
    : locked
      ? '진행 중인 작업이 끝난 뒤 저장하세요.'
      : error

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true })
    input.current?.select()
  }, [])

  async function submit() {
    if (saving || stale || locked) return
    const title = name.trim()
    if (!title) {
      setError('세션 이름을 입력하세요.')
      input.current?.focus()
      return
    }
    if (title === room.title) return close()
    setSaving(true)
    setError('')
    try {
      await save(title, baseUpdated)
      close()
    } catch (e) {
      setSaving(false)
      setError(errorText(e))
    }
  }

  return (
    <div
      className="chat-head row room-name-editor"
      role="group"
      aria-label="세션 이름 변경"
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.stopPropagation()
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
        if (e.key === 'Escape' && !saving) {
          e.preventDefault()
          close()
        } else if (e.key === 'Enter' && e.target === input.current) {
          e.preventDefault()
          void submit()
        }
      }}
    >
      <input
        ref={input}
        type="text"
        aria-label="세션 이름"
        aria-describedby={problem ? 'room-name-error' : undefined}
        enterKeyHint="done"
        maxLength={100}
        value={name}
        readOnly={saving}
        onChange={(e) => {
          setName(e.target.value)
          setError('')
        }}
      />
      <button className="primary" disabled={saving || stale || locked} onClick={submit}>
        {saving ? '저장 중…' : '저장'}
      </button>
      <button className="secondary" disabled={saving} onClick={close}>
        취소
      </button>
      {problem && (
        <span id="room-name-error" className="error" role="alert">
          {problem}
        </span>
      )}
    </div>
  )
}
