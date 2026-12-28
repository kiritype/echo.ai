import { t } from '../../i18n/index.ts'
import { useEffect, useRef, useState } from 'react'
import { Download, FlaskConical, History } from 'lucide-react'
import { labEnabled, roomLabs } from '../../../labs/registry.ts'
import type { ReadingRoom } from '../../../shared/chat/transcriptPage.ts'
import type { Room } from '../../../shared/types.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { Disclosure, Toggle } from './SessionControls.tsx'
import { ScopeBadge } from './ScopeBadge.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

// A paged transcript contains empty placeholders. Never include those in a file.
export async function transcriptText(room: ReadingRoom, type: 'json' | 'txt', signal: AbortSignal) {
  const {
    title,
    prefs: { userName },
  } = room
  const source = room.partial ? await request<Room>('rooms/' + room.id, undefined, signal) : room
  if (source.id !== room.id || source.updated !== room.updated || source.messages.length !== room.count)
    throw Error(t('chat.conversationChanged'))
  const { messages } = source
  return type === 'json'
    ? JSON.stringify({ title, userName, messages }, null, 2)
    : [
        title,
        ...messages.map(
          (turn) => '[' + (turn.role === 'user' ? userName : t('common.character')) + ']\n' + turn.content,
        ),
      ].join('\n\n')
}

function download(title: string, type: 'json' | 'txt', data: string) {
  const link = document.createElement('a')
  const mime = type === 'json' ? 'application/json' : 'text/plain'
  link.href = URL.createObjectURL(new Blob([data], { type: mime + ';charset=utf-8' }))
  link.download = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '.' + type
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function GeneralSettings({
  room,
  prefs,
  title,
  settings,
  edit,
  link,
  exportBook,
}: RoomSettingsEditor & {
  title: string
  exportBook?: (format: 'pdf' | 'epub') => void
}) {
  const pending = useRef<AbortController | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => pending.current?.abort(), [room.id, room.updated])
  async function saveText(type: 'json' | 'txt') {
    if (!exportBook || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setError('')
    try {
      const data = await transcriptText(room, type, controller.signal)
      if (!controller.signal.aborted) download(room.title, type, data)
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e))
    } finally {
      pending.current = null
      setLoading(false)
    }
  }
  return (
    <>
      <div className="sp-label">
        {t('session.general.chatName')}
        <ScopeBadge />
      </div>
      <input
        aria-label={t('session.general.chatName')}
        maxLength={100}
        value={title}
        onChange={(e) => edit({}, e.target.value)}
      />
      {link('rooms', t('session.general.chatList'), <History size={16} />)}
      {roomLabs.length > 0 && (
        <Disclosure title={t('session.general.labs')} icon={<FlaskConical size={16} />}>
          {roomLabs.map(({ id, name, description }) => (
            <label className="field" key={id} data-scope-target={'lab-' + id}>
              <span>
                {t(name)}
                <ScopeBadge source={prefs.labs?.[id] == null ? 'shared' : 'room'} />
              </span>
              <select
                aria-label={t(name)}
                value={String(prefs.labs?.[id] ?? '')}
                onChange={(event) => {
                  const value = event.target.value
                  edit({ labs: { ...prefs.labs, [id]: value === '' ? null : value === 'true' } })
                }}
              >
                <option value="">
                  {t('session.general.inheritGlobal')}
                  {labEnabled(settings, id) ? t('context.search.enabled') : t('common.off')}
                </option>
                <option value="true">{t('session.general.enableHere')}</option>
                <option value="false">{t('session.general.disableHere')}</option>
              </select>
              <small>{t(description)}</small>
            </label>
          ))}
        </Disclosure>
      )}
      <Toggle
        label={t('session.general.externalImages')}
        target="externalImages"
        source="room"
        checked={prefs.externalImages !== false}
        hint={t('session.general.externalImagePrivacy')}
        change={(externalImages) => edit({ externalImages })}
      />
      {link('context', t('session.general.contextPreview'), <FlaskConical size={16} />)}
      <Disclosure title={t('chat.exportConversation')} icon={<Download size={16} />}>
        <div className="sp-options">
          {(['pdf', 'epub'] as const).map((format) => (
            <button
              key={format}
              type="button"
              disabled={!exportBook || !room.messages.length}
              onClick={() => exportBook?.(format)}
            >
              {format.toUpperCase()}
            </button>
          ))}
        </div>
        <small>
          {!room.messages.length
            ? t('session.export.noMessages')
            : !exportBook
              ? t('session.export.saveBeforeExport')
              : t('session.export.ebookContents')}
        </small>
        <div className="sp-options">
          {(['json', 'txt'] as const).map((type) => (
            <button
              key={type}
              type="button"
              disabled={loading || !exportBook || !room.messages.length}
              onClick={() => saveText(type)}
            >
              {type.toUpperCase()}
            </button>
          ))}
        </div>
        {loading && <small role="status">{t('chat.loadingFullConversation')}</small>}
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
      </Disclosure>
    </>
  )
}
