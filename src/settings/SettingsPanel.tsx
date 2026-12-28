import { t, locale, localizeMessage } from '../i18n/index.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Cable, Check, Coins, RotateCcw } from 'lucide-react'
import {
  defaultPrompts,
  type Library,
  type ModelConnection,
  type Provider,
  type Settings,
} from '../../shared/types.ts'
import {
  assign,
  connectedSettings,
  consentScope,
  mobileKeylessConnection,
  needsStudioReset,
  type ConnectedSettings,
} from '../../shared/models/modelRoutes.ts'
import { routerBudgetIssue } from '../../shared/models/openRouterReasoning.ts'
import { costDisplayError } from '../../shared/models/costDisplay.ts'
import { CostDisplayProvider } from '../shared/ui/CostDisplay.tsx'
import { CostSettings } from './models/CostSettings.tsx'
import { ModelAssignments } from './models/ModelAssignments.tsx'
import { vertexTarget } from '../../shared/models/vertexTarget.ts'
import { needKey } from '../../shared/models/modelChoices.ts'
import { cacheModels, requestBudget } from '../../shared/models/modelCatalog.ts'
import { Connections, newConnection, useCatalogs } from './models/ModelConnections.tsx'
import type { QuickProvider } from './models/ProviderMark.tsx'
import { errorText } from '../shared/api/api.ts'
import { SecurityPanel } from './security/SecurityPanel.tsx'
import { LabsPanel } from './labs/LabsPanel.tsx'
import { ProgramSettings } from '../app/Program.tsx'
import { useSecurity } from './security/Security.tsx'
import { SettingsNavigation, tabs, type SettingsTab } from './SettingsNavigation.tsx'
import { RouteLink } from '../shared/ui/RouteLink.tsx'
import { SettingsTransfer } from './SettingsTransfer.tsx'

type Notice = { error?: string; message?: string }

type Props = {
  library: Pick<Library, 'settings' | 'defaults' | 'settingsRevision'>
  onSave: (settings: Settings, baseRevision?: string) => Promise<void>
  onTabChange: (tab: SettingsTab) => void
  onDirty?: (dirty: boolean) => void
  onSaving?: (saving: boolean) => void
  tab: SettingsTab
  initialProvider?: QuickProvider
  focusMemoryOutput?: boolean
  pending?: boolean
}

const promptFields = () =>
  [
    {
      key: 'platformPrompt',
      label: t('settings.prompts.platformPrompt'),
      hint: t('settings.prompts.platformHint'),
    },
    {
      key: 'memoryPrompt',
      label: t('session.instructions.memoryPrompt'),
      hint: t('settings.prompts.memoryHint'),
    },
    {
      key: 'relationPrompt',
      label: t('session.instructions.relationshipPrompt'),
      hint: t('settings.prompts.relationshipsHint'),
    },
  ] as const

function PromptFields({ draft, edit }: { draft: Settings; edit: (patch: Partial<Settings>) => void }) {
  const [index, choose] = useState(0)
  const { key, label, hint } = promptFields()[index]
  return (
    <>
      <div className="ai-presets">
        {promptFields().map((entry, i) => (
          <button key={entry.key} type="button" aria-pressed={index === i} onClick={() => choose(i)}>
            {
              [
                t('settings.prompts.platform'),
                t('settings.prompts.memory'),
                t('settings.prompts.relationships'),
              ][i]
            }
          </button>
        ))}
      </div>
      <div className="stack ai-prompt">
        <div className="row">
          <h2>{label}</h2>
          <span className="spacer" />
          <button
            className="secondary"
            type="button"
            disabled={draft[key] === defaultPrompts[key]}
            onClick={() => edit({ [key]: defaultPrompts[key] })}
          >
            <RotateCcw size={14} />
            {t('settings.prompts.restoreDefaults')}
          </button>
        </div>
        <p className="hint">
          {hint} {index !== 0 && t('settings.prompts.roomOverrideHint')}
        </p>
        <textarea
          key={key}
          aria-label={label}
          value={draft[key]}
          rows={15}
          maxLength={30000}
          onChange={(event) => edit({ [key]: event.target.value })}
        />
        <div className="ai-line">
          <small>
            {t('settings.prompts.namePlaceholders')}
            {index !== 0 && t('settings.prompts.lengthPlaceholder')}
          </small>
          <span className="spacer" />
          <small>{t('settings.prompts.characterCount', draft[key].length.toLocaleString(locale()))}</small>
        </div>
        <p className="hint">
          {t('settings.prompts.blankHint')}
          {index !== 0 && t('settings.prompts.combinedRequestHint')}
        </p>
      </div>
    </>
  )
}

export function SettingsPanel({
  library,
  onSave,
  onTabChange,
  onDirty,
  onSaving,
  tab: requestedTab,
  initialProvider,
  focusMemoryOutput,
  pending = false,
}: Props) {
  const security = useSecurity()
  const remote = !!security.status.remote
  const tab = remote && requestedTab === 'security' ? 'models' : requestedTab
  const saved = { ...connectedSettings(library.settings), baseRevision: library.settingsRevision }
  const canAdd = (provider: Provider) => !remote || ['lmstudio', 'strata', 'custom'].includes(provider)
  // A draft must not be able to change the credentials of a saved connection.
  function canEdit(id: string) {
    const previous = saved.connections.find((item) => item.id === id)
    return !remote || !previous || mobileKeylessConnection(previous)
  }
  const canInspect = (item: ModelConnection) => !remote || !canEdit(item.id) || mobileKeylessConnection(item)
  const [landing] = useState(() => {
    if (!initialProvider || tab !== 'connections') return
    const item = saved.connections.find((item) => item.provider === initialProvider)
    if (item) return { id: item.id }
    if (!canAdd(initialProvider)) return { id: '', error: t('connection.validation.registerOnPc') }
    if (saved.connections.length >= 100)
      return {
        id: '',
        error: t('connection.validation.maxConnections'),
      }
    const extra = newConnection(initialProvider, saved.connections, library.defaults)
    return { id: extra.id, extra }
  })
  const [edits, setEdits] = useState<typeof saved | undefined>(
    landing?.extra ? { ...saved, connections: [...saved.connections, landing.extra] } : undefined,
  )
  const [saving, setSaving] = useState(false)
  // Navigation can come from browser history as well as the rail. Keep a validation
  // message with its destination while sharing the editable draft across sections.
  const [notice, report] = useState<(Notice & { tab: SettingsTab }) | undefined>(
    landing?.error ? { tab, error: landing.error } : undefined,
  )
  const { error, message } = notice?.tab === tab ? notice : {}
  const [connection, open] = useState(landing?.id ?? '')
  const viewport = useRef<HTMLDivElement>(null)
  const draft = edits ?? saved
  const stale = draft.baseRevision !== library.settingsRevision
  const registry = useCatalogs(canInspect, draft, () => {
    setEdits((previous) => previous ?? saved)
    report(undefined)
  })
  const { loadingPrices } = registry
  const partialPrices = Object.values(registry.catalogs).some((c) => c.partial)
  const applyHint = Object.values(registry.catalogs).some((c) => c.reference)
    ? t(
        'settings.save.nextRequestHint',
        tab === 'models' ? t('settings.save.applyLabel') : t('settings.save.saveLabel'),
      )
    : t('settings.save.appliesToAllChats')
  const costChanged = draft.costDisplay !== saved.costDisplay
  const costIssue = localizeMessage(costDisplayError(draft.costDisplay))
  const scope = consentScope(draft)
  const needsConsent = !!scope && scope !== draft.externalConsent
  const dirty = !!edits
  useLayoutEffect(() => onDirty?.(dirty), [onDirty, dirty])
  useLayoutEffect(() => onSaving?.(saving), [onSaving, saving])
  useEffect(() => {
    viewport.current?.scrollTo(0, 0)
    viewport.current?.parentElement
      ?.querySelector('.ai-rail [aria-current]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [tab])
  useEffect(() => {
    if (connection && tab === 'connections')
      document.getElementById('connection-' + connection)?.scrollIntoView({ block: 'nearest' })
  }, [connection, tab])
  useEffect(() => {
    if (tab === 'models' && error && error === costIssue)
      viewport.current?.querySelector('.ai-cost')?.scrollIntoView({ block: 'center' })
  }, [tab, error, costIssue])

  function go(next: SettingsTab, feedback?: Notice) {
    if (saving || security.busy || (next === tab && !feedback)) return
    report(feedback ? { tab: next, ...feedback } : undefined)
    if (next !== tab) onTabChange(next)
  }

  function edit(patch: Partial<ConnectedSettings>) {
    report(undefined)
    const next = { ...draft, ...patch }
    if (consentScope(next) !== scope) delete next.externalConsent
    setEdits(next)
  }
  function add(provider: Provider) {
    if (!canAdd(provider)) return
    const item = newConnection(provider, draft.connections, library.defaults)
    edit({ connections: [...draft.connections, item] })
    open(item.id)
  }
  function update(item: ModelConnection) {
    if (!canEdit(item.id) || !canAdd(item.provider)) return
    const previous = draft.connections.find((entry) => entry.id === item.id)!
    if (
      previous.apiKey !== item.apiKey ||
      previous.baseUrl !== item.baseUrl ||
      previous.provider !== item.provider
    )
      registry.reset(item.id)
    edit({
      connections: draft.connections.map((entry) => (entry.id === item.id ? item : entry)),
      ...((item.provider !== previous.provider || item.baseUrl !== previous.baseUrl) && {
        modelFavorites: draft.modelFavorites?.filter((ref) => ref.connectionId !== item.id),
        modelCatalog: draft.modelCatalog?.filter((ref) => ref.connectionId !== item.id),
        modelBudgets: draft.modelBudgets?.filter((ref) => ref.connectionId !== item.id),
        recentModels: draft.recentModels?.filter((ref) => ref.connectionId !== item.id),
      }),
      ...(draft.chat.connectionId === item.id && { chat: assign(draft.chat, item) }),
      ...(draft.memory.connectionId === item.id && { memory: assign(draft.memory, item) }),
    })
  }
  function remove(item: ModelConnection) {
    if (!canEdit(item.id)) return
    const warning = remote ? '' : t('connection.removal.keyDeletionWarning')
    if (!confirm(t('connection.removal.confirm', item.name, warning))) return
    registry.reset(item.id)
    const connections = draft.connections.filter((entry) => entry.id !== item.id)
    edit({
      connections,
      ...(draft.memory.connectionId === item.id && { memory: assign(draft.memory, connections[0]) }),
    })
    open('')
  }

  async function save() {
    if (saving || loadingPrices || stale) return
    if (costIssue) {
      go('models', { error: costIssue })
      return
    }
    const budgetIssue = routerBudgetIssue(draft)
    if (budgetIssue) {
      go('models', {
        error: t(
          'usage.invalidReasoningBudget',
          budgetIssue.role === 'chat' ? t('common.chat') : t('common.memoryAndRelationships'),
        ),
      })
      return
    }
    const names = new Set<string>()
    for (const item of draft.connections) {
      const name = item.name.trim()
      if (!canInspect(item)) {
        go('connections', { error: t('connection.validation.authRequiresPc') })
        open(item.id)
        return
      }
      if (needsStudioReset(item)) {
        go('connections', {
          error: t('connection.validation.resetStudioUrl'),
        })
        open(item.id)
        return
      }
      if (item.provider === 'vertex' && !vertexTarget(item.baseUrl)) {
        go('connections', { error: t('common.invalidVertexProject') })
        open(item.id)
        return
      }
      if (!name || names.has(name) || (item.provider === 'custom' && !item.baseUrl.trim())) {
        go('connections', {
          error: !name
            ? t('connection.validation.missingName')
            : names.has(name)
              ? t('connection.validation.duplicateName')
              : t('common.missingCompatibleEndpoint'),
        })
        open(item.id)
        return
      }
      names.add(name)
    }
    const needsSetup = needKey(draft)
    if (
      needsSetup &&
      (draft.chat.model !== saved.chat.model ||
        draft.memory.model !== saved.memory.model ||
        scope !== consentScope(saved))
    ) {
      go('connections', {
        error: remote
          ? t('connection.validation.checkCredentialsOnPc', needsSetup.name)
          : t('connection.validation.checkCredentials', needsSetup.name),
      })
      open(needsSetup.id)
      return
    }
    if (needsConsent && (tab === 'models' || scope !== consentScope(saved))) {
      go('models', { error: t('settings.validation.consentRequired') })
      return
    }
    report(undefined)
    setSaving(true)
    try {
      // A vault edit in another tab may have changed the primary persona.
      // Managed model slots never need their own copy of a new key on the wire.
      const modelCatalog = cacheModels(draft, registry.catalogs)
      for (const role of ['chat', 'memory'] as const) {
        const budget = requestBudget({ ...draft, modelCatalog }, role)
        if (budget.input < (role === 'chat' ? draft.contextSize : draft.memorySize))
          throw Error(
            t(
              'settings.validation.inputLimitExceeded',
              role === 'chat' ? t('common.chat') : t('common.memory'),
              budget.input.toLocaleString(locale()),
            ),
          )
      }
      const { baseRevision, ...values } = draft
      await onSave(
        {
          ...values,
          modelCatalog,
          userName: library.settings.userName,
          persona: library.settings.persona,
          chat: { ...draft.chat, apiKey: '' },
          memory: { ...draft.memory, apiKey: '' },
        },
        baseRevision,
      )
      setEdits(undefined)
      report({
        tab,
        message: costChanged ? t('settings.save.displayUpdated') : t('settings.save.settingsSaved'),
      })
    } catch (e) {
      report({ tab, error: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="ai-settings">
      <SettingsNavigation
        tab={tab}
        go={go}
        busy={saving || security.busy}
        demo={!!security.status.demo}
        remote={remote}
      />
      <div className="ai-content" ref={viewport}>
        {tab === 'program' ? (
          <ProgramSettings />
        ) : tab === 'security' ? (
          <SecurityPanel dirty={dirty} pending={pending} connections={() => go('connections')} />
        ) : (
          <form
            className="ai-page"
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <fieldset disabled={saving} className="stack ai-layout">
              <div className="ai-line ai-title">
                <h1>{tabs[tab][0]}</h1>
                <span className="spacer" />
                {tab === 'models' && (
                  <>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        const panel = viewport.current?.querySelector('.ai-cost')
                        panel?.scrollIntoView({ block: 'center' })
                        panel?.querySelector('select')?.focus({ preventScroll: true })
                      }}
                    >
                      <Coins size={16} />
                      {t('settings.cost.title')}
                    </button>
                    <RouteLink
                      to="settings/connections"
                      className="secondary"
                      disabled={saving || security.busy}
                      activate={() => go('connections')}
                    >
                      <Cable size={16} />
                      {t('settings.navigation.connections')}
                    </RouteLink>
                  </>
                )}
                {tab === 'connections' && (
                  <RouteLink
                    to="settings/models"
                    className="secondary"
                    disabled={saving || security.busy}
                    activate={() => go('models')}
                  >
                    {t('settings.navigation.models')}
                    <ArrowRight size={16} />
                  </RouteLink>
                )}
              </div>
              {tab === 'models' ? (
                <CostDisplayProvider value={draft.costDisplay}>
                  <div className="settings-scope-note">
                    <strong>{t('scope.newRoom')}</strong>
                    <span>{t('scope.modelDefaultsHint')}</span>
                    <strong>{t('scope.shared')}</strong>
                    <span>{t('scope.sharedSettings')}</span>
                  </div>
                  <SettingsTransfer
                    scope="global"
                    settings={draft}
                    catalogs={registry.catalogs}
                    edit={edit}
                    disabled={saving || loadingPrices}
                  />
                  <ModelAssignments
                    {...{ saved, draft, edit, registry }}
                    focusMemoryOutput={focusMemoryOutput}
                    connect={(id) => {
                      go('connections', id ? undefined : { message: t('settings.save.connectionRequired') })
                      open(id ?? '')
                    }}
                  />
                  <CostSettings value={draft.costDisplay} change={(costDisplay) => edit({ costDisplay })} />
                </CostDisplayProvider>
              ) : tab === 'connections' ? (
                <Connections
                  draft={draft}
                  active={connection}
                  defaults={library.defaults}
                  {...{ open, add, update, remove, registry, canAdd, canEdit }}
                />
              ) : tab === 'labs' ? (
                <LabsPanel draft={draft} edit={edit} />
              ) : (
                <PromptFields draft={draft} edit={edit} />
              )}
            </fieldset>
            <div className="ai-footer">
              {stale ? (
                <p className="error" role="alert">
                  {t('settings.save.draftRetained')}
                  <a href={'#settings/' + tab} target="_blank" rel="noopener noreferrer">
                    {t('settings.save.viewLatest')}
                  </a>
                </p>
              ) : error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : tab === 'models' && needsConsent ? (
                <button
                  type="button"
                  className="pick-consent"
                  onClick={() => {
                    const panel = viewport.current?.querySelector('.ai-exposure')
                    panel?.scrollIntoView({ block: 'center' })
                    panel?.querySelector('input')?.focus({ preventScroll: true })
                  }}
                >
                  {t('settings.save.reviewAndConsent')}
                  <ArrowRight size={15} />
                </button>
              ) : message ? (
                <span className="hint" role="status">
                  {message}
                </span>
              ) : (
                <small>
                  {loadingPrices
                    ? t('settings.save.refreshingModels')
                    : partialPrices
                      ? t('settings.save.flexFallback')
                      : costChanged
                        ? t('settings.save.previousReceiptsHint')
                        : edits
                          ? applyHint
                          : t('settings.save.activeJobsHint')}
                </small>
              )}
              <span className="spacer" />
              <button
                className="secondary"
                type="button"
                disabled={!edits || saving}
                onClick={() => {
                  if (stale && !confirm(t('settings.save.confirmReload'))) return
                  report(undefined)
                  for (const item of draft.connections) registry.reset(item.id)
                  setEdits(undefined)
                  open('')
                }}
              >
                {stale ? t('settings.save.reloadLatest') : t('settings.save.revert')}
              </button>
              <button
                className="primary"
                type="submit"
                disabled={saving || stale || loadingPrices || !edits || (tab === 'models' && needsConsent)}
              >
                <Check size={16} />
                {saving
                  ? t('common.saving')
                  : tab === 'models'
                    ? t('settings.save.applySettings')
                    : t('common.save')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
