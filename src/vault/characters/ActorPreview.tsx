import { t, locale, localizeMessage } from '../../i18n/index.ts'
import { useMemo } from 'react'
import { actorProfile, actorWarnings, type ActorCard } from '../../../shared/characters/actors.ts'
import { renderNames, type NameRange } from '../../../shared/chat/names.ts'
import { activationKeywords } from '../../../shared/types.ts'
import type { AssetBinding } from '../../../shared/works/gallery.ts'
import { blank } from '../../shared/works.ts'
import { RichText } from '../../shared/ui/RichText.tsx'
import { expressionLabel } from './actorDraft.ts'

export function ActorPreview({
  card,
  assets,
  label,
}: {
  card: ActorCard
  assets: AssetBinding[]
  label?: string
}) {
  const name = card.name.trim() || t('vault.actorPreview.unnamed')
  const ranges: NameRange[] = []
  const profile = renderNames(actorProfile(card), { self: name }, ranges)
  const tokens = Math.ceil(new TextEncoder().encode(profile).length / 3)
  const warnings = actorWarnings(card)
  const bot = useMemo(() => ({ ...blank(), assets }), [assets])
  return (
    <>
      <div className="row">
        <strong>{card.name.trim() && label ? label : name}</strong>
        <small>
          {t('vault.actorPreview.tokens', tokens.toLocaleString(locale()))}
          {card.always ? t('library.alwaysInclude') : t('vault.actorPreview.scanTurns', card.scanTurns)}
        </small>
      </div>
      {!card.always && (
        <small>
          {t('vault.actorPreview.keywords') + ' '}
          {activationKeywords(card).join(', ') || t('common.none')}
        </small>
      )}
      <div className="av-paper av-preview">
        {profile ? (
          <RichText content={profile} nameRanges={ranges} bot={bot} dialogue={false} />
        ) : (
          <small>{t('vault.actorPreview.empty')}</small>
        )}
      </div>
      {warnings.map((warning) => (
        <p className="ai-caution av-warning" key={warning}>
          {localizeMessage(warning)}
        </p>
      ))}
      {!!card.expressions.length && (
        <>
          <strong>{t('vault.actorPreview.expressions')}</strong>
          {card.expressions.map((image) => (
            <div className="av-example" key={image.id}>
              <img className="vault-photo" src={image.url} alt="" loading="lazy" />
              <div>
                <b>{expressionLabel(image) || t('vault.actorPreview.missingName')}</b>
                <small>{image.description}</small>
              </div>
            </div>
          ))}
        </>
      )}
      <small>{t('vault.actorPreview.conflictHint')}</small>
    </>
  )
}
