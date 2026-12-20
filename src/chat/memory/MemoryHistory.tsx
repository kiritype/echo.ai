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
  const [history, setHistory] = useState<Revision<MemorySnapshot>[]>()
  const [error, setError] = useState('')
  const { id: roomId, updated } = props.room
  useEffect(() => {
    const controller = new AbortController()
    setHistory(undefined)
    setError('')
    async function fetchHistory() {
      try {
        const res = await localFetch('/api/rooms/' + encodeURIComponent(roomId) + '/history', {
          signal: controller.signal,
        })
        const data: Revision<MemorySnapshot>[] | { error: string } = await res.json()
        if ('error' in data) throw new Error(data.error)
        if (!controller.signal.aborted) setHistory(data)
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : '이력을 불러오지 못했습니다.')
      }
    }
    void fetchHistory()
    return () => controller.abort()
  }, [roomId, updated])

  if (error)
    return (
      <div className="error" role="alert">
        {error}
      </div>
    )
  if (!history)
    return (
      <div className="hint" role="status">
        이력을 불러오는 중…
      </div>
    )
  if (!history.length) return <div className="hint">저장된 기억 이력이 없습니다.</div>
  return <MemoryVersions history={history} {...props} />
}

export function MemoryVersions({
  history,
  room,
  characters,
  userName,
  distinguishNamesakes,
  load,
}: MemoryHistoryProps & { history: Revision<MemorySnapshot>[] }) {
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
      <div className="hint">
        이전 버전을 불러온 뒤 저장하면 해당 시점의 공통 메모, 장기 기억과 관계도를 복원합니다.
      </div>
      {history.map(({ id, date, note, value, invalidated }) => {
        const exceeds =
          value.processed > room.count ||
          value.memory.facts.some((f) => (f.validFrom ?? 0) > turn || (f.validUntil ?? 0) > turn)
        return (
          <details className="panel memory-version" key={id}>
            <summary>
              {new Date(date).toLocaleString('ko-KR')} · {note}
              {(invalidated || exceeds) && <span className="memory-badge">현재 대화와 다른 기록</span>}
            </summary>
            <div className="stack">
              {exceeds ? (
                <p className="hint">현재 대화보다 뒤의 기록입니다. 내용만 확인할 수 있습니다.</p>
              ) : (
                invalidated && (
                  <p className="hint">
                    대화가 바뀌어 자동으로 사용하지 않는 기록입니다. 복원하면 지금 대화에 없는 사건이나 관계도
                    돌아옵니다.
                  </p>
                )
              )}
              <span className="hint">
                메시지 {value.processed}개 반영 · 기억 {value.memory.facts.length}개 · 관계{' '}
                {value.memory.relations.length}개
              </span>
              {value.memory.summary && <div>공통 메모 · {value.memory.summary}</div>}
              {value.memory.facts.map((f) => (
                <div key={f.id}>
                  {f.content}{' '}
                  <small>
                    · {f.pending ? '확인 대기' : f.validUntil !== undefined ? '종료' : '사용 중'} ·{' '}
                    {factPeriod(f)}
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
                disabled={exceeds}
                onClick={() => {
                  if (
                    invalidated &&
                    !confirm(
                      '이 기록에는 삭제하거나 변경한 대화의 내용이 남아 있을 수 있습니다. 공통 메모와 장기 기억, 관계를 편집 화면에 불러올까요?',
                    )
                  )
                    return
                  load(value)
                }}
              >
                <History size={16} /> {invalidated ? '이전 대화의 기록 불러오기' : '이 버전 불러오기'}
              </button>
            </div>
          </details>
        )
      })}
    </>
  )
}
