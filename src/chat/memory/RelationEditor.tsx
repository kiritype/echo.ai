import { t } from '../../i18n/index.ts'
import { ArrowRightLeft, ChevronDown, Plus, Trash2 } from 'lucide-react'
import type { Bot, Memory, Room } from '../../../shared/types.ts'
import { localImageUrl } from '../../../shared/works/gallery.ts'
import { nextRelation, type relationPeople, reverseRelation } from './relationPeople.ts'

type Relation = Memory['relations'][number]

function Person({ name, avatar }: { name: string; avatar?: string }) {
  return (
    <span className="memory-person">
      {avatar && localImageUrl.test(avatar) ? (
        <img src={avatar} alt="" />
      ) : (
        <span aria-hidden="true">{Array.from(name)[0] || '?'}</span>
      )}
      <strong>{name || t('common.name')}</strong>
    </span>
  )
}

type Props = {
  bot: Bot
  room: Room
  userName: string
  people: ReturnType<typeof relationPeople>
  relations: Relation[]
  editing: string
  setEditing: (id: string) => void
  busy: boolean
  change: (patch: Pick<Memory, 'relations'>) => void
}

export function RelationEditor({
  bot,
  room,
  userName,
  people,
  relations,
  editing,
  setEditing,
  busy,
  change,
}: Props) {
  const avatars = new Map(bot.characters.map((c) => [c.id, c.avatar]))
  function avatar(name: string, id?: string) {
    if (id) return avatars.get(id)
    if (name === userName) return room.prefs.avatar
    if (name === bot.title && people.suggestions.includes(name)) return bot.cover
  }

  function changeRelation(id: string, patch: Partial<Relation>) {
    change({ relations: relations.map((r) => (r.id === id ? { ...r, ...patch } : r)) })
  }
  function addRelation() {
    const id = crypto.randomUUID()
    const pair = nextRelation(userName, people, relations)
    change({ relations: [{ id, ...pair, label: '', detail: '' }, ...relations] })
    setEditing(id)
  }

  return (
    <>
      <div className="row memory-between">
        <span className="hint">
          {relations.length ? t('relationship.directionHint') : t('relationship.emptyGraph')}
        </span>
        <button className="secondary" disabled={busy} onClick={addRelation}>
          <Plus size={16} />
          {t('relationship.add')}
        </button>
      </div>
      <datalist id="memory-names">
        {[...people.suggestions, userName].map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {relations.map((r) => (
        <div key={r.id} className="panel stack">
          <button
            className="memory-edge"
            aria-expanded={editing === r.id}
            disabled={busy}
            onClick={() => setEditing(editing === r.id ? '' : r.id)}
          >
            <Person name={people.display(r.from, r.fromId)} avatar={avatar(r.from, r.fromId)} />
            <span className="memory-link">{r.label || t('relationship.edit')}</span>
            <Person name={people.display(r.to, r.toId)} avatar={avatar(r.to, r.toId)} />
            <ChevronDown size={16} />
          </button>
          {editing !== r.id && r.detail && <span className="hint">{r.detail}</span>}
          {editing === r.id && (
            <>
              <div className="memory-names">
                <label className="field">
                  {t('relationship.person')}
                  <input
                    list="memory-names"
                    maxLength={100}
                    value={r.fromId ? people.display(r.from, r.fromId) : r.from}
                    disabled={busy}
                    onChange={(e) => changeRelation(r.id, people.select('from', e.target.value))}
                  />
                </label>
                <button
                  className="icon"
                  aria-label={t('relationship.reverseDirection')}
                  disabled={busy}
                  onClick={() => changeRelation(r.id, reverseRelation(r))}
                >
                  <ArrowRightLeft size={16} />
                </button>
                <label className="field">
                  {t('relationship.counterpart')}
                  <input
                    list="memory-names"
                    maxLength={100}
                    value={r.toId ? people.display(r.to, r.toId) : r.to}
                    disabled={busy}
                    onChange={(e) => changeRelation(r.id, people.select('to', e.target.value))}
                  />
                </label>
              </div>
              {(['from', 'to'] as const).map((side) => {
                const name = r[side]
                if ((side === 'from' ? r.fromId : r.toId) || !people.canLink(name)) return null
                return (
                  <button
                    key={side}
                    className="secondary"
                    disabled={busy}
                    onClick={() => changeRelation(r.id, people.select(side, name))}
                  >
                    {t('relationship.linkCurrentPerson', name)}
                  </button>
                )
              })}
              <label className="field">
                {t('relationship.label')}
                <input
                  maxLength={100}
                  value={r.label}
                  disabled={busy}
                  placeholder={t('relationship.labelExample')}
                  onChange={(e) => changeRelation(r.id, { label: e.target.value })}
                />
              </label>
              <label className="field">
                {t('relationship.details')}
                <textarea
                  rows={2}
                  maxLength={3000}
                  value={r.detail}
                  disabled={busy}
                  placeholder={t('relationship.detailPlaceholder')}
                  onChange={(e) => changeRelation(r.id, { detail: e.target.value })}
                />
              </label>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => change({ relations: relations.filter((item) => item.id !== r.id) })}
              >
                <Trash2 size={16} />
                {t('relationship.delete')}
              </button>
            </>
          )}
        </div>
      ))}
    </>
  )
}
