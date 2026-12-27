import { t } from '../../i18n/index.ts'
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
  const problem = stale ? t('chat.deletePairStale') : locked ? t('chat.deletePairBusy') : error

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
    <Modal title={t('chat.confirmDeletePair')} width={480} close={() => !submitting.current && close()}>
      <div className="delete-pair stack">
        <div className="pair-preview">
          {room.messages.slice(pos, pos + 2).map((m) => (
            <div key={m.role}>
              <strong>{m.role === 'user' ? t('chat.myInput') : t('common.reply')}</strong>
              <p>{m.content.replace(/\s+/g, ' ').trim()}</p>
            </div>
          ))}
        </div>
        <p>{t('chat.deletePairPermanent')}</p>
        {(room.answerVersions?.[answerId]?.total ?? 0) > 1 && (
          <p className="error">{t('chat.versions.delete', room.answerVersions![answerId].total)}</p>
        )}
        {reset && <p className="error">{t('chat.deletePairMemoryEffect')}</p>}
        <p className="hint">{t('chat.deletePairScope')}</p>
        {problem && (
          <div role="alert" className="error">
            {problem}
          </div>
        )}
        <div className="row">
          <span className="spacer" />
          <button className="secondary" ref={cancel} disabled={saving} onClick={close}>
            {t('common.cancel')}
          </button>
          <button className="primary" disabled={saving || stale || locked} onClick={remove}>
            <Trash2 size={15} />
            {saving ? t('common.deleting') : t('chat.deletePair')}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function DeletedNotice({
  room,
  open,
  close,
  locked,
}: {
  room: Room
  open: () => void
  close: () => void
  locked: boolean
}) {
  const pending = room.messages.slice(room.processed).filter((m) => m.role === 'user').length
  return (
    <div className="deleted-pair row" role="status">
      <span>{t('chat.pairDeleted')}</span>
      {pending > 0 && (
        <button disabled={locked} onClick={open}>
          {t('chat.pendingMemoryCount', pending)}
        </button>
      )}
      <button className="icon" title={t('chat.dismissDeleteNotice')} onClick={close}>
        <X size={15} />
      </button>
    </div>
  )
}
