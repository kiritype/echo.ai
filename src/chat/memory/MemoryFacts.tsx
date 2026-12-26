import { t } from '../../i18n/index.ts'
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
        t('memory.confirmReplaceFact'),
        ...replaced.map((f) => (f.pinned ? t('memory.pinnedBullet') : '• ') + f.content),
      ]
      if (replaced.some((f) => f.pinned)) message.push(t('memory.keepPin'))
      if (!confirm(message.join('\n'))) return
    }
    edit(applyFact(facts, fact, turn))
  }
  return (
    <>
      {!!pending.length && (
        <section className="stack fact-suggestions">
          <div>
            <strong>{t('memory.pendingChangesCount', pending.length)}</strong>
            <p className="hint">{t('memory.pendingChangesHint')}</p>
          </div>
          {pending.map((fact) => {
            const replaced = replacedFacts(facts, fact)
            return (
              <article className="panel stack" key={fact.id}>
                <div className="row memory-between">
                  <strong>{factLabel(fact) || t('memory.factChange')}</strong>
                  <small>{factPeriod(fact)}</small>
                </div>
                {replaced.map((current) => (
                  <div key={current.id}>
                    <small>
                      {t('memory.currentFact')}
                      {current.pinned && t('memory.pinnedSuffix')}
                      {current.manual && t('memory.manualSuffix')}
                    </small>
                    <p>{current.content}</p>
                  </div>
                ))}
                {!replaced.length && <small>{t('memory.addAsNewHint')}</small>}
                <div>
                  <small className="fact-highlight">{t('memory.suggestion')}</small>
                  <p>{fact.content}</p>
                  {!!fact.keywords.length && <small>{fact.keywords.join(' · ')}</small>}
                </div>
                <div className="row fact-actions">
                  <button className="secondary" disabled={busy} onClick={() => remove(fact.id)}>
                    {t('memory.rejectSuggestion')}
                  </button>
                  <button
                    className="secondary fact-highlight"
                    disabled={busy || replaced.some(incompleteFact)}
                    onClick={() => activate(fact)}
                  >
                    {replaced.length ? t('common.applyChanges') : t('memory.addSuggestion')}
                  </button>
                </div>
              </article>
            )
          })}
        </section>
      )}
      <strong>{t('memory.activeCount', active.length)}</strong>
      {active.map((fact, index) => (
        <article className="panel stack" key={fact.id}>
          <div className="row memory-between">
            <div>
              <strong>{t('memory.factNumber', index + 1)}</strong>
              <small>
                {' '}
                · {factPeriod(fact)}
                {fact.manual && t('memory.manualSuffix')}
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
                {fact.pinned ? t('memory.pinned') : t('common.pin')}
              </button>
              <button
                className="secondary"
                disabled={busy || incompleteFact(fact)}
                onClick={() => change(fact, { validUntil: turn })}
              >
                {t('memory.retireFact')}
              </button>
              <button
                className="icon"
                aria-label={t('memory.deleteFactNumber', index + 1)}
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
            aria-label={t('memory.factContent', index + 1)}
            value={fact.content}
            placeholder={t('memory.factExample')}
            onChange={(e) => change(fact, { content: e.target.value, manual: true })}
          />
          <label className="field">
            {t('common.keywords')}
            <input
              value={fact.keywords.join(',')}
              disabled={busy}
              placeholder={t('memory.keywordExample')}
              onChange={(e) => change(fact, { keywords: e.target.value.split(','), manual: true })}
            />
          </label>
          <details className="fact-keys">
            <summary>
              {incompleteKey(fact) ? t('memory.incompleteKey') : factLabel(fact) || t('memory.optionalKey')}
            </summary>
            <div className="fields">
              <label className="field">
                {t('memory.subject')}
                <input
                  value={fact.subject ?? ''}
                  placeholder={t('memory.subjectExample')}
                  maxLength={80}
                  disabled={busy}
                  onChange={(e) => change(fact, { subject: e.target.value, manual: true })}
                />
              </label>
              <label className="field">
                {t('memory.attribute')}
                <input
                  value={fact.attribute ?? ''}
                  placeholder={t('memory.attributeExample')}
                  maxLength={80}
                  disabled={busy}
                  onChange={(e) => change(fact, { attribute: e.target.value, manual: true })}
                />
              </label>
            </div>
            <small>{t('memory.uniqueFactHint')}</small>
          </details>
        </article>
      ))}
      {!!ended.length && (
        <details className="memory-version">
          <summary>{t('memory.retiredCount', ended.length)}</summary>
          <div className="stack">
            <small>{t('memory.retiredHint')}</small>
            {ended.map((fact) => (
              <article className="panel stack" key={fact.id}>
                <div className="row memory-between">
                  <strong>{factLabel(fact) || t('memory.priorFact')}</strong>
                  <small>{factPeriod(fact)}</small>
                </div>
                <p>{fact.content}</p>
                <div className="row fact-actions">
                  <button
                    className="secondary"
                    disabled={busy || (incomplete.length > 0 && replacedFacts(incomplete, fact).length > 0)}
                    onClick={() => activate(fact)}
                  >
                    <History size={15} />
                    {t('memory.reactivateFact')}
                  </button>
                  <button
                    className="icon"
                    aria-label={t('memory.deleteRetiredFact')}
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
