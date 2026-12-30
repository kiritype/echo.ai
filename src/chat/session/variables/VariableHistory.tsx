import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type {
  SessionVariable,
  SessionVariables,
  VariableResult,
} from '../../../../shared/chat/sessionVariables.ts'
import type { ReadingRoom } from '../../../../shared/chat/transcriptPage.ts'
import { locale, t } from '../../../i18n/index.ts'
import { request, errorText } from '../../../shared/api/api.ts'
import { VariableOutcome } from '../../messages/VariableOutcome.tsx'
import { Disclosure } from '../SessionControls.tsx'

function timeline(room: ReadingRoom) {
  const entries: { turn: number; at?: number; result: VariableResult }[] = []
  const manual = room.variableHistory ?? []
  let offset = 0
  let turn = 0
  for (let pos = 0; pos <= room.count; pos++) {
    if (pos > 1 && room.messages[pos - 1]?.role === 'assistant' && room.messages[pos - 2]?.role === 'user') {
      turn++
      const result = room.variableResults?.[room.messageIds?.[pos - 1] ?? '']
      if (result && (result.changes.length || result.warning)) entries.push({ turn, result })
    }
    while (offset < manual.length && manual[offset].position <= pos) {
      const { at, changes } = manual[offset++]
      if (changes.length) entries.push({ turn, at, result: { changes } })
    }
  }
  return entries.reverse()
}

export function VariableHistory({ room }: { room: ReadingRoom }) {
  const [limit, setLimit] = useState(20)
  const [full, setFull] = useState<ReadingRoom>()
  const [load, setLoad] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!load) return
    const abort = new AbortController()
    setError('')
    request<ReadingRoom>('rooms/' + room.id, undefined, abort.signal)
      .then((fresh) => {
        if (abort.signal.aborted) return
        if (fresh.id !== room.id || fresh.updated !== room.updated) throw Error(t('chat.conversationChanged'))
        setFull(fresh)
        setLoad(false)
      })
      .catch((err) => {
        if (abort.signal.aborted) return
        setError(errorText(err))
        setLoad(false)
      })
    return () => abort.abort()
  }, [room.id, room.updated, load])
  const source = full?.id === room.id && full.updated === room.updated ? full : room
  const entries = useMemo(() => timeline(source), [source])
  return (
    <Disclosure title={t('variables.history')}>
      {!entries.length && !source.partial && <small>{t('variables.empty')}</small>}
      {entries.slice(0, limit).map(({ turn, at, result }, i) => (
        <div key={i}>
          <small>
            {turn ? t('chat.turn', turn) : t('common.openingScene')}
            {at !== undefined &&
              ' · ' + t('variables.manual') + ' · ' + new Date(at).toLocaleString(locale())}
          </small>
          <VariableOutcome result={result} />
        </div>
      ))}
      {limit < entries.length && (
        <button type="button" onClick={() => setLimit(limit + 20)}>
          {t('variables.older')}
        </button>
      )}
      {source.partial && (
        <button type="button" disabled={load} onClick={() => setLoad(true)}>
          {load ? t('common.loading') : t('variables.loadOlder')}
        </button>
      )}
      {error && <small className="error">{error}</small>}
    </Disclosure>
  )
}

function formatted(v?: SessionVariable) {
  return v ? String(v.value) + (v.unit ?? '') : '—'
}

export function VariableComparison({
  room,
  preview,
  current,
  next,
  editing,
}: {
  room: ReadingRoom
  preview: SessionVariables
  current: number
  next: number
  editing: boolean
}) {
  const saved = new Map(room.prefs.sessionVariables?.variables.map((v) => [v.id, v]))
  const projected = new Map(preview.variables.map((v) => [v.id, v]))
  const ids = new Set([...saved.keys(), ...projected.keys()])
  if (!ids.size) return null
  return (
    <div className="sv-compare sp-card sp-stack">
      <div className="sp-label">{t('variables.choiceStatus', current, next)}</div>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('variables.label')}</th>
            <th scope="col">{t('variables.saved')}</th>
            <th scope="col">{t('variables.next')}</th>
          </tr>
        </thead>
        <tbody>
          {Array.from(ids, (id) => (
            <tr key={id}>
              <th scope="row">{saved.get(id)?.label ?? projected.get(id)?.label}</th>
              <td>{formatted(saved.get(id))}</td>
              <td>{formatted(projected.get(id))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <small>
        {t('variables.choiceHint')} {editing && t('variables.choiceEdit')}
      </small>
    </div>
  )
}

export function VariableScene({
  room,
  enabled,
  manage,
  projection,
}: {
  room: ReadingRoom
  enabled: boolean
  manage: () => void
  projection?: ReactNode
}) {
  const values = room.prefs.sessionVariables?.variables ?? []
  if (!enabled && !values.length && !room.variableHistory?.length && !room.variableResults) return null
  return (
    <div className="sv-panel sp-card sp-stack">
      <div className="sp-label">{t('settings.labs.sessionVariables')}</div>
      {!enabled && <small>{t('variables.paused')}</small>}
      {projection ??
        values.map((v) => (
          <div className="sv-reading" key={v.id}>
            <span>{v.label}</span>
            <strong>{formatted(v)}</strong>
          </div>
        ))}
      <button type="button" onClick={manage}>
        {enabled ? t('variables.edit') : t('session.general.labs')}
      </button>
      <VariableHistory room={room} />
    </div>
  )
}
