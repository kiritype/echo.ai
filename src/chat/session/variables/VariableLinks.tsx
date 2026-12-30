import { useState } from 'react'
import type { SessionVariable, VariableLink } from '../../../../shared/chat/sessionVariables.ts'
import type { Bot } from '../../../../shared/types.ts'
import { t } from '../../../i18n/index.ts'
import { Disclosure } from '../SessionControls.tsx'
import { VariableValueField } from './VariableFields.tsx'

type Condition = VariableLink['conditions'][number]
function condition(v: SessionVariable): Condition {
  return { variableId: v.id, op: v.kind === 'integer' ? 'gte' : 'eq', value: v.value }
}

export function VariableLinks({
  variables,
  lore,
  links,
  change,
}: {
  variables: SessionVariable[]
  lore: Bot['lore']
  links: VariableLink[]
  change: (links: VariableLink[]) => void
}) {
  const [added, setAdded] = useState(-1)
  if (!variables.length) return null
  const used = new Set(links.map((l) => l.loreId))
  const available = lore.find((l) => !used.has(l.id))
  const broken = links.some(
    (l) => !lore.some((entry) => entry.id === l.loreId && (!entry.inverse || l.mode === 'restrict')),
  )
  return (
    <Disclosure title={t('variables.links')} value={broken ? t('variables.missing') : String(links.length)}>
      <small>{t('variables.linksHint')}</small>
      {!lore.length && <small>{t('variables.noLore')}</small>}
      {links.map((link, i) => {
        const { conditions, loreId, mode } = link
        const target = lore.find((entry) => entry.id === loreId)
        const update = (patch: Partial<VariableLink>) =>
          change(links.map((item, j) => (i === j ? { ...item, ...patch } : item)))
        return (
          <Disclosure
            key={i}
            title={target ? target.title || target.id : t('variables.missing')}
            expanded={added === i}
          >
            <label>
              {t('variables.lore')}
              <select
                value={loreId}
                onChange={(e) => {
                  const id = e.target.value
                  update({ loreId: id, mode: lore.find((l) => l.id === id)?.inverse ? 'restrict' : mode })
                }}
              >
                {!target && (
                  <option value={loreId} disabled>
                    {t('variables.missing')} · {loreId}
                  </option>
                )}
                {lore.map((item, n) => (
                  <option key={item.id} value={item.id} disabled={used.has(item.id) && item.id !== loreId}>
                    {n + 1}. {item.title || item.id}
                    {!item.enabled && ' · ' + t('common.off')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('variables.linkMode')}
              <select value={mode} onChange={(e) => update({ mode: e.target.value as VariableLink['mode'] })}>
                {target?.inverse ? (
                  mode === 'add' && (
                    <option value="add" disabled>
                      {t('variables.missing')}
                    </option>
                  )
                ) : (
                  <option value="add">{t('variables.add')}</option>
                )}
                <option value="restrict">{t('variables.restrict')}</option>
              </select>
              {target?.inverse && <small>{t('variables.inverse')}</small>}
            </label>
            {conditions.map((c, j) => {
              const variable = variables.find((v) => v.id === c.variableId)
              const edit = (patch: Partial<Condition>) =>
                update({ conditions: conditions.map((item, n) => (n === j ? { ...c, ...patch } : item)) })
              const ops: Condition['op'][] =
                variable?.kind === 'integer' ? ['eq', 'ne', 'gte', 'lt'] : ['eq', 'ne']
              return (
                <div key={j} className="sp-stack sv-group">
                  <label>
                    {t('variables.target')}
                    <select
                      value={c.variableId}
                      onChange={(e) => edit(condition(variables.find((v) => v.id === e.target.value)!))}
                    >
                      {!variable && (
                        <option value={c.variableId} disabled>
                          {t('variables.missing')}
                        </option>
                      )}
                      {variables.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label} · {v.key}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="sv-grid">
                    <label>
                      {t('variables.operator')}
                      <select value={c.op} onChange={(e) => edit({ op: e.target.value as Condition['op'] })}>
                        {ops.map((op) => (
                          <option key={op} value={op}>
                            {t(`variables.${op}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {variable && (
                      <VariableValueField
                        variable={variable}
                        title={t('variables.threshold')}
                        value={c.value}
                        change={(value) => edit({ value })}
                      />
                    )}
                  </div>
                  {conditions.length > 1 && (
                    <div className="sv-actions">
                      <button
                        type="button"
                        onClick={() => update({ conditions: conditions.filter((_, n) => n !== j) })}
                      >
                        {t('variables.removeCondition')}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            <div className="sv-actions">
              <button
                type="button"
                disabled={conditions.length >= 16}
                onClick={() => update({ conditions: [...conditions, condition(variables[0])] })}
              >
                {t('variables.addCondition')}
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => change(links.filter((item) => item.loreId !== loreId))}
              >
                {t('variables.removeLink')}
              </button>
            </div>
          </Disclosure>
        )
      })}
      {available && links.length < 64 && (
        <button
          type="button"
          onClick={() => {
            setAdded(links.length)
            change([
              ...links,
              {
                loreId: available.id,
                mode: available.inverse ? 'restrict' : 'add',
                conditions: [condition(variables[0])],
              },
            ])
          }}
        >
          {t('variables.addLink')}
        </button>
      )}
    </Disclosure>
  )
}
