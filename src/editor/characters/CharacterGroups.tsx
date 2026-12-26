import { t } from '../../i18n/index.ts'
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
      ? t('character.group.reservedName')
      : nextKey && duplicate
        ? t('character.group.duplicateName')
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
    if (confirm(t('character.group.confirmDisband', previous))) {
      change(editGroup(characters, key, '', new Set()))
      close()
    }
  }
  return createPortal(
    <Modal
      title={previous ? t('character.group.edit') : t('character.group.create')}
      close={close}
      width={500}
    >
      <div className="stack group-editor">
        <label className="field">
          {t('character.group.name')}
          <input
            autoFocus
            type="text"
            maxLength={40}
            value={name}
            placeholder={t('character.group.example')}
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
            {t('character.group.members') + ' '}
            <span>{t('common.peopleCount', selected.size)}</span>
          </strong>
          <span className="spacer" />
          <button type="button" disabled={!visible.length} onClick={() => mark(visible, !all)}>
            {term
              ? all
                ? t('character.group.deselectMatches')
                : t('character.group.selectMatches')
              : all
                ? t('character.group.deselectAll')
                : t('common.selectAll')}
          </button>
        </div>
        <label className="cast-search">
          <Search size={15} />
          <input
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder={t('character.group.searchPlaceholder')}
            aria-label={t('character.group.searchMembers')}
          />
        </label>
        <div className="group-members">
          {visible.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                aria-label={c.name.trim() ? labels.get(c.id) : t('common.unnamed')}
                checked={selected.has(c.id)}
                onChange={(e) => mark([c], e.target.checked)}
              />
              {c.avatar ? (
                <img src={c.avatar} alt="" loading="lazy" />
              ) : (
                <span aria-hidden="true">{Array.from(c.name)[0] || '?'}</span>
              )}
              <b>{c.name.trim() ? labels.get(c.id) : t('common.unnamed')}</b>
              <small>
                {c.group || t('common.uncategorized')}
                {c.enabled === false ? ' ' + t('character.group.memberDisabled') : ''}
              </small>
            </label>
          ))}
          {!visible.length && <small>{t('common.noSearchResults')}</small>}
        </div>
        <small>
          {moving ? t('character.group.transferCount', moving) : t('character.group.exclusiveHint') + ' '}
          {t('character.group.applyOnSave')}
        </small>
        <div className="actions">
          {previous && (
            <button type="button" className="group-dissolve" onClick={dissolve}>
              {t('character.group.disband')}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="secondary" onClick={close}>
            {t('common.cancel')}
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
            {t('character.group.apply')}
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
      <label htmlFor="cast-group">{t('character.group.membership')}</label>
      <div className="row cast-group-controls">
        <select
          id="cast-group"
          value={current?.key ?? ''}
          onChange={(e) => {
            const target = groups.find((g) => g.key === e.target.value)
            change(characters.map((c) => (c === person ? { ...c, group: target?.name } : c)))
          }}
        >
          <option value="">{t('common.uncategorized')}</option>
          {groups.map((g) => (
            <option value={g.key} key={g.key}>
              {t('character.group.memberCount', g.name, g.members.length)}
            </option>
          ))}
        </select>
        {current && (
          <button type="button" className="secondary" onClick={() => setEditing(current.name)}>
            <Pencil size={14} />
            {t('character.group.edit')}
          </button>
        )}
        <button type="button" className="secondary" onClick={() => setEditing('')}>
          <FolderPlus size={15} />
          {t('character.group.newGroup')}
        </button>
      </div>
      {!groups.length && <small>{t('character.group.toggleHint')}</small>}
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
