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
import { roomFlex } from '../../../shared/models/flexAccess.ts'
import { routerEngineLabel } from './routerEngineLabel.ts'
import { Toggle } from './SessionControls.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'
import { ModelUnavailable } from './ModelUnavailable.tsx'
import { ChevronRight } from 'lucide-react'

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
  details,
}: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'> & {
  details?: () => void
}) {
  const { chat } = settings
  const info = modelInfo(settings, chat)
  const supported = supportsSearchChat(chat, info)
  const enabled = searchChatEnabled(settings, prefs, info)
  const vertex = chat.provider === 'vertex'
  const router = chat.provider === 'openrouter'
  const flex = enabled && roomFlex(settings, chat, prefs.flex?.chat, info.flex).selected
  const hasPreference = prefs.searchChat || prefs.vertexSearchChat || prefs.openRouterSearchChat
  const label = t('session.search.title')
  const change = (checked: boolean) => edit(searchChatPatch(chat, checked))
  if (!supported)
    return (
      <ModelUnavailable label={label} target={details ? undefined : 'searchChat'}>
        <Toggle
          label={label}
          hint={
            isLegacyRouterSearch(chat)
              ? t('session.search.routerLegacy')
              : t(hasPreference ? 'session.search.dormantPreference' : 'session.search.chooseSupportedModel')
          }
          checked={false}
          disabled
          change={change}
        />
      </ModelUnavailable>
    )
  const hint = router
    ? t('session.search.routerHowItWorks')
    : t(vertex ? 'session.search.vertexHowItWorks' : 'session.search.howItWorks')
  if (details)
    return (
      <div className="quick-search">
        <Toggle label={label} checked={enabled} change={change} />
        <button type="button" onClick={details} title={hint}>
          {router && enabled && prefs.openRouterSearchChat
            ? routerEngineLabel(prefs.openRouterSearchChat.engine) + ' · '
            : ''}
          {t('quickSettings.searchDetails')}
          <ChevronRight size={13} />
        </button>
        {enabled && <small>{hint}</small>}
        {flex && <small className="sp-search-flex">{t('session.search.flexUnavailable')}</small>}
      </div>
    )
  return (
    <div
      className="sp-card sp-search-chat"
      data-option="searchChat"
      data-scope-target="searchChat"
      tabIndex={-1}
      role="group"
      aria-label={t('session.search.roomTitle')}
    >
      <Toggle label={label} hint={hint} source="room" checked={enabled} change={change} />
      {enabled && router && prefs.openRouterSearchChat && (
        <RouterSearch
          engine={prefs.openRouterSearchChat.engine}
          change={(engine) => edit(searchChatPatch(chat, true, engine))}
        />
      )}
      {enabled && !router && (
        <small role="status">
          {t(vertex ? 'session.search.vertexRetentionPolicy' : 'session.search.retentionPolicy')}
          {t(
            'session.search.receiptNotice',
            t(vertex ? 'session.search.sourceLinks' : 'session.search.sourceAndSuggestionLinks'),
          )}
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
