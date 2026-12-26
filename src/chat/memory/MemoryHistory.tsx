import { t, locale, localizeMessage } from '../../i18n/index.ts'
import { useEffect, useState } from 'react'
import { History } from 'lucide-react'
import {
  completedTurns,
  type Bot,
  type MemorySnapshot,
  type Revision,
  type Room,
} from '../../../shared/types.ts'
import { localFetch } from '../../shared/api/api.ts'
import { factPeriod } from './facts.ts'
import { relationPeople } from './relationPeople.ts'

type MemoryHistoryProps = {
  room: Room
  characters: Bot['characters']
  userName: string
  distinguishNamesakes?: boolean
  load: (snapshot: MemorySnapshot) => void
}

export function MemoryHistory(props: MemoryHistoryProps) {
  const [loaded, setLoaded] = useState<{
    roomId: string
    updated: number
    history: Revision<MemorySnapshot>[]
  }>()
  const [error, setError] = useState<{ message?: string }>()
  const { id: roomId, updated } = props.room
  // Keep expanded revisions mounted during a background refresh. A retry
  // may invalidate them, so wait for the new list before allowing restore.
  const history = loaded?.roomId === roomId ? loaded.history : undefined
  useEffect(() => {
    const controller = new AbortController()
    setError(undefined)
    async function fetchHistory() {
      try {
        const res = await localFetch('/api/rooms/' + encodeURIComponent(roomId) + '/history', {
          signal: controller.signal,
        })
        const data: Revision<MemorySnapshot>[] | { error: string } = await res.json()
        if ('error' in data) throw new Error(data.error)
        if (!controller.signal.aborted) setLoaded({ roomId, updated, history: data })
      } catch (e) {
        if (!controller.signal.aborted) setError({ message: e instanceof Error ? e.message : undefined })
      }
    }
    void fetchHistory()
    return () => controller.abort()
  }, [roomId, updated])

  if (error)
    return (
      <div className="error" role="alert">
        {error.message ? localizeMessage(error.message) : t('history.loadFailed')}
      </div>
    )
  if (!history)
    return (
      <div className="hint" role="status">
        {t('history.loading')}
      </div>
    )
  if (!history.length) return <div className="hint">{t('history.noMemoryVersions')}</div>
  return <MemoryVersions history={history} refreshing={loaded?.updated !== updated} {...props} />
}

export function MemoryVersions({
  history,
  refreshing,
  room,
  characters,
  userName,
  distinguishNamesakes,
  load,
}: MemoryHistoryProps & { history: Revision<MemorySnapshot>[]; refreshing?: boolean }) {
  const turn = completedTurns(room.messages)
  const { historical } = relationPeople(
    characters,
    userName,
    history.flatMap((v) => v.value.memory.relations),
    undefined,
    distinguishNamesakes === true,
  )
  return (
    <>
      <div className="hint">{t('history.restoreMemoryHint')}</div>
      {history.map(({ id, date, note, value, invalidated }) => {
        const exceeds =
          value.processed > room.count ||
          value.memory.facts.some((f) => (f.validFrom ?? 0) > turn || (f.validUntil ?? 0) > turn)
        return (
          <details className="panel memory-version" key={id}>
            <summary>
              {new Date(date).toLocaleString(locale())} · {localizeMessage(note)}
              {(invalidated || exceeds) && (
                <span className="memory-badge">{t('history.differentConversation')}</span>
              )}
            </summary>
            <div className="stack">
              {exceeds ? (
                <p className="hint">{t('history.futureVersionHint')}</p>
              ) : (
                invalidated && <p className="hint">{t('history.outdatedVersionHint')}</p>
              )}
              <span className="hint">
                {t(
                  'history.memorySnapshotCounts',
                  value.processed,
                  value.memory.facts.length,
                  value.memory.relations.length,
                )}
              </span>
              {value.memory.summary && <div>{t('history.sharedMemo', value.memory.summary)}</div>}
              {value.memory.facts.map((f) => (
                <div key={f.id}>
                  {f.content}{' '}
                  <small>
                    ·{' '}
                    {f.pending
                      ? t('memory.pendingReview')
                      : f.validUntil !== undefined
                        ? t('memory.retired')
                        : t('memory.active')}{' '}
                    · {factPeriod(f)}
                  </small>
                </div>
              ))}
              {value.memory.relations.map((r) => (
                <div key={r.id}>
                  {historical(r.from, r.fromId)} → {historical(r.to, r.toId)} · {r.label} {r.detail}
                </div>
              ))}
              <button
                className="secondary"
                disabled={exceeds || refreshing}
                onClick={() => {
                  if (invalidated && !confirm(t('history.confirmRestoreOutdated'))) return
                  load(value)
                }}
              >
                <History size={16} />{' '}
                {invalidated ? t('history.loadPreviousConversation') : t('history.loadVersion')}
              </button>
            </div>
          </details>
        )
      })}
    </>
  )
}
