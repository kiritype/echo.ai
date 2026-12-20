import { History, Pin, Trash2 } from 'lucide-react'
import { currentFact } from '../../../shared/types.ts'
import {
  applyFact,
  factLabel,
  factPeriod,
  incompleteFact,
  incompleteKey,
  replacedFacts,
  type Fact,
} from './facts.ts'

export function MemoryFacts({
  facts,
  turn,
  busy,
  edit,
}: {
  facts: Fact[]
  turn: number
  busy: boolean
  edit: (facts: Fact[]) => void
}) {
  const ordered = facts.toReversed()
  const pending = ordered.filter((f) => f.pending)
  const active = ordered.filter(currentFact)
  const incomplete = active.filter(incompleteFact)
  const ended = ordered.filter((f) => f.validUntil !== undefined && !f.pending)
  function remove(id: string) {
    edit(facts.filter((f) => f.id !== id).map((f) => (f.replaces === id ? { ...f, replaces: undefined } : f)))
  }
  function change(fact: Fact, patch: Partial<Fact>) {
    edit(facts.map((f) => (f === fact ? { ...f, ...patch } : f)))
  }
  function activate(fact: Fact) {
    const replaced = replacedFacts(facts, fact)
    if (replaced.length) {
      const message = [
        '다음 기억의 사용을 끝내고 선택한 내용으로 바꿀까요?',
        ...replaced.map((f) => (f.pinned ? '• 고정 · ' : '• ') + f.content),
      ]
      if (replaced.some((f) => f.pinned)) message.push('새 기억에도 고정을 유지합니다.')
      if (!confirm(message.join('\n'))) return
    }
    edit(applyFact(facts, fact, turn))
  }
  return (
    <>
      {!!pending.length && (
        <section className="stack fact-suggestions">
          <div>
            <strong>확인이 필요한 변경 {pending.length}개</strong>
            <p className="hint">변경을 적용하고 기억을 저장할 때까지 기존 기억을 사용합니다.</p>
          </div>
          {pending.map((fact) => {
            const replaced = replacedFacts(facts, fact)
            return (
              <article className="panel stack" key={fact.id}>
                <div className="row memory-between">
                  <strong>{factLabel(fact) || '기억 변경'}</strong>
                  <small>{factPeriod(fact)}</small>
                </div>
                {replaced.map((current) => (
                  <div key={current.id}>
                    <small>
                      현재 기억{current.pinned && ' · 고정'}
                      {current.manual && ' · 직접 작성'}
                    </small>
                    <p>{current.content}</p>
                  </div>
                ))}
                {!replaced.length && <small>바꿀 기억이 없어 새 기억으로 추가할 수 있습니다.</small>}
                <div>
                  <small className="fact-highlight">변경 제안</small>
                  <p>{fact.content}</p>
                  {!!fact.keywords.length && <small>{fact.keywords.join(' · ')}</small>}
                </div>
                <div className="row fact-actions">
                  <button className="secondary" disabled={busy} onClick={() => remove(fact.id)}>
                    제안 거절
                  </button>
                  <button
                    className="secondary fact-highlight"
                    disabled={busy || replaced.some(incompleteFact)}
                    onClick={() => activate(fact)}
                  >
                    {replaced.length ? '변경 적용' : '새 기억으로 추가'}
                  </button>
                </div>
              </article>
            )
          })}
        </section>
      )}
      <strong>사용 중인 기억 {active.length}개</strong>
      {active.map((fact, index) => (
        <article className="panel stack" key={fact.id}>
          <div className="row memory-between">
            <div>
              <strong>기억 {index + 1}</strong>
              <small>
                {' '}
                · {factPeriod(fact)}
                {fact.manual && ' · 직접 작성'}
              </small>
            </div>
            <div className="row fact-actions">
              <button
                className="secondary"
                disabled={busy}
                aria-pressed={fact.pinned}
                onClick={() => change(fact, { pinned: !fact.pinned })}
              >
                <Pin size={15} fill={fact.pinned ? 'currentColor' : 'none'} />
                {fact.pinned ? '고정됨' : '고정'}
              </button>
              <button
                className="secondary"
                disabled={busy || incompleteFact(fact)}
                onClick={() => change(fact, { validUntil: turn })}
              >
                사용 종료
              </button>
              <button
                className="icon"
                aria-label={`기억 ${index + 1} 삭제`}
                disabled={busy}
                onClick={() => remove(fact.id)}
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
          <textarea
            rows={2}
            maxLength={3000}
            disabled={busy}
            aria-label={`기억 ${index + 1} 내용`}
            value={fact.content}
            placeholder="예전부터 진한 커피보다 홍차를 좋아한다."
            onChange={(e) => change(fact, { content: e.target.value, manual: true })}
          />
          <label className="field">
            키워드
            <input
              value={fact.keywords.join(',')}
              disabled={busy}
              placeholder="커피, 홍차, 카페"
              onChange={(e) => change(fact, { keywords: e.target.value.split(','), manual: true })}
            />
          </label>
          <details className="fact-keys">
            <summary>
              {incompleteKey(fact)
                ? '대상과 속성을 모두 입력하세요'
                : factLabel(fact) || '대상과 속성 지정 (선택)'}
            </summary>
            <div className="fields">
              <label className="field">
                대상
                <input
                  value={fact.subject ?? ''}
                  placeholder="황동 열쇠"
                  maxLength={80}
                  disabled={busy}
                  onChange={(e) => change(fact, { subject: e.target.value, manual: true })}
                />
              </label>
              <label className="field">
                속성
                <input
                  value={fact.attribute ?? ''}
                  placeholder="보관 장소"
                  maxLength={80}
                  disabled={busy}
                  onChange={(e) => change(fact, { attribute: e.target.value, manual: true })}
                />
              </label>
            </div>
            <small>
              현재 값이 하나인 정보에 사용하세요. 대상과 속성이 같으면 하나의 기억만 사용합니다. 직접 쓴
              기억과 고정한 기억은 변경 전에 확인합니다.
            </small>
          </details>
        </article>
      ))}
      {!!ended.length && (
        <details className="memory-version">
          <summary>사용을 끝낸 기억 {ended.length}개</summary>
          <div className="stack">
            <small>현재 기억에서 제외됩니다. 다시 사용하면 이번 턴부터 새 기억으로 추가됩니다.</small>
            {ended.map((fact) => (
              <article className="panel stack" key={fact.id}>
                <div className="row memory-between">
                  <strong>{factLabel(fact) || '이전 기억'}</strong>
                  <small>{factPeriod(fact)}</small>
                </div>
                <p>{fact.content}</p>
                <div className="row fact-actions">
                  <button
                    className="secondary"
                    disabled={busy || (incomplete.length > 0 && replacedFacts(incomplete, fact).length > 0)}
                    onClick={() => activate(fact)}
                  >
                    <History size={15} /> 다시 사용
                  </button>
                  <button
                    className="icon"
                    aria-label="종료한 기억 삭제"
                    disabled={busy}
                    onClick={() => remove(fact.id)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        </details>
      )}
    </>
  )
}
