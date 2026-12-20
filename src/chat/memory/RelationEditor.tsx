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
      <strong>{name || '이름'}</strong>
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
    if (!bot.characters.length && name === bot.title) return bot.cover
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
          {relations.length
            ? '왼쪽 인물이 상대를 어떻게 보는지 나타냅니다.'
            : '아직 기록된 관계가 없습니다. 처음 만난 상황을 직접 설정할 수 있어요.'}
        </span>
        <button className="secondary" disabled={busy} onClick={addRelation}>
          <Plus size={16} />
          관계 추가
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
            <span className="memory-link">{r.label || '관계 입력'}</span>
            <Person name={people.display(r.to, r.toId)} avatar={avatar(r.to, r.toId)} />
            <ChevronDown size={16} />
          </button>
          {editing !== r.id && r.detail && <span className="hint">{r.detail}</span>}
          {editing === r.id && (
            <>
              <div className="memory-names">
                <label className="field">
                  인물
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
                  aria-label="관계 방향 바꾸기"
                  disabled={busy}
                  onClick={() => changeRelation(r.id, reverseRelation(r))}
                >
                  <ArrowRightLeft size={16} />
                </button>
                <label className="field">
                  상대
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
                    현재 등장인물 ‘{name}’에 연결
                  </button>
                )
              })}
              <label className="field">
                관계
                <input
                  maxLength={100}
                  value={r.label}
                  disabled={busy}
                  placeholder="신뢰하는 동료"
                  onChange={(e) => changeRelation(r.id, { label: e.target.value })}
                />
              </label>
              <label className="field">
                상세 내용
                <textarea
                  rows={2}
                  maxLength={3000}
                  value={r.detail}
                  disabled={busy}
                  placeholder="어떤 계기로 관계가 바뀌었나요?"
                  onChange={(e) => changeRelation(r.id, { detail: e.target.value })}
                />
              </label>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => change({ relations: relations.filter((item) => item.id !== r.id) })}
              >
                <Trash2 size={16} />
                관계 삭제
              </button>
            </>
          )}
        </div>
      ))}
    </>
  )
}
