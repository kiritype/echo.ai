import { t } from '../../i18n/index.ts'
import type { ActorCard } from '../../../shared/characters/actors.ts'
import { activationKeywords } from '../../../shared/types.ts'
import { ActivationKeys } from '../../shared/ui/ActivationKeys.tsx'
import { SpeakerAliases } from '../../shared/ui/SpeakerFields.tsx'
import type { Edit } from './actorDraft.ts'

const traits = [
  ['appearance', 'character.profile.appearance', 'character.profile.appearanceHint'],
  ['personality', 'character.profile.personality', 'character.profile.personalityHint'],
  ['speech', 'character.profile.speech', 'character.profile.speechHint'],
  ['examples', 'library.dialogueExamples', 'character.profile.dialogueExample'],
] as const

export function ProfileOptions({ card, edit }: { card: ActorCard; edit: Edit }) {
  return (
    <>
      <details className="av-section">
        <summary>
          {t('character.profile.extra') + ' '}
          <small>
            {traits.filter(([key]) => card[key].trim()).length || t('character.profile.optional')}
          </small>
        </summary>
        <div className="stack">
          <small>{t('character.profile.appendHint')}</small>
          <div className="fields">
            {traits.map(([key, label, placeholder]) => (
              <label className="field" key={key}>
                {t(label)}
                <textarea
                  rows={2}
                  value={card[key]}
                  maxLength={4000}
                  placeholder={t(placeholder)}
                  onChange={(e) => edit({ [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
        </div>
      </details>
      <SpeakerAliases value={card.speakerAliases} change={(speakerAliases) => edit({ speakerAliases })} />
      <details className="av-section" open>
        <summary>
          {t('library.activationConditions') + ' '}
          <small>
            {card.always
              ? t('library.alwaysInclude')
              : t('character.activation.keywordSummary', activationKeywords(card).length, card.scanTurns)}
          </small>
        </summary>
        <div className="stack">
          <label className="field">
            {t('library.activationConditions')}
            <select
              value={card.always ? 'always' : 'keyword'}
              onChange={(e) => edit({ always: e.target.value === 'always' })}
            >
              <option value="keyword">{t('library.activateByKeyword')}</option>
              <option value="always">{t('library.alwaysInclude')}</option>
            </select>
          </label>
          <ActivationKeys
            name={card.name}
            includeName={card.includeName}
            keywords={card.keywords}
            always={card.always}
            change={edit}
          />
          {!card.always && (
            <div className="row av-trigger">
              <label>
                {t('character.activation.range')}
                <select value={card.scanTurns} onChange={(e) => edit({ scanTurns: Number(e.target.value) })}>
                  {Array.from({ length: 20 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {t('editor.lore.recentTurns', i + 1)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={card.includeOpening}
                  onChange={(e) => edit({ includeOpening: e.target.checked })}
                />
                {t('character.activation.includeOpening')}
              </label>
            </div>
          )}
        </div>
      </details>
    </>
  )
}
