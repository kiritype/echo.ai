import { useEffect, useState } from 'react'
import type { RelationEvent, Room } from '../shared.ts'
import { errorText, request, preview } from './api.ts'

export function RelationHistory({ room }: { room: Room }) {
  const [events, setEvents] = useState<RelationEvent[]>()
  const [person, filter] = useState('')
  const [error, warn] = useState('')
  useEffect(() => {
    let live = true
    request<RelationEvent[]>('rooms/' + room.id + '/relations')
      .then((values) => {
        if (live) setEvents(values)
      })
      .catch((e) => {
        if (live) warn(errorText(e))
      })
    return () => {
      live = false
    }
  }, [room.id, room.updated])
  if (error) return <div className="error">{error}</div>
  if (!events) return <span>이력을 불러오는 중…</span>
  if (!events.length)
    return <p className="hint">관계가 생기거나 바뀌면 이곳에 대화 턴과 변화가 기록됩니다.</p>
  const participants = (e: RelationEvent) => [e.previous, e.current].flatMap((r) => (r ? [r.from, r.to] : []))
  const names = [...new Set(events.flatMap(participants))]
  const records = person ? events.filter((e) => participants(e).includes(person)) : events
  return (
    <>
      <div className="row memory-between">
        <strong>변화 {records.length}건</strong>
        <select
          aria-label="인물별 이력"
          style={{ maxWidth: 200 }}
          value={person}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">모든 인물</option>
          {names.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </div>
      <div className="timeline">
        {records.map((e) => {
          const { previous: prev, current: now } = e
          const edge = (now || prev)!
          const directionChanged = prev && now && (prev.from !== now.from || prev.to !== now.to)
          return (
            <section key={e.id + ':' + edge.id}>
              <div className="row">
                <b>{e.turn ? e.turn + '턴' : '첫 장면'}</b>
                <small>
                  {e.note.startsWith('모델') ? '모델이 기록' : e.note} ·{' '}
                  {new Date(e.date).toLocaleString('ko-KR')}
                </small>
              </div>
              <h3>
                {directionChanged && (
                  <del>
                    {prev.from} → {prev.to}{' '}
                  </del>
                )}
                {edge.from} → {edge.to}
              </h3>
              <p>
                <span>{prev?.label || '기록 없음'}</span>　→　<strong>{now?.label || '관계 삭제'}</strong>
              </p>
              {prev?.detail && prev.detail !== now?.detail && (
                <div className="hint">
                  <del>{prev.detail}</del>
                </div>
              )}
              {now?.detail && <p>{now.detail}</p>}
              {!!e.position && (
                <details>
                  <summary>기록 시점의 대화</summary>
                  {room.messages.slice(Math.max(0, e.position - 2), e.position).map((m, i) => (
                    <div className="panel" key={i}>
                      <b>{m.role === 'user' ? room.prefs.userName : room.title}</b>
                      <div>{preview(m.content) || m.content}</div>
                    </div>
                  ))}
                </details>
              )}
            </section>
          )
        })}
      </div>
    </>
  )
}
