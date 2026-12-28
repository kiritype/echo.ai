import { Cable, ChevronRight, FlaskConical, ListChecks, Settings2, TextQuote } from 'lucide-react'
import { defaultCostDisplay } from '../../../shared/models/costDisplay.ts'
import { roomLabs, labEnabled } from '../../../labs/registry.ts'
import {
  defaultLoreBudget,
  defaultRecall,
  defaultSearchMode,
  memoryDefaults,
} from '../../../shared/defaults.ts'
import { activeModel, type Role } from '../../../shared/models/modelRoutes.ts'
import { limits, modelInfo, roomInput } from '../../../shared/models/modelCatalog.ts'
import { roomReasoning } from '../../../shared/models/reasoning.ts'
import { defaultRouterReasoning } from '../../../shared/models/openRouterReasoning.ts'
import { cacheOption, roomCacheMode } from '../../../shared/models/promptCache.ts'
import { flexUnavailable, roomTier } from '../../../shared/models/serviceTier.ts'
import {
  isLegacyRouterSearch,
  searchChatEnabled,
  supportsSearchChat,
} from '../../../shared/models/searchChat.ts'
import { memoryInterval, type Bot, type Settings } from '../../../shared/types.ts'
import { t, locale } from '../../i18n/index.ts'
import { reasoningLabels } from '../../shared/ui/reasoningLabels.ts'
import { intervalLabel } from '../memory/memorySchedule.ts'
import { routerEngineLabel } from './routerEngineLabel.ts'
import { Disclosure } from './SessionControls.tsx'
import { roomTabs, type RoomTab, type RoomSettingsEditor } from './sessionTypes.ts'

type Props = RoomSettingsEditor & { bot: Bot; defaults: Settings; go: (value: RoomTab) => void }
const num = (value: number) => value.toLocaleString(locale())
const state = (on: boolean) => t(on ? 'common.enabled' : 'common.off')
const length = (value: string) => (value ? t('scope.length', num(value.length)) : t('common.none'))

function modelLabel(s: Settings, role: Role) {
  const m = activeModel(s, role)
  const c = s.connections?.find((c) => c.id === m.connectionId)
  return m.model
    ? [c?.name, m.model, role === 'memory' && !s.separate && t('model.picker.sameAsChat')]
        .filter(Boolean)
        .join(' · ')
    : t('common.modelNotSet')
}

export function SettingsScope({ prefs, settings: s, defaults, go, bot, link }: Props) {
  const fixed = t('session.shortcuts.thisChat')
  const shared = t('scope.shared')
  const work = t('scope.work')
  const base = t('scope.newRoom')
  const cost = s.costDisplay ?? defaultCostDisplay
  const input = roomInput(s, prefs.inputLimit)
  const effort = roomReasoning(s, prefs.reasoning)
  const info = modelInfo(s, s.chat)
  const cap = limits(info, prefs.maxTokens)
  const memory = activeModel(s, 'memory')
  const cache = roomCacheMode(s.chat, prefs.promptCache)
  const web = searchChatEnabled(s, prefs, info)
  const router = s.chat.provider === 'openrouter' && prefs.openRouterSearchChat
  const unsupported = t('scope.unsupported')
  const search = isLegacyRouterSearch(s.chat)
    ? ':online'
    : !supportsSearchChat(s.chat, info)
      ? unsupported
      : web && router
        ? routerEngineLabel(router.engine)
        : state(web)
  const level = (m: Settings['chat']) => {
    const value =
      m.provider === 'openrouter'
        ? (m.routerReasoning ?? defaultRouterReasoning(m.model))
        : (m.reasoningEffort ?? 'provider')
    return m.disableReasoning
      ? t('common.off')
      : typeof value === 'number'
        ? t('common.tokenCount', num(value))
        : reasoningLabels[value]
  }
  function tier(role: Role) {
    const m = activeModel(s, role)
    const flex = modelInfo(s, m).flex
    if (flexUnavailable(m, prefs.flex?.[role], flex)) return t('session.shortcuts.checkRequired')
    return roomTier(m, prefs.flex?.[role], flex) === 'flex' ? 'Flex' : t('common.standard')
  }
  function budget(settings: Settings) {
    const m = activeModel(settings, 'memory')
    const cap = limits(modelInfo(settings, m), m.maxTokens)
    return (
      t(
        'model.picker.inputAndOutput',
        num(Math.min(settings.memorySize, cap.maxInput ?? Infinity)),
        num(m.maxTokens),
      ) +
      ' · ' +
      t('session.output.temperature') +
      ' ' +
      (settings.separate ? m.temperature : memoryDefaults.temperature)
    )
  }
  function row(tab: RoomTab, title: string, value: string, source = fixed, original?: string) {
    return (
      <button key={title} type="button" className="scope-line" onClick={() => go(tab)}>
        <span>
          <strong>{title}</strong>
          <small>{source}</small>
        </span>
        <span>
          {value}
          <ChevronRight size={14} />
        </span>
        {original && <small>{original}</small>}
      </button>
    )
  }
  const fromModel = (custom: boolean, other: boolean) =>
    custom ? fixed : other ? t('scope.inactive') : t('scope.modelDefault')
  return (
    <Disclosure title={t('scope.title')} icon={<ListChecks size={16} />}>
      <small>{t('scope.guide')}</small>
      <div className="scope-lines">
        {row(
          'output',
          t('model.picker.chatModel'),
          modelLabel(s, 'chat'),
          fixed,
          base + ' · ' + modelLabel(defaults, 'chat'),
        )}
        {row(
          'output',
          t('common.memoryAndRelationships'),
          modelLabel(s, 'memory'),
          fixed,
          base + ' · ' + modelLabel(defaults, 'memory'),
        )}
        {row(
          'output',
          t('context.budget.inputLimit'),
          num(Math.min(input ?? s.contextSize, cap.maxInput ?? Infinity)),
          fromModel(input != null, !!prefs.inputLimit),
          base + ' · ' + num(defaults.contextSize),
        )}
        {row(
          'output',
          t('session.output.totalLimit') + ' · ' + t('session.output.temperature'),
          num(prefs.maxTokens) + ' · ' + prefs.temperature,
          fixed,
          base + ' · ' + num(defaults.chat.maxTokens) + ' · ' + defaults.chat.temperature,
        )}
        {row(
          'output',
          t('session.reasoning.effort'),
          level({ ...s.chat, ...effort }),
          fromModel(!!effort, !!prefs.reasoning),
          base + ' · ' + level(defaults.chat),
        )}
        {row(
          'output',
          t('scope.memoryOptions'),
          budget(s) + ' · ' + level(memory),
          fixed,
          base + ' · ' + budget(defaults),
        )}
        {row(
          'output',
          t('session.tier.title'),
          t('common.chat') + ' ' + tier('chat') + ' · ' + t('common.memory') + ' ' + tier('memory'),
        )}
        {row('output', t('session.search.title'), search)}
        {row(
          'output',
          t('session.cache.title'),
          cache === 'prefix'
            ? t('session.cache.fixedPrefix')
            : cache === 'no-write'
              ? t('session.cache.disableNewWrites')
              : cacheOption(s.chat)
                ? s.chat.provider === 'google'
                  ? t('session.cache.automatic')
                  : t('common.off')
                : unsupported,
        )}
        {row(
          'memory',
          t('session.schedule.autoInterval'),
          intervalLabel(memoryInterval(prefs, s)),
          prefs.memoryInterval === undefined ? shared : fixed,
          shared + ' · ' + intervalLabel(s.interval),
        )}
        {row(
          'memory',
          t('session.instructions.memoryPrompt'),
          length(prefs.memoryPromptOverride ?? s.memoryPrompt),
          prefs.memoryPromptOverride == null ? shared : fixed,
          shared + ' · ' + length(s.memoryPrompt),
        )}
        {row(
          'memory',
          t('session.instructions.relationshipPrompt'),
          length(prefs.relationPromptOverride ?? s.relationPrompt),
          prefs.relationPromptOverride == null ? shared : fixed,
          shared + ' · ' + length(s.relationPrompt),
        )}
        {row(
          'reading',
          t('settings.fields.speakerFormat'),
          (prefs.speakerFormat ?? bot.speakerFormat) || t('common.off'),
          prefs.speakerFormat == null ? work : fixed,
          work + ' · ' + (bot.speakerFormat || t('common.off')),
        )}
        {row(
          'output',
          t('session.output.loreBudget'),
          num(prefs.loreBudget),
          t('scope.workCopy'),
          work + ' · ' + num(bot.roomDefaults?.loreBudget ?? defaultLoreBudget),
        )}
        {row(
          'memory',
          t('memory.extraInstructions'),
          length(prefs.summaryGuide),
          t('scope.workCopy'),
          work + ' · ' + length(bot.roomDefaults?.summaryGuide ?? ''),
        )}
        {row(
          'cast',
          roomTabs.cast,
          t('scope.castCount', bot.characters.length, prefs.guestCharacters?.length ?? 0),
        )}
        {row('persona', roomTabs.persona, prefs.userName, t('scope.roomCopy'))}
        {row(
          'notes',
          roomTabs.notes,
          t('scope.notes', prefs.notes.filter((n) => n.enabled).length, prefs.notes.length),
          t('scope.roomCopy'),
        )}
        {row('reading', roomTabs.reading, prefs.fontSize + ' px · ' + prefs.lineHeight)}
        {row(
          'memory',
          t('settings.fields.searchMode'),
          prefs.historyTurns === 0 || !(prefs.recall ?? defaultRecall).enabled
            ? t('common.off')
            : (prefs.searchMode ?? defaultSearchMode) === 'hybrid'
              ? t('context.recall.hybridMode')
              : t('common.keywords'),
        )}
        {roomLabs.map(({ id, name }) =>
          row(
            'general',
            t(name),
            state(labEnabled(s, id, prefs)),
            prefs.labs?.[id] == null ? shared : fixed,
            shared + ' · ' + state(labEnabled(s, id)),
          ),
        )}
      </div>
      <strong>
        {shared} · {t('navigation.settings')}
      </strong>
      {link(
        'connections',
        t('settings.navigation.connections'),
        <Cable size={16} />,
        t(
          'scope.catalog',
          s.connections?.length ?? 0,
          s.modelCatalog?.length ?? 0,
          s.modelFavorites?.length ?? 0,
        ),
      )}
      {link(
        'settings',
        t('settings.navigation.models') + ' · ' + t('settings.cost.title'),
        <Settings2 size={16} />,
        cost.currency +
          ' · ' +
          t('settings.fields.exchangeRate') +
          ' ' +
          num(cost.exchangeRate) +
          ' · ' +
          t('settings.fields.extraPercent') +
          ' ' +
          cost.extraPercent +
          '%',
      )}
      {link(
        'prompts',
        t('settings.navigation.prompts'),
        <TextQuote size={16} />,
        t('settings.prompts.platform') + ' · ' + length(s.platformPrompt),
      )}
      {link(
        'labs',
        t('session.general.labs'),
        <FlaskConical size={16} />,
        roomLabs.map(({ id, name }) => t(name) + ' · ' + state(labEnabled(s, id))).join(' / '),
      )}
    </Disclosure>
  )
}
