import { t, locale, localizeMessage } from '../../i18n/index.ts'
import { Network } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { RoomPerson } from '../../../shared/characters/people.ts'
import { relationPair } from '../../../shared/characters/characterNames.ts'
import { characterNameKey as key, type RelationEvent, type Room } from '../../../shared/types.ts'
import { useLab } from '../../settings/labs/LabContext.tsx'
import { errorText, request } from '../../shared/api/api.ts'
import { relationPeople } from '../memory/relationPeople.ts'
import './personRelations.css'

type Props = {
  person: RoomPerson
  people: RoomPerson[]
  room: Room
  openGraph?: () => void
}
type Relation = Room['memory']['relations'][number]

// Cast members keep their IDs after renames. A matching name alone can belong
// to a different person, including an NPC who predated the registered cast.
function endpointMatcher({ person, people, room }: Props) {
  if (person.kind === 'cast') return (_name: string, id?: string) => !!id && person.subject === 'cast:' + id
  const name = key(person.name)
  const user = key(room.prefs.userName)
  if (person.kind === 'persona') {
    if (name !== user || person.subject !== 'persona:' + (room.prefs.personaSource?.id ?? user)) return
  } else if (
    !person.active ||
    person.subject !== 'npc:' + name ||
    name === user ||
    people.some((p) => p.kind === 'cast' && key(p.name) === name)
  )
    return
  return (label: string, id?: string) => !id && key(label) === name
}

export function PersonRelations(props: Props) {
  return <RoomRelations key={props.room.id} {...props} />
}

function RoomRelations(props: Props) {
  const [events, setEvents] = useState<RelationEvent[]>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const id = props.room.id
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    request<RelationEvent[]>('rooms/' + id + '/relations', undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setEvents(data)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e))
      })
    return () => controller.abort()
  }, [id, props.room.updated, attempt])
  return (
    <PersonRelationList
      key={props.person.subject}
      {...props}
      events={events}
      error={error}
      onRetry={() => {
        setError('')
        retry(attempt + 1)
      }}
    />
  )
}

type ListProps = Props & { events?: RelationEvent[]; error?: string; onRetry?: () => void }

export function PersonRelationList(props: ListProps) {
  const { people, room, openGraph, events, error, onRetry } = props
  const [limit, setLimit] = useState(5)
  const match = endpointMatcher(props)
  const outgoing = (r: Relation) => match?.(r.from, r.fromId)
  const includes = (r: Relation) => outgoing(r) || match?.(r.to, r.toId)
  const links = room.memory.relations
    .filter(includes)
    .sort((a, b) => Number(outgoing(b)) - Number(outgoing(a)))
  const history = events?.flatMap((e) => {
    const before = e.previous && includes(e.previous) ? e.previous : null
    const after = e.current && includes(e.current) ? e.current : null
    const edge = after ?? before
    return edge ? [{ e, before, after, edge }] : []
  })
  const cast = people
    .filter((p) => p.kind === 'cast')
    .map((p) => ({
      id: p.subject.slice('cast:'.length),
      name: p.name,
      avatar: p.avatar ?? '',
      enabled: p.active,
    }))
  const labels = relationPeople(
    cast,
    room.prefs.userName,
    [
      ...room.memory.relations,
      ...(events ?? []).flatMap((e) => [e.current, e.previous].filter((r) => r !== null)),
    ],
    undefined,
    useLab('namesakes'),
  )
  function pair(r: Relation, label = labels.display) {
    return (
      <span className="person-relation-pair">
        <span className={outgoing(r) ? 'selected' : undefined}>{label(r.from, r.fromId)}</span>
        {' → '}
        <span className={!outgoing(r) ? 'selected' : undefined}>{label(r.to, r.toId)}</span>
      </span>
    )
  }
  return (
    <div className="person-relations">
      <div className="row">
        <h3>
          {t('relationship.currentHeading')}
          <small>{t('common.count', links.length)}</small>
        </h3>
        {openGraph && (
          <button type="button" className="secondary" onClick={openGraph}>
            <Network size={15} aria-hidden="true" />
            {t('relationship.openFullMap')}
          </button>
        )}
      </div>
      {!match ? (
        <p className="hint">{t('relationship.ambiguousPerson')}</p>
      ) : (
        <>
          {links.length ? (
            <ul>
              {links.map((r) => (
                <li key={r.id}>
                  <div className="row">
                    {pair(r)} <strong>{r.label}</strong>
                  </div>
                  {r.detail && <p>{r.detail}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">{t('relationship.noPersonLinks')}</p>
          )}
          <h3>
            {t('relationship.historyHeading')}
            {history && <small>{t('common.itemCount', history.length)}</small>}
          </h3>
          {error ? (
            <div className="row" role="alert">
              <span className="error">{error}</span>
              <button type="button" className="secondary" onClick={onRetry}>
                {t('common.retry')}
              </button>
            </div>
          ) : !history ? (
            <p className="hint" role="status">
              {t('history.loading')}
            </p>
          ) : !history.length ? (
            <p className="hint">{t('relationship.emptyPersonHistory')}</p>
          ) : (
            <ol>
              {history.slice(0, limit).map(({ e, before, after, edge }) => (
                <li key={e.id + ':' + edge.id}>
                  <div className="row">
                    <b>{e.turn ? t('chat.turn', e.turn) : t('common.openingScene')}</b>
                    <small>
                      {e.note.startsWith('모델')
                        ? t('relationship.recordedByModel')
                        : localizeMessage(e.note)}{' '}
                      · {new Date(e.date).toLocaleString(locale())}
                    </small>
                  </div>
                  {before && after && relationPair(before) !== relationPair(after) && (
                    <del>{pair(before, labels.historical)}</del>
                  )}
                  {pair(edge, labels.historical)}
                  <p>
                    {before?.label ??
                      (e.previous ? t('relationship.endpointChanged') : t('relationship.noRecord'))}{' '}
                    →{' '}
                    <b>
                      {after?.label ??
                        (e.current ? t('relationship.endpointChanged') : t('relationship.delete'))}
                    </b>
                  </p>
                  {before?.detail && before.detail !== after?.detail && <del>{before.detail}</del>}
                  {after?.detail && <p>{after.detail}</p>}
                </li>
              ))}
            </ol>
          )}
          {history && history.length > limit && (
            <button className="secondary" type="button" onClick={() => setLimit(limit + 5)}>
              {t('relationship.moreHistory')}
            </button>
          )}
        </>
      )}
    </div>
  )
}
