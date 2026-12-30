import { t } from '../../i18n/index.ts'
import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import { activeModel } from '../../../shared/models/modelRoutes.ts'
import { flexQuote } from '../../../shared/models/serviceTier.ts'
import { roomFlex } from '../../../shared/models/flexAccess.ts'
import { FlexRate } from '../../shared/ui/FlexRate.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'
import { ScopeBadge } from './ScopeBadge.tsx'

export function RoomTier({ prefs, settings, edit }: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const choices = (['chat', 'memory'] as const).map((role) => {
    const route = activeModel(settings, role)
    const info = modelInfo(settings, route)
    const access = roomFlex(settings, route, prefs.flex?.[role], info.flex)
    return {
      role,
      label: role === 'chat' ? t('common.chat') : t('common.memoryAndRelationships'),
      route,
      ...access,
      quote: access.target && flexQuote(route, { ...info, flex: access.info }),
    }
  })
  const available = choices.filter(({ target }) => target)
  if (!available.length && !choices.some(({ unavailable }) => unavailable)) return null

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
        {choices.map(({ role, label, route, target, selected, quote, unavailable }) => {
          if (!target && !unavailable) return null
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
                {target && (
                  <button type="button" aria-pressed={selected} onClick={() => select(true)}>
                    Flex
                  </button>
                )}
              </div>
              {quote && (settings.separate || role === 'memory') && <FlexRate quote={quote} />}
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
