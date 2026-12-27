import { t } from '../../i18n/index.ts'
import type { Bot, Character } from '../../../shared/types.ts'
import { ActivationKeys } from '../../shared/ui/ActivationKeys.tsx'

type Props = {
  person: Character
  linkedLore: Bot['lore']
  update: (patch: Partial<Character>) => void
}

export function CharacterActivation({ person, linkedLore, update }: Props) {
  const invalidKeyword = person.keywords?.some((k) => k.trim().length > 100)
  const keywordField = (
    <ActivationKeys
      key={person.id}
      name={person.name}
      keywords={person.keywords}
      includeName={person.includeName}
      always={person.always !== false}
      change={update}
    />
  )

  return (
    <div className="cast-activation field">
      <div className="row editor-between">
        <b>{t('character.activation.promptConditions')}</b>
        <label className="row">
          <input
            type="checkbox"
            checked={person.enabled !== false}
            onChange={(e) => update({ enabled: e.target.checked })}
          />
          {t('common.enabled')}
        </label>
      </div>
      {invalidKeyword &&
        (person.enabled === false || person.always !== false || !!linkedLore.length) &&
        keywordField}
      {linkedLore.length ? (
        <p className="hint">
          {person.enabled === false
            ? t('character.activation.disablingLinkedLore')
            : t('character.activation.inheritLore')}{' '}
          {linkedLore
            .map(
              (item) =>
                (item.title || t('common.unnamed')) +
                (item.enabled ? '' : ' ' + t('character.activation.disabled')),
            )
            .join(' · ')}
        </p>
      ) : person.enabled === false ? (
        <p className="hint">{t('character.activation.disabledHint')}</p>
      ) : (
        <>
          <div className="cast-modes">
            <button
              type="button"
              aria-pressed={person.always !== false}
              onClick={() => update({ always: true })}
            >
              {t('library.alwaysInclude')}
            </button>
            <button
              type="button"
              aria-pressed={person.always === false}
              onClick={() => update({ always: false })}
            >
              {t('library.activateByKeyword')}
            </button>
          </div>
          {person.always === false ? (
            <div className="stack cast-rules">
              {keywordField}
              <label className="field">
                {t('character.activation.scanTurns', person.scanTurns ?? 3)}
                <input
                  type="range"
                  min={1}
                  max={20}
                  value={person.scanTurns ?? 3}
                  onChange={(e) => update({ scanTurns: +e.target.value })}
                />
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  checked={person.includeOpening !== false}
                  onChange={(e) => update({ includeOpening: e.target.checked })}
                />
                {t('character.activation.scanOpening')}
              </label>
              <small>{t('character.activation.scanHint')}</small>
            </div>
          ) : (
            <small>{t('character.activation.alwaysHint')}</small>
          )}
        </>
      )}
    </div>
  )
}
