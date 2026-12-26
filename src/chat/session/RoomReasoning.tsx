import { t, locale } from '../../i18n/index.ts'
import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import { defaultRouterReasoning } from '../../../shared/models/openRouterReasoning.ts'
import { roomLevels, roomReasoning, type RoomLevel } from '../../../shared/models/reasoning.ts'
import { googleThinkingLabel, reasoningLabels } from '../../shared/ui/reasoningLabels.ts'
import type { RoomSettingsEditor } from './sessionTypes.ts'

export function RoomReasoning({
  prefs,
  settings,
  edit,
}: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const { chat } = settings
  const levels = roomLevels(settings)
  if (!levels.length) {
    if (chat.provider === 'google' && chat.model)
      return <small>{googleThinkingLabel(chat, modelInfo(settings, chat))}</small>
    return (
      <small>
        {t('session.reasoning.sharedOutputLimit')}
        {chat.provider === 'openrouter' && chat.model && t('session.reasoning.refreshLevels')}
      </small>
    )
  }
  const inherited =
    chat.provider === 'openrouter'
      ? (chat.routerReasoning ?? defaultRouterReasoning(chat.model))
      : (levels.find((level) => level === chat.reasoningEffort) ?? 'provider')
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
  return (
    <div className="sp-stack sp-reasoning">
      <div className="sp-row">
        <strong>{t('session.reasoning.effort')}</strong>
        <small>
          {t('session.reasoning.globalPrefix')}
          {typeof inherited === 'number'
            ? t('common.tokenCount', inherited.toLocaleString(locale()))
            : reasoningLabels[inherited]}
        </small>
      </div>
      <div className="sp-options" role="group" aria-label={t('session.reasoning.effort')}>
        <button type="button" aria-pressed={!selected} onClick={() => setLevel()}>
          {t('navigation.settings')}
        </button>
        {levels.map((level) => (
          <button key={level} type="button" aria-pressed={selected === level} onClick={() => setLevel(level)}>
            {reasoningLabels[level]}
          </button>
        ))}
      </div>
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
