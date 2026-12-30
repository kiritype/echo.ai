import {
  BookOpen,
  Cable,
  ChevronRight,
  Coins,
  FlaskConical,
  ListChecks,
  Settings2,
  TextQuote,
} from 'lucide-react'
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
import { cacheOptimizationActive, cacheOptimizationOption } from '../../../shared/models/cacheOptimization.ts'
import { sameValue } from '../../../shared/sameValue.ts'
import { roomFlex } from '../../../shared/models/flexAccess.ts'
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
import { modelTemperature } from './roomModelEdits.ts'
import { modelSource, sourceLabel } from './ScopeBadge.tsx'
import { Disclosure } from './SessionControls.tsx'
import { roomTabs, type RoomTab, type RoomSettingsEditor } from './sessionTypes.ts'

type Props = RoomSettingsEditor & {
  bot: Bot
  defaults: Settings
  go: (value: RoomTab, target?: string) => void
}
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
  const optimization = cacheOptimizationOption(s)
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
    const access = roomFlex(s, m, prefs.flex?.[role], modelInfo(s, m).flex)
    if (access.unavailable) return t('session.shortcuts.checkRequired')
    if (access.target) return access.selected ? 'Flex' : t('common.standard')
  }
  const chatTier = tier('chat')
  const memoryTier = tier('memory')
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
      (modelTemperature(m)
        ? t('scope.modelDefault')
        : settings.separate
          ? m.temperature
          : memoryDefaults.temperature)
    )
  }
  function row(
    tab: RoomTab,
    target: string,
    title: string,
    value: string,
    source = fixed,
    original?: string,
  ) {
    return (
      <button
        key={target}
        type="button"
        className="scope-line"
        data-scope-tab={tab}
        data-scope-jump={target}
        onClick={() => go(tab, target)}
      >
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
  const fixedTemperature = modelTemperature(s.chat)
  return (
    <Disclosure title={t('scope.title')} icon={<ListChecks size={16} />}>
      <small>{t('scope.guide')}</small>
      <div className="scope-lines">
        {row(
          'output',
          'chatModel',
          t('model.picker.chatModel'),
          modelLabel(s, 'chat'),
          fixed,
          base + ' · ' + modelLabel(defaults, 'chat'),
        )}
        {row(
          'output',
          'memoryModel',
          t('common.memoryAndRelationships'),
          modelLabel(s, 'memory'),
          fixed,
          base + ' · ' + modelLabel(defaults, 'memory'),
        )}
        {row(
          'output',
          'inputLimit',
          t('context.budget.inputLimit'),
          num(Math.min(input ?? s.contextSize, cap.maxInput ?? Infinity)),
          sourceLabel(modelSource(input != null, !!prefs.inputLimit)),
          base + ' · ' + num(defaults.contextSize),
        )}
        {row(
          'output',
          'maxTokens',
          t('session.output.totalLimit'),
          num(prefs.maxTokens),
          fixed,
          base + ' · ' + num(defaults.chat.maxTokens),
        )}
        {row(
          'output',
          'temperature',
          t('session.output.temperature'),
          fixedTemperature ? unsupported : String(prefs.temperature),
          fixedTemperature ? t('scope.modelDefault') : fixed,
          base +
            ' · ' +
            (modelTemperature(defaults.chat) ? t('scope.modelDefault') : defaults.chat.temperature),
        )}
        {row(
          'output',
          'reasoning',
          t('session.reasoning.effort'),
          level({ ...s.chat, ...effort }),
          sourceLabel(modelSource(!!effort, !!prefs.reasoning)),
          base + ' · ' + level(defaults.chat),
        )}
        {row(
          'output',
          'memoryOutput',
          t('scope.memoryOptions'),
          budget(s) + ' · ' + level(memory),
          fixed,
          base + ' · ' + budget(defaults),
        )}
        {(chatTier || memoryTier) &&
          row(
            'output',
            'tier',
            t('session.tier.title'),
            [
              chatTier && t('common.chat') + ' ' + chatTier,
              memoryTier && t('common.memory') + ' ' + memoryTier,
            ]
              .filter(Boolean)
              .join(' · '),
          )}
        {row('output', 'searchChat', t('session.search.title'), search)}
        {optimization
          ? row(
              'output',
              'cache',
              t('session.cache.optimization'),
              web ? t('session.cache.searchPaused') : state(cacheOptimizationActive(s, prefs)),
              prefs.cacheOptimization && !sameValue(prefs.cacheOptimization, optimization)
                ? t('scope.inactive')
                : fixed,
            )
          : row(
              'output',
              'cache',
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
              prefs.promptCache && !cache ? t('scope.inactive') : fixed,
            )}
        {row(
          'output',
          'continuePrompt',
          t('session.input.continuePrompt'),
          length(prefs.continuePrompt ?? t('chat.defaultContinuePrompt')),
          prefs.continuePrompt == null ? t('common.default') : fixed,
        )}
        {row('output', 'guidance', t('session.output.guidance'), length(prefs.guidance))}
        {row(
          'output',
          'noImpersonation',
          t('session.output.preventImpersonation'),
          state(prefs.noImpersonation),
        )}
        {row(
          'memory',
          'autoRegisterCharacters',
          t('session.cast.autoRegister'),
          state(prefs.autoRegisterCharacters !== false),
        )}
        {row(
          'memory',
          'memoryInterval',
          t('session.schedule.autoInterval'),
          intervalLabel(memoryInterval(prefs, s)),
          prefs.memoryInterval === undefined ? shared : fixed,
          shared + ' · ' + intervalLabel(s.interval),
        )}
        {row(
          'memory',
          'memoryPromptOverride',
          t('session.instructions.memoryPrompt'),
          length(prefs.memoryPromptOverride ?? s.memoryPrompt),
          prefs.memoryPromptOverride == null ? shared : fixed,
          shared + ' · ' + length(s.memoryPrompt),
        )}
        {row(
          'memory',
          'relationPromptOverride',
          t('session.instructions.relationshipPrompt'),
          length(prefs.relationPromptOverride ?? s.relationPrompt),
          prefs.relationPromptOverride == null ? shared : fixed,
          shared + ' · ' + length(s.relationPrompt),
        )}
        {row(
          'reading',
          'speakerFormat',
          t('settings.fields.speakerFormat'),
          (prefs.speakerFormat ?? bot.speakerFormat) || t('common.off'),
          prefs.speakerFormat == null ? work : fixed,
          work + ' · ' + (bot.speakerFormat || t('common.off')),
        )}
        {row(
          'output',
          'loreBudget',
          t('session.output.loreBudget'),
          num(prefs.loreBudget),
          t('scope.workCopy'),
          work + ' · ' + num(bot.roomDefaults?.loreBudget ?? defaultLoreBudget),
        )}
        {row(
          'memory',
          'summaryGuide',
          t('memory.extraInstructions'),
          length(prefs.summaryGuide),
          t('scope.workCopy'),
          work + ' · ' + length(bot.roomDefaults?.summaryGuide ?? ''),
        )}
        {row(
          'cast',
          'cast',
          roomTabs.cast,
          t('scope.castCount', bot.characters.length, prefs.guestCharacters?.length ?? 0),
        )}
        {row('persona', 'persona', roomTabs.persona, prefs.userName, t('scope.roomCopy'))}
        {row(
          'notes',
          'notes',
          roomTabs.notes,
          t(
            'scope.notes',
            prefs.notes.filter((n) => n.enabled).length + Number(!!prefs.note),
            prefs.notes.length + Number(!!prefs.note),
          ),
          t('scope.roomCopy'),
        )}
        {row('reading', 'reading', roomTabs.reading, prefs.fontSize + ' px · ' + prefs.lineHeight)}
        {row(
          'reading',
          'showMessageImages',
          t('session.reading.messageImages'),
          state(prefs.showMessageImages !== false),
        )}
        {row(
          'memory',
          'searchMode',
          t('settings.fields.searchMode'),
          prefs.historyTurns === 0 || !(prefs.recall ?? defaultRecall).enabled
            ? t('common.off')
            : (prefs.searchMode ?? defaultSearchMode) === 'hybrid'
              ? t('context.recall.hybridMode')
              : t('common.keywords'),
        )}
        {row(
          'general',
          'externalImages',
          t('session.general.externalImages'),
          state(prefs.externalImages !== false),
        )}
        {roomLabs.map(({ id, name }) =>
          row(
            'general',
            'lab-' + id,
            t(name),
            state(labEnabled(s, id, prefs)),
            prefs.labs?.[id] == null ? shared : fixed,
            shared + ' · ' + state(labEnabled(s, id)),
          ),
        )}
      </div>
      <strong>{t('navigation.settings')}</strong>
      {link(
        'connections',
        t('globalSettings.connections'),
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
        t('settings.navigation.models'),
        <Settings2 size={16} />,
        base + ' · ' + modelLabel(defaults, 'chat'),
      )}
      {link(
        'costs',
        t('settings.cost.title'),
        <Coins size={16} />,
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
        'schedule',
        t('globalSettings.memory'),
        <BookOpen size={16} />,
        shared + ' · ' + intervalLabel(s.interval),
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
