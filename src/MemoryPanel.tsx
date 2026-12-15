import { useEffect, useState } from 'react'
import { ArrowRightLeft, ChevronDown, History, Pin, Plus, Sparkles, Trash2 } from 'lucide-react'
import {
  providers,
  type Bot,
  type Memory,
  type MemorySnapshot,
  type Revision,
  type Room,
  type Settings,
} from '../shared.ts'
import './memory.css'
import { localFetch, visibleCharacters } from './api.ts'
import { RelationHistory } from './RelationHistory.tsx'

type MemoryDraft = MemorySnapshot & { baseUpdated: number }
type Props = {
  room: Room
  locked?: boolean
  relationsOnly?: boolean
  bot: Bot
  settings: Settings
  onSave: (snapshot: MemoryDraft) => Promise<void>
  onSummarize: () => Promise<void>
  onClose: () => void
}
type Relation = Memory['relations'][number]
type Fact = Memory['facts'][number]
const tabs = ['요약', '장기 기억', '이력'] as const
const relationTabs = ['관계도', '변화 이력'] as const
type Tab = (typeof tabs)[number] | (typeof relationTabs)[number]

function Person({ name, avatar }: { name: string; avatar?: string }) {
  return (
    <span className="memory-person">
      {avatar && /^\/(art|uploads)\/[\w-]+\.webp$/.test(avatar) ? (
        <img src={avatar} alt="" />
      ) : (
        <span aria-hidden="true">{Array.from(name)[0] || '?'}</span>
      )}
      <strong>{name || '이름'}</strong>
    </span>
  )
}

function MemoryHistory({ roomId, load }: { roomId: string; load: (snapshot: MemorySnapshot) => void }) {
  const [history, setHistory] = useState<Revision<MemorySnapshot>[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    async function fetchHistory() {
      try {
        const res = await localFetch('/api/rooms/' + encodeURIComponent(roomId) + '/history', {
          signal: controller.signal,
        })
        const data: Revision<MemorySnapshot>[] | { error: string } = await res.json()
        if ('error' in data) throw new Error(data.error)
        setHistory(data)
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : '이력을 불러오지 못했습니다.')
      }
    }
    void fetchHistory()
    return () => controller.abort()
  }, [roomId])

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
  return (
    <>
      <div className="hint">
        이전 버전을 불러온 뒤 저장하면 해당 시점의 요약, 장기 기억과 관계도를 복원합니다.
      </div>
      {history.map(({ id, date, note, value }) => (
        <details className="panel memory-version" key={id}>
          <summary>
            {new Date(date).toLocaleString('ko-KR')} · {note}
          </summary>
          <div className="stack">
            <span className="hint">
              메시지 {value.processed}개 반영 · 기억 {value.memory.facts.length}개 · 관계{' '}
              {value.memory.relations.length}개
            </span>
            {value.memory.summary && <div>{value.memory.summary}</div>}
            {value.memory.facts.map((f) => (
              <div key={f.id}>• {f.content}</div>
            ))}
            {value.memory.relations.map((r) => (
              <div key={r.id}>
                {r.from} → {r.to} · {r.label} {r.detail}
              </div>
            ))}
            <button className="secondary" onClick={() => load(value)}>
              <History size={16} /> 이 버전 불러오기
            </button>
          </div>
        </details>
      ))}
    </>
  )
}

export function MemoryPanel({
  room,
  bot,
  settings,
  relationsOnly,
  locked,
  onSave,
  onSummarize,
  onClose,
}: Props) {
  const [tab, setTab] = useState<Tab>(relationsOnly ? '관계도' : '요약')
  const [draft, setDraft] = useState<MemoryDraft>()
  const [editing, setEditing] = useState('')
  const [busy, setBusy] = useState<'save' | 'summary'>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // A background job may refresh room while the user edits another version.
  const baseUpdated = draft?.baseUpdated ?? room.updated
  const stale = baseUpdated !== room.updated
  const { memory, processed } = draft ?? room
  const { facts, relations } = memory
  const userName = room.prefs.userName || settings.userName
  const model = settings.separate ? settings.memory : settings.chat
  const modelName = model.model
  const pending = Math.max(0, room.messages.length - processed)
  const turns = room.messages.slice(processed).filter((m) => m.role === 'user').length
  const schedule = !settings.interval
    ? '자동 갱신 꺼짐 · 수동 갱신만 가능'
    : `요약·장기 기억·관계 자동 갱신 · 미반영 ${turns}/${settings.interval}턴`
  const avatars = new Map(bot.characters.map((c) => [c.name, c.avatar]))
  if (!bot.characters.length) avatars.set(bot.title, bot.cover)
  avatars.set(userName, room.prefs.avatar)
  // Past relationships keep their portraits, but only enabled characters are suggested for new ones.
  const cast = bot.characters.length ? visibleCharacters(bot).map((c) => c.name) : [bot.title]
  const names = [...new Set([...cast, userName])]

  function change(patch: Partial<Memory>) {
    setError('')
    setDraft({ memory: { ...memory, ...patch }, processed, baseUpdated })
  }
  function changeFact(id: string, patch: Partial<Fact>) {
    change({ facts: facts.map((f) => (f.id === id ? { ...f, ...patch } : f)) })
  }
  function changeRelation(id: string, patch: Partial<Relation>) {
    change({ relations: relations.map((r) => (r.id === id ? { ...r, ...patch } : r)) })
  }
  function addRelation() {
    const id = crypto.randomUUID()
    const from = userName
    const to =
      names.find((name) => name !== from && !relations.some((r) => r.from === from && r.to === name)) ?? ''
    change({ relations: [{ id, from, to, label: '', detail: '' }, ...relations] })
    setEditing(id)
  }

  async function run(action: 'save' | 'summary') {
    if (busy || locked || stale) return
    setError('')
    setNotice('')
    setBusy(action)
    try {
      if (action === 'summary') {
        await onSummarize()
        setNotice('기억 갱신을 요청했습니다.')
        return
      }
      if (facts.some((f) => !f.content.trim())) {
        setTab('장기 기억')
        throw new Error('내용이 비어 있는 기억을 채우거나 삭제해 주세요.')
      }
      if (facts.some((f) => f.keywords.some((k) => k.trim().length > 100))) {
        setTab('장기 기억')
        throw new Error('키워드는 각각 100자 이내로 입력해 주세요.')
      }
      const pairs = new Set<string>()
      const cleaned = relations.map((r) => {
        const from = r.from.trim(),
          to = r.to.trim(),
          label = r.label.trim()
        const pair = JSON.stringify([from, to]).normalize('NFKC').toLowerCase()
        if (!from || !to || !label || from === to || pairs.has(pair)) {
          setTab('관계도')
          setEditing(r.id)
          throw new Error(
            pairs.has(pair)
              ? '이미 같은 방향의 관계가 있습니다.'
              : '서로 다른 두 이름과 관계를 입력해 주세요.',
          )
        }
        pairs.add(pair)
        return { ...r, from, to, label, detail: r.detail.trim() }
      })
      await onSave({
        baseUpdated,
        processed,
        memory: {
          summary: memory.summary.trim(),
          relations: cleaned,
          facts: facts.map((f) => ({
            ...f,
            content: f.content.trim(),
            keywords: [...new Set(f.keywords.map((k) => k.trim()).filter(Boolean))],
          })),
        },
      })
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : '기억을 갱신할 수 없습니다.')
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <div className="memory-panel stack" aria-busy={!!busy}>
      <nav className="tabs" aria-label="기억 항목">
        {(relationsOnly ? relationTabs : tabs).map((t) => (
          <button
            key={t}
            className={tab === t ? 'active' : ''}
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            disabled={!!busy}
          >
            {t === '관계도' ? '현재 관계' : t}
          </button>
        ))}
      </nav>
      {notice && (
        <div role="status" className="hint">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {tab === '요약' && (
        <>
          <label className="field">
            대화 요약
            <textarea
              rows={8}
              maxLength={10000}
              value={memory.summary}
              placeholder="중요한 사건이나 다음 대화에 이어갈 상황을 기록하세요."
              disabled={!!busy}
              onChange={(e) => change({ summary: e.target.value })}
            />
          </label>
          <div className="panel stack">
            <div className="row memory-between">
              <strong>
                메시지 {processed}개 반영 · 미반영 {pending}개
              </strong>
              <button
                className="secondary"
                disabled={locked || !!busy || !!draft || !pending}
                onClick={() => run('summary')}
              >
                <Sparkles size={16} />
                {busy === 'summary' ? '요약 중…' : '지금 요약'}
              </button>
            </div>
            <div className="hint">
              {providers[model.provider]} · {modelName || '모델 미설정'} · {schedule}
              <br />
              {draft
                ? '수정한 내용을 저장한 뒤 요약할 수 있습니다.'
                : '미반영 대화를 순서대로 읽고 요약, 장기 기억과 관계도를 갱신합니다.'}
            </div>
          </div>
        </>
      )}
      {tab === '장기 기억' && (
        <>
          <div className="row memory-between">
            <span className="hint">
              {schedule}
              <br />
              고정한 기억을 우선 반영하고, 추가로 최대 {room.prefs.factLimit}개를 불러옵니다.
              <br />
              최근 메시지 4개에 키워드가 나온 기억을 먼저, 키워드가 없는 기억을 나중에 반영합니다.
            </span>
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() =>
                change({
                  facts: [...facts, { id: crypto.randomUUID(), content: '', keywords: [], pinned: false }],
                })
              }
            >
              <Plus size={16} />
              기억 추가
            </button>
          </div>
          {facts.toReversed().map((fact, index) => (
            <div className="panel stack" key={fact.id}>
              <div className="row memory-between">
                <strong>기억 {index + 1}</strong>
                <div className="row">
                  <button
                    className="secondary"
                    disabled={!!busy}
                    aria-pressed={fact.pinned}
                    onClick={() => changeFact(fact.id, { pinned: !fact.pinned })}
                  >
                    <Pin size={15} fill={fact.pinned ? 'currentColor' : 'none'} />
                    {fact.pinned ? '고정됨' : '고정'}
                  </button>
                  <button
                    className="icon"
                    aria-label={`기억 ${index + 1} 삭제`}
                    disabled={!!busy}
                    onClick={() => change({ facts: facts.filter((f) => f.id !== fact.id) })}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
              <textarea
                rows={2}
                maxLength={3000}
                disabled={!!busy}
                aria-label={`기억 ${index + 1} 내용`}
                value={fact.content}
                placeholder="예전부터 진한 커피보다 홍차를 좋아한다."
                onChange={(e) => changeFact(fact.id, { content: e.target.value })}
              />
              <label className="field">
                키워드
                <input
                  value={fact.keywords.join(',')}
                  disabled={!!busy}
                  placeholder="커피, 홍차, 카페"
                  onChange={(e) => changeFact(fact.id, { keywords: e.target.value.split(',') })}
                />
              </label>
            </div>
          ))}
        </>
      )}
      {tab === '관계도' && (
        <>
          <div className="row memory-between">
            <div>
              <strong>현재 관계 {relations.length}개</strong>
              <p className="hint">
                {schedule}
                <br />
                미반영 메시지 {pending}개 · 대화에서 확인된 관계 변화만 기록합니다.
              </p>
            </div>
            <button
              className="secondary"
              disabled={locked || !!busy || !!draft || !pending}
              onClick={() => run('summary')}
            >
              <Sparkles size={15} />
              {busy === 'summary' ? '분석 중…' : '지금 갱신'}
            </button>
          </div>
          <div className="row memory-between">
            <span className="hint">
              {relations.length
                ? '왼쪽 인물이 상대를 어떻게 보는지 나타냅니다.'
                : '아직 기록된 관계가 없습니다. 처음 만난 상황을 직접 설정할 수 있어요.'}
            </span>
            <button className="secondary" disabled={!!busy} onClick={addRelation}>
              <Plus size={16} />
              관계 추가
            </button>
          </div>
          <datalist id="memory-names">
            {names.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          {relations.map((r) => (
            <div key={r.id} className="panel stack">
              <button
                className="memory-edge"
                aria-expanded={editing === r.id}
                disabled={!!busy}
                onClick={() => setEditing(editing === r.id ? '' : r.id)}
              >
                <Person name={r.from} avatar={avatars.get(r.from)} />
                <span className="memory-link">{r.label || '관계 입력'}</span>
                <Person name={r.to} avatar={avatars.get(r.to)} />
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
                        value={r.from}
                        disabled={!!busy}
                        onChange={(e) => changeRelation(r.id, { from: e.target.value })}
                      />
                    </label>
                    <button
                      className="icon"
                      aria-label="관계 방향 바꾸기"
                      disabled={!!busy}
                      onClick={() => changeRelation(r.id, { from: r.to, to: r.from })}
                    >
                      <ArrowRightLeft size={16} />
                    </button>
                    <label className="field">
                      상대
                      <input
                        list="memory-names"
                        maxLength={100}
                        value={r.to}
                        disabled={!!busy}
                        onChange={(e) => changeRelation(r.id, { to: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className="field">
                    관계
                    <input
                      maxLength={100}
                      value={r.label}
                      disabled={!!busy}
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
                      disabled={!!busy}
                      placeholder="어떤 계기로 관계가 바뀌었나요?"
                      onChange={(e) => changeRelation(r.id, { detail: e.target.value })}
                    />
                  </label>
                  <button
                    className="secondary"
                    disabled={!!busy}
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
      )}
      {tab === '변화 이력' && <RelationHistory room={room} />}
      {tab === '이력' && (
        <MemoryHistory
          roomId={room.id}
          load={(snapshot) => {
            setError('')
            setDraft({ ...snapshot, baseUpdated })
            setTab('요약')
            setNotice('이전 버전을 불러왔습니다. 저장하기 전까지 현재 기억을 유지합니다.')
          }}
        />
      )}
      <div className="actions">
        {stale ? (
          <small role="alert">
            편집 중 기록이 바뀌었습니다. 필요한 내용을 복사한 뒤 취소하고 다시 여세요.
          </small>
        ) : locked && !busy ? (
          <small role="status">최신 대화를 확인한 뒤 저장할 수 있습니다.</small>
        ) : null}
        <button className="secondary" disabled={!!busy} onClick={onClose}>
          {draft ? '취소' : '닫기'}
        </button>
        <button
          className="primary"
          disabled={locked || stale || !draft || !!busy}
          onClick={() => run('save')}
        >
          {busy === 'save' ? '저장 중…' : relationsOnly ? '관계 저장' : '기억 저장'}
        </button>
      </div>
    </div>
  )
}
