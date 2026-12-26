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
  if (choices.every(({ route, unavailable }) => !unavailable && (!route.model || runsLocally(route))))
    return null
  const available = choices.filter(({ target }) => target)

  return (
    <>
      <div className="sp-label">{t('session.tier.title')}</div>
      <div
        className="sp-card sp-tier"
        data-option="tier"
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
          return (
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
              {(settings.separate || role === 'memory') &&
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
