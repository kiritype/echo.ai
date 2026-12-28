import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ListMinus } from 'lucide-react'
import type { Room } from '../../../shared/types.ts'
import { t } from '../../i18n/index.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { Modal } from '../../shared/ui/Modal.tsx'

type Snapshot = { updated: number; names: string[]; enabled: boolean }

type Props = {
  room: Room
  change: (room: Room) => void
  saving: boolean
  setSaving: (value: boolean) => void
}

export function CharacterExclusions({ disabled, ...props }: Props & { disabled: boolean }) {
  const [open, show] = useState(false)
  return (
    <>
      <button
        type="button"
        className="secondary exclusion-open"
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        <ListMinus size={15} />
        {t('chat.exclusions.title')}
      </button>
      {open && <ExclusionsDialog {...props} close={() => show(false)} />}
    </>
  )
}

function ExclusionsDialog({ room, change, saving, setSaving, close }: Props & { close: () => void }) {
  const path = 'rooms/' + room.id + '/people/exclusions'
  const [snapshot, show] = useState<Snapshot>()
  const [reload, refresh] = useState(0)
  const [selected, select] = useState<string[]>([])
  const [error, warn] = useState('')
  const [notice, announce] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    show(undefined)
    select([])
    warn('')
    announce('')
    request<Snapshot>(path, undefined, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) show(value)
      })
      .catch((e) => {
        if (!controller.signal.aborted) warn(errorText(e))
      })
    return () => controller.abort()
  }, [path, reload])

  // Never retry against a newer snapshot. A name could have been removed
  // and then excluded again by a different edit in the meantime.
  async function release() {
    if (!snapshot || saving || !selected.length || error) return
    setSaving(true)
    announce('')
    try {
      const result = await request<Room>(path, { baseUpdated: snapshot.updated, names: selected })
      change(result)
      show({
        ...snapshot,
        updated: result.updated,
        names: snapshot.names.filter((n) => !selected.includes(n)),
      })
      select([])
      announce(t('chat.exclusions.released', selected.length))
    } catch (e) {
      warn(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <Modal title={t('chat.exclusions.title')} close={() => !saving && close()} width={520}>
      <div className="stack">
        <p className="hint">{t('chat.exclusions.hint')}</p>
        {snapshot && !snapshot.enabled && <small>{t('chat.exclusions.disabled')}</small>}
        {snapshot ? (
          snapshot.names.length ? (
            <div className="exclusion-list" role="group" aria-label={t('chat.exclusions.title')}>
              {snapshot.names.map((name) => (
                <label key={name}>
                  <input
                    type="checkbox"
                    disabled={saving || !!error}
                    checked={selected.includes(name)}
                    onChange={(e) =>
                      select(e.target.checked ? [...selected, name] : selected.filter((n) => n !== name))
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
          ) : (
            <p>{t('chat.exclusions.empty')}</p>
          )
        ) : (
          !error && <p role="status">{t('common.loading')}</p>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
        <div className="row exclusion-actions">
          <button className="secondary" disabled={saving} onClick={() => refresh((n) => n + 1)}>
            {t('common.reloadList')}
          </button>
          <button className="primary" disabled={saving || !selected.length || !!error} onClick={release}>
            {t('chat.exclusions.release', selected.length)}
          </button>
        </div>
      </div>
    </Modal>,
    document.body,
  )
}
