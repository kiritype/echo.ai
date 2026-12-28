import { t } from '../../i18n/index.ts'
import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import { activeModel, runsLocally } from '../../../shared/models/modelRoutes.ts'
import {
  flexProvider,
  flexQuote,
  flexTarget,
  flexUnavailable,
  roomTier,
} from '../../../shared/models/serviceTier.ts'
import { FlexRate } from '../../shared/ui/FlexRate.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'
import { ModelUnavailable } from './ModelUnavailable.tsx'
import { ScopeBadge } from './ScopeBadge.tsx'

export function RoomTier({ prefs, settings, edit }: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const choices = (['chat', 'memory'] as const).map((role) => {
    const route = activeModel(settings, role)
    const info = modelInfo(settings, route)
    const preference = prefs.flex?.[role]
    return {
      role,
      label: role === 'chat' ? t('common.chat') : t('common.memoryAndRelationships'),
      route,
      target: flexTarget(route, info.flex),
      quote: flexQuote(route, info),
      checkedAt: info.flex?.checkedAt,
      selected: roomTier(route, preference, info.flex) === 'flex',
      unavailable: flexUnavailable(route, preference, info.flex),
    }
  })
  const available = choices.filter(({ target }) => target)
  if (choices.every(({ route, unavailable }) => !unavailable && (!route.model || runsLocally(route)))) {
    return (
      <ModelUnavailable label="Flex" target="tier">
        <small>{t('quickSettings.noFlex')}</small>
      </ModelUnavailable>
    )
  }

  return (
    <>
      <div className="sp-label">
        {t('session.tier.title')} <ScopeBadge />
      </div>
      <div
        className="sp-card sp-tier"
        data-option="tier"
        data-scope-target="tier"
        tabIndex={-1}
        role="group"
        aria-label={t('session.tier.settings')}
      >
        {choices.map(({ role, label, route, target, selected, quote, checkedAt, unavailable }) => {
          function select(useFlex: boolean) {
            if ((!unavailable && selected === useFlex) || (useFlex && !target)) return
            const flex = { ...prefs.flex }
            if (useFlex && target) flex[role] = target
            else delete flex[role]
            edit({ flex })
          }
          const fields = (
            <div className="sp-tier-row" key={role}>
              <div>
                <strong>{label}</strong>
                <small>{route.model || t('common.modelNotSet')}</small>
              </div>
              <div className="sp-options" role="group" aria-label={t('session.tier.roleLabel', label)}>
                <button type="button" aria-pressed={!selected && !unavailable} onClick={() => select(false)}>
                  {t('common.standard')}
                </button>
                <button type="button" disabled={!target} aria-pressed={selected} onClick={() => select(true)}>
                  Flex
                </button>
              </div>
              {(settings.separate || role === 'memory' || !target) &&
                (!quote && !checkedAt && flexProvider(route) ? (
                  <small>{t('session.tier.unknownFlexSupport')}</small>
                ) : (
                  <FlexRate quote={quote} checkedAt={checkedAt} />
                ))}
              {unavailable && (
                <small className="error" role="alert">
                  {t('session.tier.unsupportedFlex', label)}
                </small>
              )}
            </div>
          )
          // If the saved Flex selection lost support, keep the reset action visible.
          return target || unavailable ? (
            fields
          ) : (
            <ModelUnavailable key={role} label={label + ' · Flex'}>
              {fields}
            </ModelUnavailable>
          )
        })}
        {available.length > 0 && (
          <small>
            {available.every(({ route }) => route.provider === 'google')
              ? t('session.tier.flexTargetTime')
              : t('session.tier.flexDelay')}
            {t('session.tier.noAutomaticRetry')}
          </small>
        )}
        {choices.some(({ role, selected }) => role === 'memory' && selected) && (
          <small role="status">{t('session.tier.memoryWait')}</small>
        )}
      </div>
    </>
  )
}
