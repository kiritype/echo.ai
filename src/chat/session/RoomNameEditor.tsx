import { t } from '../../i18n/index.ts'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Room } from '../../../shared/types.ts'
import { errorFeedback, useFeedback } from '../../settings/feedback.ts'

type Props = {
  room: Pick<Room, 'title' | 'updated'>
  locked: boolean
  save: (title: string, baseUpdated: number) => Promise<void>
  close: () => void
}

export function RoomNameEditor({ room, locked, save, close }: Props) {
  const [original] = useState(room.title)
  const [name, setName] = useState(room.title)
  const [error, setError] = useFeedback()
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const stale = room.title !== original && room.title !== name.trim()
  const problem = stale
    ? t('session.rename.concurrentEdit')
    : locked
      ? t('session.rename.waitUntilIdle')
      : error

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true })
    input.current?.select()
  }, [])

  async function submit() {
    if (saving || stale || locked) return
    const title = name.trim()
    if (!title) {
      setError('session.rename.required')
      input.current?.focus()
      return
    }
    if (title === room.title) return close()
    setSaving(true)
    setError('')
    try {
      await save(title, room.updated)
      close()
    } catch (e) {
      setSaving(false)
      setError(errorFeedback(e))
    }
  }

  return (
    <div
      className="chat-head row room-name-editor"
      role="group"
      aria-label={t('chat.renameSession')}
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
        aria-label={t('session.rename.name')}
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
        {saving ? t('common.saving') : t('common.save')}
      </button>
      <button className="secondary" disabled={saving} onClick={close}>
        {t('common.cancel')}
      </button>
      {problem && (
        <span id="room-name-error" className="error" role="alert">
          {problem}
        </span>
      )}
    </div>
  )
}
