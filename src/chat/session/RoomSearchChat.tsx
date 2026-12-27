import { t } from '../../i18n/index.ts'
import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import {
  isLegacyRouterSearch,
  routerSearchEngines,
  searchChatEnabled,
  searchChatPatch,
  supportsSearchChat,
  type RouterSearchEngine,
} from '../../../shared/models/searchChat.ts'
import { roomTier } from '../../../shared/models/serviceTier.ts'
import { routerEngineLabel } from './routerEngineLabel.ts'
import { Toggle } from './SessionControls.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

function RouterSearch({
  engine,
  change,
}: {
  engine: RouterSearchEngine
  change: (engine: RouterSearchEngine) => void
}) {
  return (
    <>
      <label className="field">
        {t('session.search.routerEngine')}
        <select
          value={engine}
          onChange={(e) => {
            const selected = routerSearchEngines.find((value) => value === e.currentTarget.value)
            if (selected) change(selected)
          }}
        >
          {routerSearchEngines.map((value) => (
            <option key={value} value={value}>
              {routerEngineLabel(value)}
            </option>
          ))}
        </select>
      </label>
      <small role="status">
        {engine === 'auto'
          ? t('session.search.routerAutoHint')
          : engine === 'native'
            ? t('session.search.routerNativeHint')
            : t('session.search.routerEngineHint', routerEngineLabel(engine))}{' '}
        <a
          href="https://openrouter.ai/docs/guides/features/server-tools/web-search"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('session.search.routerDetails')}
        </a>
      </small>
    </>
  )
}

export function RoomSearchChat({
  prefs,
  settings,
  edit,
}: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const { chat } = settings
  const info = modelInfo(settings, chat)
  const supported = supportsSearchChat(chat, info)
  const enabled = searchChatEnabled(settings, prefs, info)
  const vertex = chat.provider === 'vertex'
  const router = chat.provider === 'openrouter'
  const flex = enabled && prefs.flex?.chat && roomTier(chat, prefs.flex.chat, info.flex) === 'flex'
  const hasPreference = prefs.searchChat || prefs.vertexSearchChat || prefs.openRouterSearchChat
  function hint() {
    if (isLegacyRouterSearch(chat)) return t('session.search.routerLegacy')
    if (!supported)
      return t(hasPreference ? 'session.search.dormantPreference' : 'session.search.chooseSupportedModel')
    if (router) return t('session.search.routerHowItWorks')
    return t(vertex ? 'session.search.vertexHowItWorks' : 'session.search.howItWorks')
  }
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
        hint={hint()}
        checked={enabled}
        disabled={!supported}
        change={(checked) => edit(searchChatPatch(chat, checked))}
      />
      {enabled && router && prefs.openRouterSearchChat && (
        <RouterSearch
          engine={prefs.openRouterSearchChat.engine}
          change={(engine) => edit(searchChatPatch(chat, true, engine))}
        />
      )}
      {enabled && !router && (
        <small role="status">
          {t(vertex ? 'session.search.vertexRetentionPolicy' : 'session.search.retentionPolicy')}
          {t('session.search.receiptNotice')}
          <a
            href={
              vertex
                ? 'https://cloud.google.com/terms/service-terms'
                : 'https://aistudio.google.com/docs/terms#grounding-with-google-search'
            }
            target="_blank"
            rel="noopener noreferrer"
          >
            {t(vertex ? 'session.search.vertexUsageTerms' : 'session.search.usageTerms')}
          </a>
          {t('session.search.disableIfUnsure')}
          {vertex && (
            <>
              {' '}
              <a
                href="https://cloud.google.com/model-garden/pricing"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('session.search.vertexPricing')}
              </a>
            </>
          )}
        </small>
      )}
      {flex && <small className="sp-search-flex">{t('session.search.flexUnavailable')}</small>}
    </div>
  )
}
