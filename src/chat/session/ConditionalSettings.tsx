import { t } from '../../i18n/index.ts'
import type { Bot } from '../../../shared/types.ts'
import { promptVariables, type ConditionalLore } from '../../../shared/works/conditionalLore.ts'
import { Disclosure, Toggle } from './SessionControls.tsx'
import type { SessionEditor } from './sessionTypes.ts'

type Props = SessionEditor & { lore: Bot['lore']; prompt?: string }
type Variable = ConditionalLore['variables'][number]

// A named variable shared by several logical entries gets one room control.
export function ConditionalSettings({ lore, prompt = '', prefs, edit }: Props) {
  const variables = new Map<string, Variable>(promptVariables(prompt).map((v) => [v.name, v]))
  for (const entry of lore) {
    if (!entry.enabled || !entry.conditional) continue
    for (const variable of entry.conditional.variables) variables.set(variable.name, variable)
  }
  if (!variables.size) return null
  const values = prefs.loreVariables ?? {}
  const entries = [...variables.values()]
  const toggles = entries.filter((v) => v.kind === 'toggle' && !v.field)
  function update(name: string, value: string) {
    const next = { ...values }
    if (value) next[name] = value
    else delete next[name]
    edit({ loreVariables: Object.keys(next).length ? next : undefined })
  }
  function selectAll(value: string) {
    edit({ loreVariables: { ...values, ...Object.fromEntries(toggles.map((item) => [item.name, value])) } })
  }
  return (
    <Disclosure title={t('session.lore.conditions')} value={t('session.lore.variableCount', variables.size)}>
      <small>{t('session.lore.overrideHelp')}</small>
      {toggles.length > 1 && (
        <div className="row">
          <button type="button" className="secondary" onClick={() => selectAll('1')}>
            {t('common.selectAll')}
          </button>
          <button type="button" className="secondary" onClick={() => selectAll('0')}>
            {t('common.clearSelection')}
          </button>
        </div>
      )}
      {entries.map((v) => {
        const { kind, name, field } = v
        const label = v.label || name
        const override = values[name]
        const change = (value: string) => update(name, value)
        if (kind === 'toggle' && !field)
          return (
            <Toggle
              key={name}
              label={label}
              checked={(override ?? v.value) === '1'}
              change={(on) => change(on ? '1' : '0')}
            />
          )
        const choices = kind === 'toggle' ? ['1', '0'] : v.choices
        const automatic = field
          ? t('session.lore.statusField', field)
          : kind === 'schoolYear'
            ? t('session.lore.schoolYearStart', v.startMonth ?? 4)
            : t('session.lore.storyDefault')
        const fallback = automatic + (v.value ? ' · ' + v.value : '')
        const current = override ?? ''
        return (
          <label key={name} className="field">
            {label}
            {choices ? (
              <select value={current} onChange={(e) => change(e.currentTarget.value)}>
                <option value="">{fallback}</option>
                {choices.map((choice) => (
                  <option key={choice} value={choice}>
                    {kind === 'toggle'
                      ? choice === '1'
                        ? t('common.enabled')
                        : t('session.lore.disable')
                      : choice}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <input
                  type={kind === 'date' ? 'date' : 'text'}
                  inputMode={kind === 'schoolYear' ? 'numeric' : undefined}
                  maxLength={kind === 'schoolYear' ? 4 : 128}
                  value={kind === 'date' ? current.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : current}
                  onChange={(e) => change(e.currentTarget.value)}
                />
                <small>{t('session.lore.emptyFallback', fallback)}</small>
              </>
            )}
          </label>
        )
      })}
      <button
        type="button"
        className="secondary"
        disabled={!prefs.loreVariables}
        onClick={() => edit({ loreVariables: undefined })}
      >
        {t('session.lore.resetVariables')}
      </button>
    </Disclosure>
  )
}
