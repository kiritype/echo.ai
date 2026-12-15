import { useState } from 'react'
import { ChevronRight, Plus, Search, Users } from 'lucide-react'
import { groupCast } from '../cast.ts'
import { characterNameKey, type Character } from '../shared.ts'
import './room-cast.css'

type Props = {
  characters: Character[]
  disabledIds?: string[]
  locked: boolean
  saving: boolean
  error: string
  edit: () => void
  toggle: (ids: string[], enabled: boolean) => void
}

function Person({
  person,
  enabled,
  locked,
  toggle,
}: {
  person: Character
  enabled: boolean
  locked: boolean
  toggle: Props['toggle']
}) {
  const [expanded, show] = useState(false)
  return (
    <div className="cast-member">
      <div className="cast-line">
        <button
          type="button"
          className="cast-toggle"
          aria-pressed={enabled}
          aria-label={person.name}
          disabled={locked}
          title={person.name + (enabled ? ' · 이 방에서 끄기' : ' · 이 방에서 켜기')}
          onClick={() => toggle([person.id], !enabled)}
        >
          {person.avatar ? (
            <img className="portrait" src={person.avatar} alt="" loading="lazy" />
          ) : (
            <span className="portrait placeholder" aria-hidden="true">
              {Array.from(person.name)[0]}
            </span>
          )}
          <span className="cast-member-name">{person.name}</span>
          <span className="cast-switch" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon cast-about"
          aria-label={person.name + ' 설명'}
          aria-expanded={expanded}
          title={expanded ? '설명 접기' : '설명 보기'}
          onClick={() => show(!expanded)}
        >
          <ChevronRight size={15} />
        </button>
      </div>
      {expanded && (
        <div className="cast-bio">
          <strong>{person.name}</strong> ·{' '}
          {!enabled ? '이 방에서 꺼짐' : person.always === false ? '키워드로 활성화' : '항상 포함'}
          <p>{person.description || '등록된 설명이 없습니다.'}</p>
        </div>
      )}
    </div>
  )
}

export function RoomCast({ characters, disabledIds, locked, saving, error, edit, toggle }: Props) {
  const [query, search] = useState('')
  const [collapsed, fold] = useState<Set<string>>(() => new Set())
  const off = new Set(disabledIds)
  const cast = characters.filter((c) => c.enabled !== false)
  const searchable = cast.length >= 10
  const term = searchable ? characterNameKey(query) : ''
  const count = (people: Character[]) => people.filter((c) => !off.has(c.id)).length
  const groups = groupCast(cast)
  const grouped = groups.some((g) => g.key)
  const matches = groups.flatMap((g) => {
    const members =
      !term || characterNameKey(g.name).includes(term)
        ? g.members
        : g.members.filter((c) => characterNameKey(c.name).includes(term))
    return members.length ? [{ ...g, members }] : []
  })
  return (
    <div className="room-cast">
      <div className="rail-title">
        <Users size={16} />
        등장인물
        {!!cast.length && (
          <span className="cast-total" aria-live="polite">
            {count(cast)} / {cast.length}
          </span>
        )}
        <span className="spacer" />
        <button type="button" title="등장인물 관리" className="icon" onClick={edit}>
          <Plus size={16} />
        </button>
      </div>
      {searchable && (
        <label className="cast-lookup">
          <Search size={14} />
          <input
            type="search"
            aria-label="이 방의 인물 검색"
            placeholder="이름, 그룹 검색"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {locked && !saving && <small className="cast-hint">생성이나 편집이 끝나면 바꿀 수 있어요.</small>}
      <div className="cast-list" aria-busy={saving}>
        {matches.map(({ key, name, members }) => {
          const on = count(members)
          const hidden = grouped && !term && collapsed.has(key)
          const bulk = (enable: boolean) => {
            const action = enable ? '켜기' : '끄기'
            return (
              <button
                type="button"
                className="cast-bulk"
                disabled={locked}
                aria-label={name + (term ? ' 검색 결과 모두 ' : ' 모두 ') + action}
                onClick={() =>
                  toggle(
                    members.map((c) => c.id),
                    enable,
                  )
                }
              >
                {term ? '결과 ' : '모두 '}
                {action}
              </button>
            )
          }
          return (
            <div key={key} className="cast-section">
              {grouped && (
                <div className="cast-group-head">
                  <button
                    type="button"
                    className="cast-fold"
                    title={name}
                    aria-expanded={!hidden}
                    disabled={!!term}
                    onClick={() => {
                      const next = new Set(collapsed)
                      if (hidden) next.delete(key)
                      else next.add(key)
                      fold(next)
                    }}
                  >
                    <ChevronRight size={14} />
                    <b>{name}</b>
                    <small>
                      {on}/{members.length}
                    </small>
                  </button>
                  {on < members.length && bulk(true)}
                  {on > 0 && bulk(false)}
                </div>
              )}
              {!hidden &&
                members.map((person) => (
                  <Person
                    key={person.id}
                    person={person}
                    enabled={!off.has(person.id)}
                    locked={locked}
                    toggle={toggle}
                  />
                ))}
            </div>
          )
        })}
        {!cast.length ? (
          <button type="button" onClick={edit}>
            {characters.length ? '작품에서 인물 사용 설정' : '캐릭터 추가'}
          </button>
        ) : !matches.length ? (
          <small>검색 결과가 없습니다.</small>
        ) : (
          <small className="cast-hint">이름을 누르면 이 방에서만 켜거나 끕니다.</small>
        )}
      </div>
    </div>
  )
}
