import { useState } from 'react'
import { createPortal } from 'react-dom'
import { FolderPlus, Pencil, Search } from 'lucide-react'
import { characterNameKey, type Character } from '../../../shared/types.ts'
import { editGroup, groupCast, groupKey } from '../../../shared/characters/cast.ts'
import { Modal } from '../../shared/ui/Modal.tsx'

type Props = {
  characters: Character[]
  labels: ReadonlyMap<string, string>
  person: Character
  change: (people: Character[]) => void
}

function GroupDialog({
  characters,
  labels,
  person,
  change,
  previous,
  close,
}: Props & { previous: string; close: () => void }) {
  const [name, rename] = useState(previous)
  const key = characterNameKey(previous)
  const [selected, select] = useState(
    () => new Set(previous ? characters.filter((c) => groupKey(c) === key).map((c) => c.id) : [person.id]),
  )
  const [query, search] = useState('')
  const term = characterNameKey(query)
  const visible = characters.filter(
    (c) =>
      !term ||
      groupKey(c).includes(term) ||
      [c.name, labels.get(c.id) ?? ''].some((s) => characterNameKey(s).includes(term)),
  )
  const all = visible.length > 0 && visible.every((c) => selected.has(c.id))
  const nextKey = characterNameKey(name)
  const duplicate = nextKey !== key && characters.some((c) => groupKey(c) === nextKey)
  const invalid =
    nextKey === '미분류'
      ? '미분류는 그룹이 없는 인물에게 표시되는 이름입니다.'
      : nextKey && duplicate
        ? '같은 이름의 그룹이 있습니다.'
        : ''
  const moving = characters.filter((c) => selected.has(c.id) && c.group && groupKey(c) !== key).length
  function mark(people: Character[], checked: boolean) {
    const next = new Set(selected)
    for (const c of people) {
      if (checked) next.add(c.id)
      else next.delete(c.id)
    }
    select(next)
  }
  function dissolve() {
    if (confirm('‘' + previous + '’ 그룹을 해제할까요? 인물은 모두 미분류로 옮겨집니다.')) {
      change(editGroup(characters, key, '', new Set()))
      close()
    }
  }
  return createPortal(
    <Modal title={previous ? '그룹 편집' : '그룹 만들기'} close={close} width={500}>
      <div className="stack group-editor">
        <label className="field">
          그룹 이름
          <input
            autoFocus
            type="text"
            maxLength={40}
            value={name}
            placeholder="예) 방송국, 도서부"
            onChange={(e) => rename(e.target.value)}
          />
        </label>
        {invalid && (
          <span className="error" role="alert">
            {invalid}
          </span>
        )}
        <div className="row group-selection">
          <strong>
            구성원 <span>{selected.size}명</span>
          </strong>
          <span className="spacer" />
          <button type="button" disabled={!visible.length} onClick={() => mark(visible, !all)}>
            {term ? '검색 결과' : '전체'} {all ? '선택 해제' : '선택'}
          </button>
        </div>
        <label className="cast-search">
          <Search size={15} />
          <input
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="이름, 기존 그룹 검색"
            aria-label="구성원 검색"
          />
        </label>
        <div className="group-members">
          {visible.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                aria-label={c.name.trim() ? labels.get(c.id) : '이름 없음'}
                checked={selected.has(c.id)}
                onChange={(e) => mark([c], e.target.checked)}
              />
              {c.avatar ? (
                <img src={c.avatar} alt="" loading="lazy" />
              ) : (
                <span aria-hidden="true">{Array.from(c.name)[0] || '?'}</span>
              )}
              <b>{c.name.trim() ? labels.get(c.id) : '이름 없음'}</b>
              <small>
                {c.group || '미분류'}
                {c.enabled === false ? ' · 사용 안 함' : ''}
              </small>
            </label>
          ))}
          {!visible.length && <small>검색 결과가 없습니다.</small>}
        </div>
        <small>
          {moving
            ? '다른 그룹에서 ' + moving + '명이 이 그룹으로 이동합니다. '
            : '한 인물은 한 그룹에만 속합니다. '}
          작품을 저장하면 모든 채팅방에 그룹이 표시됩니다.
        </small>
        <div className="actions">
          {previous && (
            <button type="button" className="group-dissolve" onClick={dissolve}>
              그룹 해제
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="secondary" onClick={close}>
            취소
          </button>
          <button
            type="button"
            className="primary"
            disabled={!nextKey || !!invalid || !selected.size}
            onClick={() => {
              change(editGroup(characters, key, name, selected))
              close()
            }}
          >
            그룹 적용
          </button>
        </div>
      </div>
    </Modal>,
    document.body,
  )
}

export function CharacterGroups({ characters, labels, person, change }: Props) {
  const [editing, setEditing] = useState<string>()
  const groups = groupCast(characters).filter((g) => g.key)
  const current = groups.find((g) => g.key === groupKey(person))
  return (
    <div className="field">
      <label htmlFor="cast-group">소속 그룹</label>
      <div className="row cast-group-controls">
        <select
          id="cast-group"
          value={current?.key ?? ''}
          onChange={(e) => {
            const target = groups.find((g) => g.key === e.target.value)
            change(characters.map((c) => (c === person ? { ...c, group: target?.name } : c)))
          }}
        >
          <option value="">미분류</option>
          {groups.map((g) => (
            <option value={g.key} key={g.key}>
              {g.name} · {g.members.length}명
            </option>
          ))}
        </select>
        {current && (
          <button type="button" className="secondary" onClick={() => setEditing(current.name)}>
            <Pencil size={14} />
            그룹 편집
          </button>
        )}
        <button type="button" className="secondary" onClick={() => setEditing('')}>
          <FolderPlus size={15} />새 그룹
        </button>
      </div>
      {!groups.length && <small>인물을 묶어 두면 채팅방마다 그룹을 한 번에 켜거나 끌 수 있어요.</small>}
      {editing !== undefined && (
        <GroupDialog
          characters={characters}
          labels={labels}
          person={person}
          change={change}
          previous={editing}
          close={() => setEditing(undefined)}
        />
      )}
    </div>
  )
}
