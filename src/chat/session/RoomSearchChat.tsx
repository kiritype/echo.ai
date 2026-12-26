import { t } from '../../i18n/index.ts'
import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import { supportsSearchChat } from '../../../shared/models/searchChat.ts'
import { roomTier } from '../../../shared/models/serviceTier.ts'
import { Toggle } from './SessionControls.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

export function RoomSearchChat({
  prefs,
  settings,
  edit,
}: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const { chat } = settings
  const supported = supportsSearchChat(chat)
  const enabled = supported && !!prefs.searchChat
  const flex =
    enabled && prefs.flex?.chat && roomTier(chat, prefs.flex.chat, modelInfo(settings, chat).flex) === 'flex'
  const hint = supported
    ? t('session.search.howItWorks')
    : prefs.searchChat
      ? t('session.search.dormantPreference')
      : t('session.search.chooseSupportedModel')
  return (
    <div
      className="sp-card sp-search-chat"
      data-option="searchChat"
      tabIndex={-1}
      role="group"
      aria-label={t('session.search.roomTitle')}
    >
      <Toggle
        label={t('session.search.title')}
        hint={hint}
        checked={enabled}
        disabled={!supported}
        change={(searchChat) => edit({ searchChat })}
      />
      {enabled && (
        <small role="status">
          {t('session.search.retentionPolicy')}
          <a
            href="https://aistudio.google.com/docs/terms#grounding-with-google-search"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('session.search.usageTerms')}
          </a>
          {t('session.search.disableIfUnsure')}
        </small>
      )}
      {flex && <small className="sp-search-flex">{t('session.search.flexUnavailable')}</small>}
    </div>
  )
}
