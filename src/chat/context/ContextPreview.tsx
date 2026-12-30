import { t, locale, providerName } from '../../i18n/index.ts'
import { useState } from 'react'
import { activeModel, runsLocally } from '../../../shared/models/modelRoutes.ts'
import { labEnabled } from '../../../labs/registry.ts'
import type { Bot, Context, MemoryContext, PromptSource, Room, Settings } from '../../../shared/types.ts'
import { useContextEstimate } from '../../shared/hooks/useContextEstimate.ts'
import type { AnswerTarget } from '../../shared/api/api.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'
import { InputBreakdown, MemoryUsageLine } from './TokenReceipts.tsx'
import { LoreReportPanel } from './LoreReport.tsx'
import { HistoryLimitNote, RecallReportPanel } from './RecallReport.tsx'
import { displayNames } from '../../shared/ui/CharacterLabel.tsx'
import { routerEngineLabel } from '../session/routerEngineLabel.ts'

type Props = {
  room: Room
  bot: Bot
  settings: Settings
  input: string
  guidance?: string
  answerSelection?: AnswerTarget
}
const sourceNames = (): Record<PromptSource, string> => ({
  global: t('navigation.settings'),
  room: t('context.preview.roomSource'),
  omitted: t('context.preview.omitted'),
})

export function ContextPreview(props: Props) {
  const [memory, setMemory] = useState(false)
  return (
    <div className="stack">
      <nav className="tabs" aria-label={t('context.preview.chooseMode')}>
        <button className={memory ? '' : 'active'} aria-pressed={!memory} onClick={() => setMemory(false)}>
          {props.guidance === undefined ? t('context.preview.chatGeneration') : t('chat.regenerateReply')}
        </button>
        <button className={memory ? 'active' : ''} aria-pressed={memory} onClick={() => setMemory(true)}>
          {t('context.preview.saveMemory')}
        </button>
      </nav>
      <Preview key={memory ? 'memory' : 'chat'} {...props} memory={memory} />
    </div>
  )
}

const number = (n: number) => n.toLocaleString(locale())
function requestedTier(spec: Context | MemoryContext) {
  const tier = spec.route?.requestedTier
  return tier
    ? (tier === 'flex' ? t('context.preview.flexRequest') : t('context.preview.standardRequest')) + ' · '
    : ''
}

function CostEstimate({ spec }: { spec: Context | MemoryContext }) {
  const { detail, basis } = useCostDisplay()
  return (
    <div>
      {requestedTier(spec)}
      {spec.route?.searchChat && t('context.preview.tokenPrefix')}
      {t('context.preview.estimatedCost', detail(spec.estimatedInputCostUsd), detail(spec.estimatedCostUsd))}
      {spec.route?.searchChat && (
        <div>
          {spec.route.routerSearchEngine
            ? t('context.preview.routerSearch', routerEngineLabel(spec.route.routerSearchEngine))
            : t('context.preview.searchSurcharge')}
        </div>
      )}
      {(spec.estimatedInputCostUsd !== undefined || spec.estimatedCostUsd !== undefined) && (
        <div>{basis}</div>
      )}
    </div>
  )
}

export function ContextStats({ spec, room, settings }: Pick<Props, 'room' | 'settings'> & { spec: Context }) {
  const shortfall = spec.historyShortfall ?? 0
  return (
    <div className="hint">
      {spec.historyAvailable !== undefined && spec.historyIncluded !== undefined && (
        <div>
          {t('context.preview.recentPairs', number(spec.historyIncluded), number(spec.historyAvailable))}
          {room.prefs.historyTurns === 0 && t('context.preview.historyDisabled')}
        </div>
      )}
      <div>
        {t(
          'context.preview.tokenBudget',
          number(spec.estimatedTokens),
          number(spec.inputLimit ?? settings.contextSize),
          number(spec.route?.maxTokens ?? room.prefs.maxTokens),
        )}
      </div>
      {!(spec.route?.local ?? runsLocally(settings.chat)) && <CostEstimate spec={spec} />}
      {spec.route?.cacheOptimization === 'interactions' && <div>{t('context.cache.interactions')}</div>}
      {spec.pinShortfall ? (
        <strong className="retry-note" role="alert">
          {t('context.preview.pinnedShortfall', number(spec.pinShortfall))}
        </strong>
      ) : shortfall > 0 ? (
        <strong className="retry-note">{t('context.preview.recentPairShortfall', number(shortfall))}</strong>
      ) : (
        <HistoryLimitNote record={spec} />
      )}
    </div>
  )
}

function Preview({
  room,
  bot,
  settings,
  input,
  guidance,
  answerSelection,
  memory,
}: Props & { memory: boolean }) {
  const labels = displayNames(
    bot.characters,
    labEnabled(settings, 'namesakes', room.prefs),
    room.prefs.userName,
  )
  const { spec, error, reload } = useContextEstimate({
    room,
    settings,
    input,
    guidance,
    answerSelection,
    memory,
  })
  if (error)
    return (
      <div role="alert" className="error">
        {error}
        <button type="button" className="secondary" onClick={reload}>
          {t('common.reload')}
        </button>
      </div>
    )
  if (!spec) return <p className="hint">{t('common.loading')}</p>
  const config = activeModel(settings, memory ? 'memory' : 'chat')
  const model = spec.route ?? config
  return (
    <>
      <div className="hint">
        <b>
          {providerName(model.provider)} · {model.model || t('context.preview.noModel')}
        </b>{' '}
        ·{' '}
        {'consumed' in spec ? (
          spec.consumed ? (
            t('context.preview.pendingMessages', room.count - room.processed, spec.consumed)
          ) : (
            t('context.preview.upToDate', requestedTier(spec))
          )
        ) : (
          <>
            {guidance !== undefined
              ? t('chat.regenerate')
              : input.trim()
                ? t('chat.currentInputEstimate')
                : t('chat.continueStory')}
            {spec.turnNumber !== undefined && t('context.preview.turnSuffix', number(spec.turnNumber))}
            <ContextStats spec={spec} room={room} settings={settings} />
            <div>
              {!spec.loreReport && t('context.preview.loreCount', spec.activatedLore.length)}
              {spec.memoryUsage ? (
                <MemoryUsageLine usage={spec.memoryUsage} />
              ) : (
                t('context.preview.memoryCount', spec.activatedFacts.length)
              )}
            </div>
            <div>
              {t('context.preview.includedCharacters', spec.activatedCharacters?.length ?? 0)}
              {!!spec.activatedCharacters?.length &&
                ' · ' +
                  bot.characters
                    .filter((c) => spec.activatedCharacters.includes(c.id))
                    .map((c) => labels.get(c.id))
                    .join(' · ')}
            </div>
          </>
        )}
        {'sources' in spec && (
          <>
            {!!spec.consumed && (
              <>
                <div>
                  {t(
                    'context.preview.tokenBudget',
                    number(spec.estimatedTokens),
                    number(spec.inputLimit ?? settings.memorySize),
                    number(model.maxTokens),
                  )}
                </div>
                {!(spec.route?.local ?? runsLocally(config)) && <CostEstimate spec={spec} />}
                {spec.consumed < room.count - room.processed && (
                  <strong className="retry-note">
                    {t('context.preview.deferredMessages', room.count - room.processed - spec.consumed)}
                  </strong>
                )}
              </>
            )}
            <div>
              {t('context.preview.memoryPrompt')}
              <b>{sourceNames()[spec.sources.memory]}</b>
              {t('context.preview.relationshipPrompt')}
              <b>{sourceNames()[spec.sources.relation]}</b>
              {spec.sources.summaryGuide && t('context.preview.summaryGuide')}
            </div>
            <div>{t('context.preview.savedMessagesOnly')}</div>
          </>
        )}
      </div>
      {'inputParts' in spec && (
        <>
          {spec.loreReport && <LoreReportPanel report={spec.loreReport} preview />}
          {spec.recallReport && (
            <RecallReportPanel
              report={spec.recallReport}
              historyAvailable={spec.historyAvailable}
              terms={spec.recallTerms}
              preview
            />
          )}
          <InputBreakdown parts={spec.inputParts} />
        </>
      )}
      <PreviewMessages spec={spec} userName={room.prefs.userName} botTitle={bot.title} />
    </>
  )
}

export function PreviewMessages({
  spec,
  userName,
  botTitle,
}: {
  spec: Context | MemoryContext
  userName: string
  botTitle: string
}) {
  const memory = 'consumed' in spec
  // Older pinned pairs precede the contiguous recent messages in the chat payload.
  const pinnedPairs = memory
    ? undefined
    : spec.recallReport?.selected?.filter(
        (entry) => entry.mode === 'pin' && entry.outcome === 'included' && entry.originalTokens !== undefined,
      )
  const split = !memory && spec.route?.cacheOptimization === 'interactions' && spec.cachePrefixLength
  const messages = spec.messages.map((m, i) => (
    <div key={i}>
      <b>
        {pinnedPairs?.[Math.floor(i / 2)] &&
          t('context.preview.pinnedText', pinnedPairs[Math.floor(i / 2)].turn)}
        {memory ? t('context.preview.summarySource') : m.role === 'user' ? userName : botTitle}
      </b>
      <pre className="panel">{memory ? JSON.stringify(JSON.parse(m.content), null, 2) : m.content}</pre>
    </div>
  ))
  if (split) {
    // An empty draft previews the next turn without adding a user message.
    const beforeInput = messages.length - (spec.messages.at(-1)?.role === 'user' ? 1 : 0)
    messages.splice(
      beforeInput,
      0,
      <div key="turn-system">
        <b>{t('context.preview.turnSystem')}</b>
        <pre className="panel">{spec.system.slice(split)}</pre>
      </div>,
    )
  }
  return (
    <>
      <div>
        <b>{t(split ? 'context.preview.fixedSystem' : 'usage.systemPrompt')}</b>
        <pre className="panel">{split ? spec.system.slice(0, split) : spec.system}</pre>
      </div>
      {messages}
    </>
  )
}
