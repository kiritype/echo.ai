import { t } from '../../i18n/index.ts'
import { cacheOptimizationActive, cacheOptimizationOption } from '../../../shared/models/cacheOptimization.ts'
import { cacheOption, googlePaidWritesFrom, roomCacheMode } from '../../../shared/models/promptCache.ts'
import { searchChatEnabled } from '../../../shared/models/searchChat.ts'
import { sameValue } from '../../../shared/sameValue.ts'
import type { RoomSettingsEditor } from './sessionTypes.ts'
import { ModelUnavailable } from './ModelUnavailable.tsx'
import { ScopeBadge } from './ScopeBadge.tsx'
import { Toggle } from './SessionControls.tsx'

export function InputCache({
  prefs,
  settings,
  edit,
}: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const { chat } = settings
  const optimization = cacheOptimizationOption(settings)
  if (optimization) {
    const search = searchChatEnabled(settings, prefs)
    const saved = sameValue(prefs.cacheOptimization, optimization)
    const inactive = !!prefs.cacheOptimization && !saved
    return (
      <div className="sp-stack sp-cache" data-scope-target="cache">
        <Toggle
          label={t('session.cache.optimization')}
          source={inactive ? 'inactive' : 'room'}
          checked={cacheOptimizationActive(settings, prefs)}
          disabled={search}
          change={(enabled) => edit({ cacheOptimization: enabled ? optimization : undefined })}
        />
        {search ? (
          <small role="status">
            {t(saved ? 'session.cache.resumeAfterSearch' : 'session.cache.searchConflict')}
          </small>
        ) : (
          <small>
            {t('session.cache.optimizationHint')}
            {inactive && t('session.cache.replacePreviousModel')}
          </small>
        )}
      </div>
    )
  }
  const option = cacheOption(chat)
  if (!option) {
    const automatic = chat.model && ['google', 'vertex', 'openai', 'openrouter'].includes(chat.provider)
    return (
      <ModelUnavailable label={t('session.cache.title')} target="cache">
        <small>{automatic ? t('session.cache.providerReuseHint') : t('quickSettings.noCache')}</small>
      </ModelUnavailable>
    )
  }
  const active = !!roomCacheMode(chat, prefs.promptCache)
  const google = option.mode === 'no-write'
  return (
    <div className="sp-stack sp-cache" data-scope-target="cache">
      <strong>
        {t('session.cache.title')} <ScopeBadge source={prefs.promptCache && !active ? 'inactive' : 'room'} />
      </strong>
      <div className="sp-options" role="group" aria-label={t('session.cache.title')}>
        <button
          type="button"
          aria-pressed={!active}
          onClick={() => active && edit({ promptCache: undefined })}
        >
          {google ? t('session.cache.automatic') : t('common.disabled')}
        </button>
        <button type="button" aria-pressed={active} onClick={() => !active && edit({ promptCache: option })}>
          {google ? t('session.cache.disableNewWrites') : t('session.cache.fixedPrefix')}
        </button>
      </div>
      <small>{google ? t('session.cache.geminiReadHint') : t('session.cache.prefixStorageHint')}</small>
      <small>
        {google &&
          (Date.now() < googlePaidWritesFrom
            ? t('session.cache.scheduledSurcharge')
            : t('session.cache.writeSurcharge'))}
        {t('session.cache.currentModelScope')}
        {prefs.promptCache && !active && t('session.cache.replacePreviousModel')}
      </small>
    </div>
  )
}
