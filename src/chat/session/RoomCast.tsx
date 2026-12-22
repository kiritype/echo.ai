import { useState } from 'react'
import { ChevronRight, Pencil, Search } from 'lucide-react'
import { groupCast } from '../../../shared/characters/cast.ts'
import { activationKeywords, characterNameKey, type Bot, type Character } from '../../../shared/types.ts'
import { CharacterLabel, displayNames } from '../../shared/ui/CharacterLabel.tsx'
import { useLab } from '../../settings/labs/LabContext.tsx'

type Props = {
  characters: Character[]
  lore?: Bot['lore']
  userName?: string
  guests?: Character[]
  disabledIds?: string[]
  locked: boolean
  saving: boolean
  error: string
  edit: () => void
  inspect: (subject?: string) => void
  toggle: (ids: string[], enabled: boolean) => void
}

function Person({
  person,
  label,
  guest,
  linked,
  enabled,
  locked,
  toggle,
  inspect,
}: {
  person: Character
  label: string
  guest: boolean
  linked: boolean
  enabled: boolean
  locked: boolean
  toggle: Props['toggle']
  inspect: Props['inspect']
}) {
  const [expanded, show] = useState(false)
  return (
    <div className="cast-member">
      <div className="cast-line">
        <button
          type="button"
          className="cast-toggle"
          data-enabled={enabled}
          aria-label={label + ' 인물 관리'}
          aria-haspopup="dialog"
          disabled={locked}
          title={label + ' 인물 관리'}
          onClick={() => inspect('cast:' + person.id)}
        >
          {person.avatar ? (
            <img className="portrait" src={person.avatar} alt="" loading="lazy" />
          ) : (
            <span className="portrait placeholder" aria-hidden="true">
              {Array.from(person.name)[0]}
            </span>
          )}
          <span className="cast-member-name">
            <CharacterLabel name={person.name} label={label} />
          </span>
          {guest && <span className="cast-tag">방 전용</span>}
        </button>
        <button
          type="button"
          role="switch"
          className="cast-participation"
          aria-checked={enabled}
          aria-label={label + ' 참여'}
          title={label + (enabled ? ' · 이 방에서 끄기' : ' · 이 방에서 켜기')}
          disabled={locked}
          onClick={() => toggle([person.id], !enabled)}
        >
          <span className="cast-switch" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon cast-about"
          aria-label={label + ' 설명'}
          aria-expanded={expanded}
          title={expanded ? '설명 접기' : '설명 보기'}
          onClick={() => show(!expanded)}
        >
          <ChevronRight size={15} />
        </button>
      </div>
      {expanded && (
        <div className="cast-bio">
          <strong>{label}</strong> ·{' '}
          {!enabled
            ? '이 방에서 꺼짐'
            : linked
              ? '로어북 조건 사용'
              : person.always === false
                ? '키워드로 활성화'
                : '항상 포함'}
          {person.role && <p>이곳의 역할 · {person.role}</p>}
          {!linked && person.always === false && (
            <p>호출 키워드 · {activationKeywords(person).join(', ') || '없음'}</p>
          )}
          <p>{person.description || '등록된 설명이 없습니다.'}</p>
        </div>
      )}
    </div>
  )
}

export function RoomCast({
  characters,
  lore,
  userName,
  guests,
  disabledIds,
  locked,
  saving,
  error,
  edit,
  toggle,
  inspect,
}: Props) {
  const [query, search] = useState('')
  const [collapsed, fold] = useState<Set<string>>(() => new Set())
  const off = new Set(disabledIds)
  const cast = characters.filter((c) => c.enabled !== false)
  const labels = displayNames(characters, useLab('namesakes'), userName)
  const guestIds = new Set(guests?.map((person) => person.id))
  const linked = new Set(lore?.map((entry) => entry.characterId))
  const term = characterNameKey(query)
  const count = (people: Character[]) => people.filter((c) => !off.has(c.id)).length
  const groups = groupCast(cast)
  const grouped = groups.some((g) => g.key)
  const matches = groups.flatMap((g) => {
    const members =
      !term || characterNameKey(g.name).includes(term)
        ? g.members
        : g.members.filter((c) =>
            [c.name, labels.get(c.id) ?? '', ...(c.keywords ?? [])].some((value) =>
              characterNameKey(value).includes(term),
            ),
          )
    return members.length ? [{ ...g, members }] : []
  })
  return (
    <div className="room-cast">
      <div className="cast-heading">
        <strong>이 방에 참여</strong>
        <span className="cast-total" aria-live="polite">
          {count(cast)} / {cast.length}명
        </span>
        <span className="spacer" />
        <button
          type="button"
          title="작품의 등장인물 관리"
          className="cast-edit"
          disabled={locked}
          onClick={edit}
        >
          <Pencil size={13} /> 작품에서 편집
        </button>
      </div>
      {!!cast.length && (
        <label className="cast-lookup">
          <Search size={14} />
          <input
            type="search"
            aria-label="이 방의 인물 검색"
            placeholder="이름, 키워드, 그룹 검색"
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
      <small className="cast-hint" role="status">
        {saving
          ? '저장 중…'
          : locked
            ? '생성이나 편집이 끝나면 바꿀 수 있어요.'
            : '이름을 누르면 상세 정보가 열립니다. 참여 스위치는 바로 저장됩니다.'}
      </small>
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
                    label={labels.get(person.id) ?? person.name}
                    guest={guestIds.has(person.id)}
                    linked={linked.has(person.id)}
                    enabled={!off.has(person.id)}
                    locked={locked}
                    toggle={toggle}
                    inspect={inspect}
                  />
                ))}
            </div>
          )
        })}
        {!cast.length ? (
          <small>
            {characters.length
              ? '작품에서 인물 사용을 켜거나 이 방에 인물을 추가하세요.'
              : '보관함의 캐릭터를 이 방에 추가해 보세요.'}
          </small>
        ) : !matches.length ? (
          <small>검색 결과가 없습니다.</small>
        ) : null}
      </div>
    </div>
  )
}
