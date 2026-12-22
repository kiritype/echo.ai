import { useLayoutEffect, useState } from 'react'
import { Plus, Sparkles } from 'lucide-react'
import {
  completedTurns,
  currentFact,
  factKey,
  memoryInterval,
  providers,
  type Bot,
  type Memory,
  type MemorySnapshot,
  type Room,
  type Settings,
} from '../../../shared/types.ts'
import { activeModel, runsLocally } from '../../../shared/models/modelRoutes.ts'
import { renderNames } from '../../../shared/chat/names.ts'
import { labEnabled } from '../../../labs/registry.ts'
import { intervalLabel, pendingTurns } from './memorySchedule.ts'
import { relationPair, sameEndpoint } from '../../../shared/characters/characterNames.ts'
import { factLabel, incompleteKey } from './facts.ts'
import { MemoryFacts } from './MemoryFacts.tsx'
import { MemoryHistory } from './MemoryHistory.tsx'
import { RelationEditor } from './RelationEditor.tsx'
import { RelationHistory } from './RelationHistory.tsx'
import { cleanRelation, relationPeople } from './relationPeople.ts'

type MemoryDraft = MemorySnapshot & { baseUpdated: number }
type Props = {
  room: Room
  locked?: boolean
  relationsOnly?: boolean
  onSearch?: () => void
  bot: Bot
  settings: Settings
  onSave: (snapshot: MemoryDraft) => Promise<void>
  onSummarize: () => Promise<void>
  onClose: () => void
  onCancel?: () => void
  onState?: (state: 'clean' | 'dirty' | 'busy') => void
}
const tabs = ['요약', '장기 기억', '이력'] as const
const relationTabs = ['관계도', '변화 이력'] as const
type Tab = (typeof tabs)[number] | (typeof relationTabs)[number]

export function MemoryPanel({
  room,
  bot,
  settings,
  relationsOnly,
  onSearch,
  locked,
  onSave,
  onSummarize,
  onClose,
  onCancel,
  onState,
}: Props) {
  const [tab, setTab] = useState<Tab>(relationsOnly ? '관계도' : '요약')
  const [draft, setDraft] = useState<MemoryDraft>()
  const [editing, setEditing] = useState('')
  const [busy, setBusy] = useState<'save' | 'summary'>()
  const state = busy ? 'busy' : draft ? 'dirty' : 'clean'
  useLayoutEffect(() => {
    onState?.(state)
    return () => onState?.('clean')
  }, [state, onState])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // A background job may refresh room while the user edits another version.
  const baseUpdated = draft?.baseUpdated ?? room.updated
  const stale = baseUpdated !== room.updated
  const userName = room.prefs.userName || settings.userName
  const { memory, processed } = draft ?? room
  const { facts, relations } = memory
  const turn = completedTurns(room.messages)
  const latest = room.chunks?.at(-1)
  const suggestions = facts.filter((fact) => fact.pending).length
  const model = activeModel(settings, 'memory')
  const modelName = model.model
  const pending = pendingTurns(room, processed)
  const interval = memoryInterval(room.prefs, settings)
  const source = room.prefs.memoryInterval === undefined ? '전체 설정' : '이 방 설정'
  const schedule = `${source} · ${intervalLabel(interval)} 갱신 · 미반영 ${pending}턴`
  const costHint = !runsLocally(model) && ' 외부 API로 미반영 대화를 보내며 추가 비용이 발생할 수 있습니다.'
  const distinguishNamesakes = labEnabled(settings, 'namesakes', room.prefs)
  const people = relationPeople(bot.characters, userName, relations, bot.title, distinguishNamesakes)
  function stage(snapshot: MemorySnapshot) {
    setError('')
    const same =
      !stale &&
      snapshot.processed === room.processed &&
      JSON.stringify(snapshot.memory) === JSON.stringify(room.memory)
    setDraft(same ? undefined : { ...snapshot, baseUpdated })
  }
  function change(patch: Partial<Memory>) {
    stage({ memory: { ...memory, ...patch }, processed })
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
      const keys = new Set<string>()
      for (const fact of facts.filter(currentFact)) {
        if (incompleteKey(fact)) {
          setTab('장기 기억')
          throw new Error('대상과 속성은 함께 입력하거나 둘 다 비워 주세요.')
        }
        const key = factKey(fact)
        if (!key) continue
        if (keys.has(key)) {
          setTab('장기 기억')
          throw new Error(
            `‘${factLabel(fact)}’에 사용 중인 기억이 여러 개입니다. 이전 기억의 사용을 끝내거나 대상과 속성을 구분해 주세요.`,
          )
        }
        keys.add(key)
      }
      const pairs = new Set<string>()
      const cleaned = relations.map(cleanRelation)
      for (const r of cleaned) {
        const { from, to, label } = r
        const pair = relationPair(r)
        const ambiguous =
          relationsOnly &&
          (people.unresolved(from, r.fromId) || people.unresolved(to, r.toId)) &&
          !room.memory.relations.some((prior) => prior.id === r.id && relationPair(prior) === pair)
        if (!from || !to || !label || sameEndpoint(r) || pairs.has(pair) || ambiguous) {
          setTab('관계도')
          setEditing(r.id)
          if (ambiguous)
            throw new Error(
              distinguishNamesakes
                ? '이름이 같은 인물이 있습니다. 목록에서 구분 표시가 붙은 인물을 선택하세요.'
                : '이름이 같은 인물이 있습니다. 이름을 다르게 짓거나 전체 설정 → 실험실에서 동명이인 구분을 켜세요.',
            )
          throw new Error(
            pairs.has(pair)
              ? '이미 같은 방향의 관계가 있습니다.'
              : '서로 다른 두 인물과 관계를 입력해 주세요.',
          )
        }
        pairs.add(pair)
      }
      await onSave({
        baseUpdated,
        processed,
        memory: {
          summary: memory.summary.trim(),
          relations: cleaned,
          facts: facts.map((f) => ({
            ...f,
            subject: f.subject?.trim() || undefined,
            attribute: f.attribute?.trim() || undefined,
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
            {t === '장기 기억' && suggestions > 0 && <span className="memory-badge">확인 {suggestions}</span>}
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
          <section className="panel stack memory-latest" aria-label="최근 턴 요약">
            <div className="row memory-between">
              <strong>
                {latest
                  ? `${latest.turn}턴${latest.source === 'model' ? ' 모델 요약' : ' 원문 발췌'}`
                  : '턴별 기억'}
              </strong>
              <button
                className="fact-highlight"
                disabled={!onSearch || !!busy || !!draft || locked}
                onClick={onSearch}
              >
                청크 {room.chunks?.length ?? 0}개 보기
              </button>
            </div>
            <p>
              {latest?.summary
                ? renderNames(latest.summary, { title: bot.title, userName })
                : '대화 한 쌍이 저장되면 이곳에 최근 턴의 기억이 표시됩니다.'}
            </p>
            <div className="row memory-between">
              <div className="hint">
                {providers[model.provider]} · {modelName || '모델 미설정'}
                <br />
                {schedule}
              </div>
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
              {!pending
                ? '새 문답이 한 쌍 이상 쌓이면 요약할 수 있습니다.'
                : draft
                  ? '수정한 내용을 저장한 뒤 요약할 수 있습니다.'
                  : '미반영 대화를 읽고 턴별 요약과 사실, 관계를 갱신합니다.'}
              {pending > 0 && costHint}
            </div>
          </section>
          <label className="field">
            공통 메모
            <textarea
              rows={3}
              maxLength={10000}
              value={memory.summary}
              placeholder="이 방에서 계속 참고할 내용을 적어 주세요."
              disabled={!!busy}
              onChange={(e) => change({ summary: e.target.value })}
            />
            <small>
              기존 누적 요약을 보관합니다. 턴별 요약은 별도로 저장됩니다. 구형 누적 요약 형식으로 응답하는
              모델은 이 메모를 갱신할 수 있습니다.
            </small>
          </label>
        </>
      )}
      {tab === '장기 기억' && (
        <>
          <div className="row memory-between">
            <span className="hint">
              고정한 사실을 우선 반영하고, 대화에 키워드가 나온 사실부터 최대 {room.prefs.factLimit}개를
              추가합니다. 턴별 기록은 채팅 상단의 돋보기에서 볼 수 있습니다.
            </span>
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() =>
                change({
                  facts: [
                    ...facts,
                    {
                      id: crypto.randomUUID(),
                      content: '',
                      keywords: [],
                      pinned: false,
                      validFrom: turn,
                      manual: true,
                    },
                  ],
                })
              }
            >
              <Plus size={16} />
              기억 추가
            </button>
          </div>
          <MemoryFacts facts={facts} turn={turn} busy={!!busy} edit={(facts) => change({ facts })} />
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
                {pending
                  ? '미등록 인물도 대화에 이름과 관계 변화가 나오면 기록합니다.'
                  : '새 문답이 한 쌍 이상 쌓이면 갱신할 수 있습니다.'}
                {pending > 0 && costHint}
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
          <RelationEditor
            bot={bot}
            room={room}
            userName={userName}
            people={people}
            relations={relations}
            editing={editing}
            setEditing={setEditing}
            busy={!!busy}
            change={change}
          />
        </>
      )}
      {tab === '변화 이력' && (
        <RelationHistory
          room={room}
          characters={bot.characters}
          userName={userName}
          distinguishNamesakes={distinguishNamesakes}
        />
      )}
      {tab === '이력' && (
        <MemoryHistory
          room={room}
          characters={bot.characters}
          userName={userName}
          distinguishNamesakes={distinguishNamesakes}
          load={(snapshot) => {
            if (draft && !confirm('편집 중인 내용을 버리고 이전 기억을 불러올까요?')) return
            stage(snapshot)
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
        <button className="secondary" disabled={!!busy} onClick={onCancel ?? onClose}>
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
