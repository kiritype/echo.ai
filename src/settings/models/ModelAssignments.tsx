import { t, locale } from '../../i18n/index.ts'
import {
  BrainCircuit,
  CloudUpload,
  Info,
  Layers,
  MessageSquareText,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import type { ModelConfig, ModelConnection, ModelOption } from '../../../shared/types.ts'
import {
  defaultRouterReasoning,
  routerOptions,
  type RouterReasoning,
} from '../../../shared/models/openRouterReasoning.ts'
import { modelEffortLevels } from '../../../shared/models/reasoning.ts'
import {
  activeModel,
  assign,
  consentScope,
  runsLocally,
  type ConnectedSettings,
  type Role,
} from '../../../shared/models/modelRoutes.ts'
import { InspectButton, needsKey, type Catalogs } from './ModelConnections.tsx'
import { ModelPicker } from './ModelPicker.tsx'
import { cacheModels, catalogModelId, limits, modelInfo } from '../../../shared/models/modelCatalog.ts'
import { flexQuote } from '../../../shared/models/serviceTier.ts'
import { FlexRate } from '../../shared/ui/FlexRate.tsx'
import { selectModel, shareMemory, switchAssignment } from '../../../shared/models/modelChoices.ts'
import { ModelBudget } from './ModelBudget.tsx'
import { intervalLabel } from '../../chat/memory/memorySchedule.ts'
import { googleThinkingLabel, reasoningLabels } from '../../shared/ui/reasoningLabels.ts'
import { RouteLink } from '../../shared/ui/RouteLink.tsx'

const roles = ['chat', 'memory'] as const
const names = () => ({
  chat: t('context.preview.chatGeneration'),
  memory: t('common.memoryAndRelationships'),
})
const presets = () => [
  { label: t('model.preset.localOnly'), chat: true, memory: true },
  { label: t('model.preset.externalChat'), chat: false, memory: true },
  { label: t('model.preset.externalMemory'), chat: true, memory: false },
  { label: t('model.preset.externalOnly'), chat: false, memory: false },
]
const count = (num: number) => num.toLocaleString(locale())
function NumberField({
  label,
  id,
  value,
  min,
  max,
  step = 1,
  change,
}: {
  label: string
  id?: string
  value: number
  min: number
  max: number
  step?: number
  change: (x: number) => void
}) {
  return (
    <label className="field">
      {label}
      <input
        id={id}
        type="number"
        required
        min={min}
        max={max}
        step={step}
        value={Number.isNaN(value) ? '' : value}
        onChange={(e) => change(e.currentTarget.valueAsNumber)}
      />
    </label>
  )
}

export function MemoryInterval({ value, change }: { value: number; change: (interval: number) => void }) {
  return (
    <section className="ai-interval ai-card">
      <NumberField
        label={t('model.generation.updateInterval')}
        value={value}
        min={0}
        max={100}
        change={change}
      />
      <small>{t('model.generation.intervalHint')}</small>
    </section>
  )
}

function describe(option: ModelOption) {
  const loaded =
    option.loaded === true
      ? t('model.status.loaded')
      : option.loaded === false
        ? t('model.status.loadRequired')
        : ''
  const limit = option.contextSize ? t('model.status.contextSize', count(option.contextSize)) : ''
  return [loaded, limit].filter(Boolean).join(' · ')
}

export function RouterReasoningField({
  config,
  model,
  cachedOptions,
  change,
}: {
  config: ModelConfig
  model?: ModelOption
  cachedOptions?: RouterReasoning[]
  change: (value: RouterReasoning | number) => void
}) {
  const selected = config.routerReasoning ?? defaultRouterReasoning(config.model)
  const supported = model?.routerOptions ?? cachedOptions ?? routerOptions(config.model)
  const budget = typeof selected === 'number'
  const allowBudget = model?.routerBudget || budget
  // A saved preference must stay visible before the user refreshes the remote catalog.
  const choices = !budget && !supported.includes(selected) ? [...supported, selected] : supported
  const max = config.maxTokens - 1
  if (!config.model) return null
  if (choices.length < 2 && !allowBudget)
    return <small>{model ? t('model.reasoning.noOptions') : t('model.reasoning.fetchOptions')}</small>
  return (
    <>
      <div className="ai-interval" style={{ marginTop: 12 }}>
        <label className="field">
          {t('session.reasoning.effort')}
          <select
            value={budget ? 'budget' : selected}
            onChange={(e) =>
              change(
                e.target.value === 'budget'
                  ? Math.min(1024, Math.floor(config.maxTokens / 2))
                  : (e.target.value as RouterReasoning),
              )
            }
          >
            {choices.map((value) => (
              <option key={value} value={value}>
                {reasoningLabels[value]}
              </option>
            ))}
            {allowBudget && <option value="budget">{t('model.reasoning.setTokens')}</option>}
          </select>
        </label>
        {budget ? (
          <NumberField
            label={t('model.reasoning.tokenBudget')}
            value={selected}
            min={1}
            max={max}
            change={change}
          />
        ) : (
          <small>{t('model.reasoning.effortHint')}</small>
        )}
      </div>
      {budget && <small>{t('model.reasoning.budgetHint')}</small>}
      {model && (budget ? !model.routerBudget : !supported.includes(selected)) && (
        <small className="error">{t('model.reasoning.reselect')}</small>
      )}
    </>
  )
}

type Props = {
  focusMemoryOutput?: boolean
  openMemory: () => void
  saved: ConnectedSettings
  draft: ConnectedSettings
  edit: (patch: Partial<ConnectedSettings>) => void
  connect: (id?: string) => void
  registry: Catalogs
}

export function ModelAssignments({
  saved,
  draft,
  edit,
  connect,
  registry,
  focusMemoryOutput,
  openMemory,
}: Props) {
  const route = (s: ConnectedSettings, role: Role) =>
    s.connections.find((item) => item.id === activeModel(s, role).connectionId)!
  const local = (role: Role) => runsLocally(activeModel(draft, role))
  const external = roles.filter((role) => !local(role))
  const scope = consentScope(draft)
  const chat = draft.chat
  const memory = activeModel(draft, 'memory')
  const status = (role: Role) => {
    const item = route(draft, role)
    const id = catalogModelId(activeModel(draft, role))
    return registry.catalogs[item.id]?.options.find((option) => option.id === id)
  }
  const sameServer =
    chat.provider === 'lmstudio' &&
    memory.provider === 'lmstudio' &&
    route(draft, 'chat').id === route(draft, 'memory').id
  const twoModels =
    sameServer &&
    chat.model &&
    memory.model &&
    chat.model !== memory.model &&
    !(status('chat')?.loaded && status('memory')?.loaded)
  const otherLoaded = roles.some((role) => {
    const item = route(draft, role)
    return (
      item.provider === 'lmstudio' &&
      status(role)?.loaded === false &&
      registry.catalogs[item.id]?.options.some((option) => option.loaded)
    )
  })

  function preset(chatLocal: boolean, memoryLocal: boolean) {
    function pick(role: Role, isLocal: boolean) {
      const previous = draft[role]
      const other = draft[role === 'chat' ? 'memory' : 'chat']
      const options = draft.connections.filter((item) => runsLocally(item) === isLocal)
      const item =
        options.find((item) => item.id === previous.connectionId) ??
        options.find((item) => item.id === other.connectionId) ??
        options.find((item) => !needsKey(item)) ??
        options[0]
      if (!item) return
      const next = assign(previous, item)
      if (!next.model && other.connectionId === item.id) next.model = other.model
      return next
    }
    const chat = pick('chat', chatLocal),
      memory = pick('memory', memoryLocal)
    if (!chat || !memory) return connect()
    edit(
      switchAssignment(
        { ...draft, modelCatalog: cacheModels(draft, registry.catalogs) },
        {
          chat,
          memory,
          separate: chatLocal !== memoryLocal || (draft.separate && chat.model !== memory.model),
        },
      ),
    )
  }

  function card(role: Role) {
    const recording = role === 'memory'
    const shared = recording && !draft.separate
    const cfg = activeModel(draft, role)
    const item = route(draft, role)
    const catalog = registry.catalogs[item.id]
    const selected = status(role)
    const info = modelInfo(draft, cfg, selected)
    const levels = modelEffortLevels(cfg, info)
    const thinking = googleThinkingLabel(cfg, info)
    const flex = flexQuote(cfg, info)
    const { maxInput, maxOutput } = limits(info, cfg.maxTokens)
    const setInput = (n: number) => edit(recording ? { memorySize: n } : { contextSize: n })
    const Icon = recording ? BrainCircuit : MessageSquareText
    const change = (patch: Partial<typeof cfg>) => edit({ [role]: { ...cfg, ...patch } })
    const choose = (link: ModelConnection) => edit(switchAssignment(draft, { [role]: assign(cfg, link) }))
    const changeModel = (model: string, source: 'selection' | 'typing') => {
      const next = {
        ...draft,
        modelCatalog: cacheModels(draft, registry.catalogs),
      }
      edit(selectModel(next, role, { model, connectionId: item.id }, source))
    }
    const inputLimit = recording ? draft.memorySize : draft.contextSize
    const fixedTemperature =
      cfg.provider === 'anthropic' ||
      (cfg.provider === 'openai' && /^(?:o\d|gpt-(?:[5-9]|sol))/i.test(cfg.model.trim()))
    const modelInput = 'ai-' + role + '-model'
    const optionList = modelInput + '-options'
    return (
      <section key={role} className="ai-card stack">
        <div className="ai-line">
          <Icon size={18} />
          <h2>{names()[role]}</h2>
          <span className="spacer" />
          <span className={'ai-tag' + (local(role) ? '' : ' external')}>
            {local(role) ? t('model.assignment.local') : t('model.assignment.external')}
          </span>
        </div>
        {recording ? (
          <label className="ai-check">
            <input
              type="checkbox"
              checked={shared}
              onChange={(e) =>
                edit(
                  shareMemory(
                    {
                      ...draft,
                      modelCatalog: cacheModels(draft, registry.catalogs),
                    },
                    e.target.checked,
                  ),
                )
              }
            />
            {t('model.assignment.sameAsChat')}
          </label>
        ) : (
          <small>{t('model.assignment.chatScope')}</small>
        )}
        {shared ? (
          <div className="ai-quiet stack">
            <strong>{item.name}</strong>
            <span>{cfg.model || t('model.assignment.chooseChat')}</span>
            <small>{t('model.assignment.sharedMemoryLimit')}</small>
          </div>
        ) : (
          <>
            <label className="field">
              {t('setup.step.connection')}
              <select
                aria-label={t('setup.connection.providerTitle', names()[role])}
                value={item.id}
                onChange={(e) => choose(draft.connections.find((c) => c.id === e.target.value)!)}
              >
                {draft.connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {needsKey(c) ? t('model.assignment.keyRequiredSuffix') : ''}
                  </option>
                ))}
              </select>
            </label>
            <div className="field">
              <label htmlFor={modelInput}>{t('model.assignment.modelId')}</label>
              <div className="row">
                <input
                  id={modelInput}
                  list={optionList}
                  maxLength={200}
                  value={cfg.model}
                  aria-label={t('model.assignment.roleModelId', names()[role])}
                  onChange={(e) => changeModel(e.target.value, 'typing')}
                  placeholder={t('model.assignment.enterModelId')}
                  spellCheck={false}
                  autoComplete="off"
                />
                <InspectButton item={item} registry={registry} />
              </div>
              {!!catalog?.options.length && (
                <>
                  <datalist id={optionList}>
                    {catalog.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {describe(option)}
                      </option>
                    ))}
                  </datalist>
                  <select
                    aria-label={t('model.assignment.fetchedModels', names()[role])}
                    value={selected?.id ?? ''}
                    onChange={(e) => changeModel(e.target.value, 'selection')}
                  >
                    <option value="">{t('model.assignment.selectFromCount', catalog.options.length)}</option>
                    {catalog.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {[option.id, describe(option)].filter(Boolean).join(' · ')}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
            <div className="ai-line">
              {needsKey(item) ? (
                <button type="button" className="secondary" onClick={() => connect(item.id)}>
                  {t('model.assignment.connectionSettings')}
                </button>
              ) : (
                <small>
                  {(selected && describe(selected)) ||
                    (item.provider === 'lmstudio'
                      ? catalog
                        ? t('model.status.unknownLoadState')
                        : t('model.status.fetchLoadState')
                      : t('model.status.checkTerms'))}
                </small>
              )}
              {catalog?.problem && (
                <span className="error" role="alert">
                  {catalog.problem}
                </span>
              )}
            </div>
          </>
        )}
        {!shared && (flex || info.flex) && (
          <div className="ai-quiet stack">
            <FlexRate quote={flex} checkedAt={info.flex?.checkedAt} />
            {flex && <small>{t('model.status.tierSelection')}</small>}
          </div>
        )}
        {recording && selected?.structured === false && (
          <small className="ai-caution">{t('model.status.structuredOutputUnconfirmed')}</small>
        )}
        <details className="ai-tuning">
          <summary>
            {t('model.generation.inputTokens', count(inputLimit))}
            {flex && t('model.generation.standardRates')}
          </summary>
          <ModelBudget
            info={info}
            local={local(role)}
            input={inputLimit}
            output={cfg.maxTokens}
            change={setInput}
          />
          <div className="ai-numbers">
            <NumberField
              label={t('context.budget.inputLimit')}
              value={inputLimit}
              min={1024}
              max={maxInput ?? Number.MAX_SAFE_INTEGER}
              change={setInput}
            />
            {!shared && (
              <>
                <NumberField
                  id={'ai-' + role + '-output'}
                  label={t('session.output.totalLimit')}
                  value={cfg.maxTokens}
                  min={128}
                  max={maxOutput ?? Number.MAX_SAFE_INTEGER}
                  change={(maxTokens) => change({ maxTokens })}
                />
                {!fixedTemperature && (
                  <NumberField
                    label={t('session.output.temperature')}
                    value={cfg.temperature}
                    min={0}
                    max={2}
                    step={0.01}
                    change={(temperature) => change({ temperature })}
                  />
                )}
              </>
            )}
          </div>
          {!shared && cfg.provider === 'lmstudio' && (
            <label className="ai-check">
              <input
                type="checkbox"
                checked={cfg.disableReasoning ?? false}
                onChange={(e) => change({ disableReasoning: e.target.checked })}
              />
              {t('model.generation.disableReasoning')}
            </label>
          )}
          {!shared && cfg.provider === 'openrouter' && (
            <RouterReasoningField
              config={cfg}
              model={selected}
              cachedOptions={info.routerOptions}
              change={(routerReasoning) => change({ routerReasoning })}
            />
          )}
          {!shared && levels.length > 0 && (
            <div className="ai-interval" style={{ marginTop: 12 }}>
              <label className="field">
                {t('session.reasoning.effort')}
                <select
                  aria-label={t('model.generation.roleEffort', names()[role])}
                  value={levels.find((level) => level === cfg.reasoningEffort) ?? ''}
                  onChange={(e) =>
                    change({
                      reasoningEffort: levels.find((level) => level === e.currentTarget.value),
                    })
                  }
                >
                  <option value="">{t('common.providerDefault')}</option>
                  {levels.map((value) => (
                    <option key={value} value={value}>
                      {reasoningLabels[value]}
                    </option>
                  ))}
                </select>
              </label>
              <small>
                {levels.includes('minimal')
                  ? t('session.reasoning.minimalHint')
                  : t('model.reasoning.effortHint')}
              </small>
            </div>
          )}
          {!shared && <small>{thinking ?? t('model.generation.sharedTokenBudget')}</small>}
          {!recording && (
            <small>
              {t('model.generation.newChatDefaults')}
              {(cfg.provider !== 'google' || levels.length > 0) &&
                t('model.generation.existingChatReasoning')}
            </small>
          )}
        </details>
      </section>
    )
  }

  return (
    <div className="stack pick-workspace">
      <ModelPicker
        saved={saved}
        draft={draft}
        edit={edit}
        connect={connect}
        registry={registry}
        focusMemoryOutput={focusMemoryOutput}
      >
        <div className="ai-line ai-applied">
          <small>{t('model.assignment.currentSettings')}</small>
          {roles.map((role) => (
            <span key={role} className="ai-tag neutral">
              {role === 'chat' ? t('common.chat') : t('common.memory')} · {route(saved, role).name} ·{' '}
              {activeModel(saved, role).model || t('common.unspecified')}
            </span>
          ))}
        </div>
        <div className="ai-presets">
          {presets().map((p) => {
            const missing = [p.chat, p.memory].some(
              (isLocal) => !draft.connections.some((item) => runsLocally(item) === isLocal),
            )
            return (
              <button
                key={p.label}
                type="button"
                aria-pressed={p.chat === local('chat') && p.memory === local('memory')}
                title={missing ? t('model.assignment.addConnectionFirst') : p.label}
                onClick={() => preset(p.chat, p.memory)}
              >
                {p.label}
                {missing && <span aria-label={t('model.assignment.connectionRequired')}>+</span>}
              </button>
            )
          })}
        </div>
        <div className="ai-twins">{roles.map(card)}</div>
      </ModelPicker>
      <div className="stack pick-notices">
        {status('memory')?.structured === false && (
          <div className="ai-caution">{t('model.assignment.memorySchemaWarning')}</div>
        )}
        {roles.some((r) => {
          const m = activeModel(draft, r)
          const cap = limits(modelInfo(draft, m, status(r)), m.maxTokens)
          return (
            m.maxTokens > (cap.maxOutput ?? Infinity) ||
            (r === 'chat' ? draft.contextSize : draft.memorySize) > (cap.maxInput ?? Infinity)
          )
        }) && <div className="ai-caution">{t('model.assignment.exceedsLimits')}</div>}
        {(twoModels || otherLoaded) && (
          <div className="stack ai-caution">
            <div className="ai-line">
              <TriangleAlert size={17} />
              <strong>{t('model.assignment.memoryPressureWarning')}</strong>
            </div>
            <p>{t('model.assignment.switchModelsHint')}</p>
            <div className="ai-line">
              {twoModels && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    edit(
                      shareMemory(
                        {
                          ...draft,
                          modelCatalog: cacheModels(draft, registry.catalogs),
                        },
                        true,
                      ),
                    )
                  }
                >
                  <Layers size={14} />
                  {t('model.assignment.shareChatModel')}
                </button>
              )}
              {draft.interval > 0 && (
                <RouteLink to="settings/memory" className="secondary" activate={openMemory}>
                  {t('globalSettings.memory')}
                </RouteLink>
              )}
            </div>
          </div>
        )}
        <div className="stack ai-exposure">
          <div className="ai-line">
            {external.length ? <CloudUpload size={18} /> : <ShieldCheck size={18} />}
            <strong>{external.length ? t('model.transfer.title') : t('model.transfer.localOnly')}</strong>
            <span className="spacer" />
            <small>{t('model.transfer.noFallback')}</small>
          </div>
          {external.map((role) => {
            const item = route(draft, role)
            return (
              <div key={role} className="ai-destination">
                <strong>
                  {names()[role]} → {item.name} ·{' '}
                  {activeModel(draft, role).model || t('model.transfer.missingModel')}
                </strong>
                <small>
                  {item.baseUrl || t('model.transfer.defaultEndpoint')} ·{' '}
                  {role === 'chat'
                    ? t('model.transfer.chatAndRetry')
                    : t('model.transfer.updateTrigger', intervalLabel(draft.interval))}
                </small>
                <p>{role === 'chat' ? t('model.transfer.chatPayload') : t('model.transfer.memoryPayload')}</p>
              </div>
            )
          })}
          {!!external.length && (
            <>
              {local('memory') && (
                <span className="ai-line">
                  <Info size={15} />
                  {t('model.transfer.localMemoryNotice')}
                </span>
              )}
              <p>{t('model.transfer.providerCosts')}</p>
              {scope && (
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={draft.externalConsent === scope}
                    onChange={(e) =>
                      edit({
                        externalConsent: e.target.checked ? scope : undefined,
                      })
                    }
                  />
                  {t('model.transfer.consent')}
                </label>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
