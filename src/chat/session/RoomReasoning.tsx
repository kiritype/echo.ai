import { t, locale } from '../../i18n/index.ts'
import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import { defaultRouterReasoning } from '../../../shared/models/openRouterReasoning.ts'
import { roomLevels, roomReasoning, type RoomLevel } from '../../../shared/models/reasoning.ts'
import type { Settings } from '../../../shared/types.ts'
import { googleThinkingLabel, reasoningLabels } from '../../shared/ui/reasoningLabels.ts'
import type { RoomSettingsEditor } from './sessionTypes.ts'
import { modelSource, ScopeBadge } from './ScopeBadge.tsx'
import { ModelUnavailable } from './ModelUnavailable.tsx'

function defaultLabel(settings: Settings, levels = roomLevels(settings)) {
  const { chat } = settings
  if (chat.disableReasoning) return t('common.off')
  const inherited =
    chat.provider === 'openrouter'
      ? (chat.routerReasoning ?? defaultRouterReasoning(chat.model))
      : (levels.find((level) => level === chat.reasoningEffort) ?? 'provider')
  return typeof inherited === 'number'
    ? t('common.tokenCount', inherited.toLocaleString(locale()))
    : reasoningLabels[inherited]
}

export function RoomReasoning({
  prefs,
  settings,
  edit,
  compact,
  compare,
}: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'> & {
  compact?: boolean
  compare?: Settings
}) {
  const { chat } = settings
  const levels = roomLevels(settings)
  const label = t('session.reasoning.effort')
  const original = compare && (
    <small>
      {t('scope.newRoom')} · {defaultLabel(compare)}
    </small>
  )
  if (!levels.length) {
    return (
      <ModelUnavailable label={label} target={compact ? undefined : 'reasoning'}>
        <small>
          {googleThinkingLabel(chat, modelInfo(settings, chat)) ?? t('quickSettings.noLevels')}
          {chat.provider === 'openrouter' && chat.model && t('session.reasoning.refreshLevels')}
          {prefs.reasoning && t('session.reasoning.inactiveOverride')}
        </small>
        {original}
      </ModelUnavailable>
    )
  }
  const inherited = defaultLabel(settings, levels)
  const selected = roomReasoning(settings, prefs.reasoning) ? prefs.reasoning?.level : undefined
  function setLevel(level?: RoomLevel) {
    if (level === selected && (selected !== undefined || !prefs.reasoning)) return
    edit({
      reasoning: level
        ? {
            connectionId: chat.connectionId ?? 'legacy-chat',
            provider: chat.provider,
            model: chat.model,
            level,
          }
        : undefined,
    })
  }
  const heading = (
    <strong>
      {label}
      {(!compact || compare) && <ScopeBadge source={modelSource(!!selected, !!prefs.reasoning)} />}
    </strong>
  )
  const options = (
    <div className="sp-options" role="group" aria-label={label}>
      <button type="button" aria-pressed={!selected} onClick={() => setLevel()}>
        {t('scope.modelDefault')}
      </button>
      {levels.map((level) => (
        <button key={level} type="button" aria-pressed={selected === level} onClick={() => setLevel(level)}>
          {reasoningLabels[level]}
        </button>
      ))}
    </div>
  )
  const modelDefault = (
    <small>
      {t('session.reasoning.globalPrefix')}
      {inherited}
    </small>
  )
  if (compact)
    return (
      <div className="quick-field sp-reasoning">
        {heading}
        {options}
        {inherited !== reasoningLabels.provider && modelDefault}
        {original}
      </div>
    )
  return (
    <div className="sp-stack sp-reasoning" data-scope-target="reasoning">
      <div className="sp-row">
        {heading}
        {modelDefault}
      </div>
      {options}
      <small>
        {t('session.reasoning.modelScope')}
        {chat.provider === 'google' && levels.includes('minimal')
          ? t('session.reasoning.minimalHint')
          : t('session.reasoning.replyLengthHint')}
        {prefs.reasoning && !selected && t('session.reasoning.inactiveOverride')}
      </small>
    </div>
  )
}
