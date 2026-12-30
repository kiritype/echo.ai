import type { SessionVariable, VariableValue } from '../../../../shared/chat/sessionVariables.ts'
import { t } from '../../../i18n/index.ts'

export function VariableValueField({
  variable,
  title,
  value,
  change,
}: {
  variable: SessionVariable
  title: string
  value: VariableValue
  change: (value: VariableValue) => void
}) {
  const { kind, choices = [] } = variable
  return (
    <label>
      {title}
      {kind === 'integer' ? (
        <input
          type="number"
          step="1"
          min={variable.min}
          max={variable.max}
          value={Number.isNaN(value) ? '' : String(value)}
          onChange={(e) => change(e.target.valueAsNumber)}
        />
      ) : kind === 'text' ? (
        <input maxLength={128} value={String(value)} onChange={(e) => change(e.target.value)} />
      ) : kind === 'boolean' ? (
        <select value={String(value)} onChange={(e) => change(e.target.value === 'true')}>
          <option value="false">{t('variables.false')}</option>
          <option value="true">{t('variables.true')}</option>
        </select>
      ) : (
        <select value={String(value)} onChange={(e) => change(e.target.value)}>
          {!choices.includes(String(value)) && (
            <option value={String(value)} disabled>
              {t('variables.missing')}
            </option>
          )}
          {choices.map((option, index) => (
            <option key={index} value={option}>
              {option}
            </option>
          ))}
        </select>
      )}
    </label>
  )
}

export function VariableFields({
  variable,
  characters,
  linked,
  update,
  remove,
}: {
  variable: SessionVariable
  characters: Map<string, string>
  linked: boolean
  update: (patch: Partial<SessionVariable>) => void
  remove: () => void
}) {
  const v = variable
  const delivery = v.delivery ?? 'always'
  function changeKind(kind: SessionVariable['kind']) {
    const value = kind === 'integer' ? 0 : kind === 'boolean' ? false : ''
    update({
      kind,
      value,
      initial: value,
      choices: kind === 'choice' ? [''] : undefined,
      min: undefined,
      max: undefined,
      maxDelta: undefined,
    })
  }
  return (
    <>
      <div className="sv-grid">
        <label>
          {t('variables.label')}
          <input value={v.label} maxLength={60} onChange={(e) => update({ label: e.target.value })} />
        </label>
        <label>
          {t('variables.key')}
          <input
            value={v.key}
            maxLength={64}
            spellCheck={false}
            onChange={(e) => update({ key: e.target.value })}
          />
        </label>
        <label>
          {t('variables.kind')}
          <select
            disabled={linked}
            value={v.kind}
            onChange={(e) => changeKind(e.target.value as SessionVariable['kind'])}
          >
            {(['integer', 'text', 'boolean', 'choice'] as const).map((kind) => (
              <option key={kind} value={kind}>
                {t(`variables.${kind}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('variables.unit')}
          <input
            value={v.unit ?? ''}
            maxLength={16}
            onChange={(e) => update({ unit: e.target.value || undefined })}
          />
        </label>
      </div>
      <label>
        {t('variables.delivery')}
        <select
          aria-label={t('variables.delivery')}
          value={delivery}
          onChange={(e) => update({ delivery: e.target.value as SessionVariable['delivery'] })}
        >
          {(['always', 'referenced', 'local'] as const).map((mode) => (
            <option key={mode} value={mode}>
              {t(`variables.${mode}`)}
            </option>
          ))}
        </select>
        <small>{t(`variables.${delivery}Hint`)}</small>
        {delivery !== 'local' && v.key && <code>{'{{variables::' + v.key + '}}'}</code>}
      </label>
      {linked && <small>{t('variables.linked')}</small>}
      <label>
        {t('variables.character')}
        <select
          value={v.characterId ?? ''}
          onChange={(e) => update({ characterId: e.target.value || undefined })}
        >
          <option value="">{t('variables.none')}</option>
          {v.characterId && !characters.has(v.characterId) && (
            <option disabled value={v.characterId}>
              {t('variables.missing')}
            </option>
          )}
          {Array.from(characters, ([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {v.kind === 'choice' && (
        <label>
          {t('variables.choices')}
          <textarea
            rows={3}
            value={v.choices?.join('\n') ?? ''}
            onChange={(e) => {
              const choices = e.target.value.split('\n')
              const keep = (x: VariableValue) => (choices.includes(String(x)) ? x : choices[0])
              update({ choices, initial: keep(v.initial), value: keep(v.value) })
            }}
          />
        </label>
      )}
      <div className="sv-grid">
        <VariableValueField
          variable={v}
          title={t('variables.initial')}
          value={v.initial}
          change={(initial) => update({ initial })}
        />
        <VariableValueField
          variable={v}
          title={t('variables.current')}
          value={v.value}
          change={(value) => update({ value })}
        />
        {v.kind === 'integer' &&
          (['min', 'max', 'maxDelta'] as const).map((field) => (
            <label key={field}>
              {t(`variables.${field}`)}
              <input
                type="number"
                step="1"
                min={field === 'maxDelta' ? 1 : undefined}
                value={v[field] ?? ''}
                onChange={(e) =>
                  update({ [field]: e.target.value === '' ? undefined : e.target.valueAsNumber })
                }
              />
            </label>
          ))}
      </div>
      <div className="sv-actions">
        <button type="button" disabled={v.initial === v.value} onClick={() => update({ value: v.initial })}>
          {t('common.reset')}
        </button>
        <button type="button" className="danger" onClick={remove}>
          {t('common.delete')}
        </button>
      </div>
    </>
  )
}
