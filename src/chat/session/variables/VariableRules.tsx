import { useState } from 'react'
import {
  fitsVariable,
  type SessionVariable,
  type VariableRule,
} from '../../../../shared/chat/sessionVariables.ts'
import { t } from '../../../i18n/index.ts'
import { Disclosure, Toggle } from '../SessionControls.tsx'

export function VariableRules({
  variables,
  rules,
  change,
}: {
  variables: SessionVariable[]
  rules: VariableRule[]
  change: (rules: VariableRule[]) => void
}) {
  const [added, setAdded] = useState('')
  const integers = variables.filter((v) => v.kind === 'integer')
  if (!integers.length) return null
  const byId = new Map(integers.map((v) => [v.id, v]))
  const duplicate = rules.some(
    (r, i) => r.event.trim() && rules.some((other, j) => j < i && other.event.trim() === r.event.trim()),
  )
  return (
    <Disclosure title={t('variables.rules')} value={String(rules.length)}>
      <small>{t('variables.rulesHint')}</small>
      {duplicate && <small role="status">{t('variables.duplicate')}</small>}
      {rules.map((rule, i) => {
        const { effects } = rule
        const targets = effects.map((e) => byId.get(e.variableId)?.delivery)
        const blocked = targets.includes('local')
        const unused = integers.filter((v) => !effects.some((e) => e.variableId === v.id))
        const update = (patch: Partial<VariableRule>) =>
          change(rules.map((r) => (r.id === rule.id ? { ...r, ...patch } : r)))
        const preview = effects.map(({ variableId, delta }) => {
          const v = byId.get(variableId)
          if (!v || typeof v.value !== 'number' || !fitsVariable(v, v.value + delta)) return
          return v.label + ' ' + v.value + ' → ' + (v.value + delta) + (v.unit ?? '')
        })
        return (
          <Disclosure
            key={rule.id}
            title={rule.event || t('variables.event') + ' ' + (i + 1)}
            value={
              blocked ? t('variables.local') : rule.enabled ? t('context.search.enabled') : t('common.off')
            }
            expanded={rule.id === added}
          >
            <Toggle
              label={t('variables.enabled')}
              checked={!blocked && rule.enabled}
              disabled={blocked}
              hint={
                blocked
                  ? t('variables.blockedRule')
                  : targets.includes('referenced')
                    ? t('variables.referencedRule')
                    : undefined
              }
              change={(enabled) => update({ enabled })}
            />
            <label>
              {t('variables.event')}
              <input maxLength={200} value={rule.event} onChange={(e) => update({ event: e.target.value })} />
            </label>
            {effects.map((effect, index) => {
              const { variableId, delta } = effect
              const target = byId.get(variableId)
              const sign = delta < 0 || Object.is(delta, -0) ? -1 : 1
              const edit = (patch: Partial<typeof effect>) =>
                update({ effects: effects.map((item, j) => (index === j ? { ...item, ...patch } : item)) })
              return (
                <div key={index} className="sp-stack sv-group">
                  <label>
                    {t('variables.target')}
                    <select value={variableId} onChange={(e) => edit({ variableId: e.target.value })}>
                      {integers.map((v) => (
                        <option key={v.id} value={v.id} disabled={v.id !== variableId && !unused.includes(v)}>
                          {v.label} · {v.key}
                          {v.delivery === 'local' && ' · ' + t('variables.local')}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="sv-grid">
                    <label>
                      {t('variables.change')}
                      <select
                        value={sign}
                        onChange={(e) => edit({ delta: Number(e.target.value) * Math.abs(delta) })}
                      >
                        <option value={1}>{t('variables.increase')}</option>
                        <option value={-1}>{t('variables.decrease')}</option>
                      </select>
                    </label>
                    <label>
                      {t('variables.amount')}
                      <input
                        type="number"
                        min={1}
                        step={1}
                        max={target?.maxDelta}
                        value={Math.abs(delta) || ''}
                        onChange={(e) => edit({ delta: sign * Math.abs(Number(e.target.value)) })}
                      />
                    </label>
                  </div>
                  {delta < 0 && target?.min !== undefined && (
                    <small>{t('variables.need', target.label, target.min - delta, target.unit ?? '')}</small>
                  )}
                  {effects.length > 1 && (
                    <div className="sv-actions">
                      <button
                        type="button"
                        onClick={() => update({ effects: effects.filter((_, j) => index !== j) })}
                      >
                        {t('variables.removeEffect')}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            {!blocked &&
              (preview.every(Boolean) ? (
                <small>
                  {t('variables.example')} · {preview.join(' / ')}
                </small>
              ) : (
                <small role="status">{t('variables.unavailable')}</small>
              ))}
            <div className="sv-actions">
              {unused.length > 0 && effects.length < 16 && (
                <button
                  type="button"
                  onClick={() => update({ effects: [...effects, { variableId: unused[0].id, delta: 1 }] })}
                >
                  {t('variables.addEffect')}
                </button>
              )}
              <button
                type="button"
                className="danger"
                onClick={() => change(rules.filter((r) => r.id !== rule.id))}
              >
                {t('variables.removeRule')}
              </button>
            </div>
          </Disclosure>
        )
      })}
      <button
        type="button"
        disabled={rules.length >= 64}
        onClick={() => {
          const id = crypto.randomUUID()
          change([
            ...rules,
            { id, event: '', enabled: false, effects: [{ variableId: integers[0].id, delta: 1 }] },
          ])
          setAdded(id)
        }}
      >
        {t('variables.addRule')}
      </button>
    </Disclosure>
  )
}
