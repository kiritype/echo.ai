import { t } from '../../i18n/index.ts'
import { cacheOption, googlePaidWritesFrom, roomCacheMode } from '../../../shared/models/promptCache.ts'
import type { RoomSettingsEditor } from './sessionTypes.ts'

export function InputCache({
  prefs,
  settings,
  edit,
}: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const { chat } = settings
  const option = cacheOption(chat)
  if (!option) {
    if (!chat.model || !['google', 'vertex', 'openai', 'openrouter'].includes(chat.provider)) return null
    return (
      <div className="sp-stack sp-cache">
        <strong>{t('session.cache.title')}</strong>
        <small>{t('session.cache.providerReuseHint')}</small>
      </div>
    )
  }
  const active = !!roomCacheMode(chat, prefs.promptCache)
  const google = option.mode === 'no-write'
  return (
    <div className="sp-stack sp-cache">
      <strong>{t('session.cache.title')}</strong>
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
