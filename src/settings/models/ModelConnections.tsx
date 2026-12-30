import { localizeMessage, providerName, t } from '../../i18n/index.ts'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Cloud, ExternalLink, KeyRound, Monitor, Plus, RefreshCw, Trash2 } from 'lucide-react'
import {
  keyMask,
  providers,
  type ModelConnection,
  type ModelOption,
  type Provider,
} from '../../../shared/types.ts'
import {
  activeModel,
  needsStudioReset,
  runsLocally,
  type ConnectedSettings,
} from '../../../shared/models/modelRoutes.ts'
import { localFetch, request, errorText } from '../../shared/api/api.ts'
import { useSecurity } from '../security/Security.tsx'
import { keyRequired } from '../../../shared/models/modelChoices.ts'
import { retainCatalogInfo } from '../../../shared/models/modelCatalog.ts'
import { featureProvider, referenceProvider, type ReferenceStatus } from '../../../shared/models/reference.ts'
import { flexProvider } from '../../../shared/models/serviceTier.ts'
import { vertexUrl, vertexTarget } from '../../../shared/models/vertexTarget.ts'
import { isProvider, ProviderMark, quickProviders } from './ProviderMark.tsx'
import { errorFeedback, useFeedback } from '../feedback.ts'

export type Catalog = {
  options: ModelOption[]
  loading?: boolean
  problem?: string
  reviewed?: string[]
  partial?: boolean
  reference?: ReferenceStatus
}
export const needsKey = keyRequired

export function newConnection(
  provider: Provider,
  connections: ModelConnection[],
  defaults: Record<Provider, string>,
): ModelConnection {
  const base = providers[provider]
  const names = new Set(connections.map((item) => item.name))
  let name = base
  for (let i = 2; names.has(name); i++) name = base + ' ' + i
  return { id: crypto.randomUUID(), provider, baseUrl: defaults[provider], name, apiKey: '' }
}

export function useCatalogs(
  canInspect: (item: ModelConnection) => boolean,
  draft: ConnectedSettings,
  refreshed: (features?: ReferenceStatus['features']) => void,
) {
  const [catalogs, set] = useState<Record<string, Catalog>>({})
  const pending = useRef(new Map<string, AbortController>())
  useEffect(() => () => pending.current.forEach((item) => item.abort()), [])
  function reset(id: string) {
    pending.current.get(id)?.abort()
    set((previous) => {
      const next = { ...previous }
      delete next[id]
      return next
    })
  }
  function selected(id: string) {
    return [
      ...new Set(
        [draft.chat, activeModel(draft, 'memory')]
          .filter((m) => m.connectionId === id && m.model)
          .map((m) => m.model),
      ),
    ]
  }
  // Only follow up for models actually selected from an inspected OpenRouter list.
  // The public bulk index covers a subset of endpoints.
  useEffect(() => {
    for (const c of draft.connections) {
      const result = catalogs[c.id]
      if (
        c.provider !== 'openrouter' ||
        !result ||
        result.loading ||
        result.problem ||
        pending.current.has(c.id)
      )
        continue
      const ids = selected(c.id).filter(
        (id) => !result.reviewed?.includes(id) && result.options.some((o) => o.id === id),
      )
      if (ids.length) void inspect(c, ids)
    }
  }, [draft, catalogs])
  async function inspect(connection: ModelConnection, detail?: string[]) {
    if (!canInspect(connection)) return
    const { id, provider, baseUrl, apiKey } = connection
    const put = (result: Catalog) => set((previous) => ({ ...previous, [id]: result }))
    pending.current.get(id)?.abort()
    const controller = new AbortController()
    pending.current.set(id, controller)
    const prior = catalogs[id]
    const previous = prior?.options ?? []
    put({ loading: true, options: previous })
    try {
      const response = await localFetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          inspect: true,
          focus: detail ?? (provider === 'openrouter' ? selected(id) : []),
          detail: !!detail,
          slot: 'chat',
          config: {
            connectionId: id,
            provider,
            baseUrl,
            apiKey,
            model: '',
            temperature: 0.2,
            maxTokens: 512,
          },
        }),
      })
      const data = await response.json()
      if (!response.ok) {
        const message = typeof data?.error === 'string' && localizeMessage(data.error)
        throw Error(message || t('model.catalog.fetchFailed'))
      }
      if (!Array.isArray(data?.options)) throw Error(t('model.catalog.unreadable'))
      if (controller.signal.aborted) return
      const options: ModelOption[] = data.options
      const reference: ReferenceStatus | undefined = detail
        ? prior?.reference
        : featureProvider(connection)
          ? data.reference
          : undefined
      if (detail) {
        const latest = new Map(options.map((o) => [o.id, o.info?.flex]))
        put({
          options: previous.map((o) => {
            const flex = latest.get(o.id)
            return flex ? { ...o, info: { ...o.info, flex } } : o
          }),
          reviewed: [...(prior?.reviewed ?? []), ...detail],
          partial: prior?.partial || data.partial,
          reference,
        })
      } else {
        const old = new Map(previous.map((o) => [o.id, o.info]))
        for (const o of options) {
          const prior = old.get(o.id)
          if (prior) o.info = retainCatalogInfo(connection, o.info ?? {}, prior)
        }
        put({ options, reviewed: data.reviewed, partial: data.partial, reference })
      }
      if (
        (!detail && reference?.features) ||
        (flexProvider(connection) && options.some((o) => o.info?.flex || o.info?.thinking !== undefined)) ||
        (referenceProvider(connection) && options.some((o) => o.info?.reference))
      )
        refreshed(reference?.features)
      return options
    } catch (e) {
      if (!controller.signal.aborted)
        put(
          detail
            ? {
                options: previous,
                reviewed: [...(prior?.reviewed ?? []), ...detail],
                partial: true,
                reference: prior?.reference,
              }
            : { options: previous, problem: errorText(e) },
        )
    } finally {
      if (pending.current.get(id) === controller) pending.current.delete(id)
    }
  }
  const loadingPrices = draft.connections.some(
    (c) => catalogs[c.id]?.loading && (flexProvider(c) || referenceProvider(c)),
  )
  return { catalogs, reset, inspect, canInspect, loadingPrices }
}
export type Catalogs = ReturnType<typeof useCatalogs>

export function CatalogReference({ status, name }: { status?: ReferenceStatus; name?: string }) {
  if (!status) return null
  const source = {
    remote: t('model.catalog.remote'),
    saved: t('model.catalog.saved'),
    builtin: t('model.catalog.bundled'),
  }
  return (
    <small className="hint" role="status">
      {name && name + ' · '}
      {t('model.catalog.revision', source[status.source], status.asOf, status.revision)}
    </small>
  )
}

export function InspectButton({ item, registry }: { item: ModelConnection; registry: Catalogs }) {
  const busy = registry.catalogs[item.id]?.loading
  return (
    <button
      type="button"
      className="secondary"
      disabled={
        busy ||
        !!needsKey(item) ||
        !registry.canInspect(item) ||
        (['custom', 'vertex'].includes(item.provider) && !item.baseUrl)
      }
      onClick={() => registry.inspect(item)}
    >
      <RefreshCw size={14} />
      {busy ? t('usage.fetchingBalance') : t('model.catalog.fetch')}
    </button>
  )
}

export function OpenRouterApproval({ id, accept }: { id: string; accept: (receipt: string) => void }) {
  const { status } = useSecurity()
  const [pending, setPending] = useState<{ url: string; receipt: string }>()
  const [limit, setLimit] = useState('')
  const [expiration, setExpiration] = useState('')
  const [error, setError] = useFeedback()
  const [starting, setStarting] = useState(false)
  const acceptLatest = useRef(accept)
  acceptLatest.current = accept
  function cancel(receipt: string) {
    void request('openrouter/status', { receipt, cancel: true }).catch(() => {})
  }
  useEffect(() => {
    if (!pending) return
    const { receipt } = pending
    let active = true
    let accepted = false
    let timer: number
    async function poll() {
      try {
        const result = await request<{ status: string }>('openrouter/status', { receipt })
        if (!active) return
        if (result.status === 'ready') {
          accepted = true
          acceptLatest.current(receipt)
          setPending(undefined)
          return
        }
        if (['failed', 'expired'].includes(result.status)) throw Error()
        timer = window.setTimeout(poll, 1300)
      } catch {
        if (!active) return
        setPending(undefined)
        setError('connection.approval.failed')
      }
    }
    timer = window.setTimeout(poll, 1200)
    return () => {
      active = false
      window.clearTimeout(timer)
      if (!accepted) cancel(receipt)
    }
  }, [pending])
  async function start() {
    const amount = limit.trim()
    if (amount && (!/^\d{1,6}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0)) {
      setError('connection.approval.invalidLimit')
      return
    }
    setError('')
    setStarting(true)
    const tab = window.open('about:blank', '_blank')
    if (tab) tab.opener = null
    try {
      const response = await request<{ url: string; receipt: string }>('openrouter/authorize', {
        connectionId: id,
        ...(amount && { limit: Number(amount) }),
        ...(expiration && { expiration }),
      })
      if (new URL(response.url).origin !== 'https://openrouter.ai')
        throw Error(t('connection.approval.invalidUrl'))
      setPending(response)
      tab?.location.replace(response.url)
    } catch (e) {
      tab?.close()
      setError(errorFeedback(e))
    } finally {
      setStarting(false)
    }
  }
  return (
    <div className="ai-approval">
      <details className="secure-limits">
        <summary>{t('connection.approval.optionalLimits')}</summary>
        <div className="fields">
          <label className="field">
            {t('connection.approval.spendingLimit')}
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              maxLength={9}
              value={limit}
              placeholder={t('connection.approval.limitExample')}
              disabled={starting || !!pending}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault()
              }}
              onChange={(e) => {
                setLimit(e.target.value)
                setError('')
              }}
            />
          </label>
          <label className="field">
            {t('connection.approval.expiration')}
            <select
              value={expiration}
              disabled={starting || !!pending}
              onChange={(e) => setExpiration(e.target.value)}
            >
              <option value="">{t('connection.approval.useDefault')}</option>
              <option value="1-hour">{t('connection.expiry.hour')}</option>
              <option value="1-day">{t('connection.expiry.day')}</option>
              <option value="7-days">{t('connection.expiry.week')}</option>
              <option value="30-days">{t('connection.expiry.thirtyDays')}</option>
              <option value="90-days">{t('connection.expiry.ninetyDays')}</option>
              <option value="180-days">{t('connection.expiry.oneHundredEightyDays')}</option>
              <option value="1-year">{t('connection.expiry.year')}</option>
              <option value="never">{t('connection.expiry.never')}</option>
            </select>
          </label>
        </div>
        <small>{t('connection.approval.limitsHint')}</small>
      </details>
      <div className="ai-line">
        {pending ? (
          <>
            <a href={pending.url} target="_blank" rel="noreferrer">
              {t('connection.approval.openApprovalPage')}
              <ExternalLink size={13} />
            </a>
            <button type="button" className="secondary" onClick={() => setPending(undefined)}>
              {t('connection.approval.cancel')}
            </button>
            <span role="status">{t('connection.approval.waiting')}</span>
          </>
        ) : (
          <button type="button" disabled={starting || status.demo} className="secondary" onClick={start}>
            <ExternalLink size={14} />
            {t('connection.approval.authorizeInBrowser')}
          </button>
        )}
        <small>{t('connection.approval.manualKeyHint')}</small>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function VertexFields({ value, change }: { value: string; change: (url: string) => void }) {
  const initial = vertexTarget(value)
  const [project, setProject] = useState(initial?.project ?? '')
  const [location, setLocation] = useState(initial?.location ?? 'global')
  return (
    <>
      <div className="fields">
        <label className="field">
          {t('connection.vertex.projectId')}
          <input
            required
            autoComplete="off"
            spellCheck={false}
            value={project}
            maxLength={30}
            placeholder="my-project-id"
            onChange={(e) => {
              const p = e.target.value.trim()
              setProject(p)
              change(vertexUrl(p, location))
            }}
          />
        </label>
        <label className="field">
          {t('connection.vertex.location')}
          <input
            required
            autoComplete="off"
            spellCheck={false}
            value={location}
            maxLength={45}
            placeholder={t('connection.vertex.locationExample')}
            onChange={(e) => {
              const l = e.target.value.trim()
              setLocation(l)
              change(vertexUrl(project, l))
            }}
          />
        </label>
      </div>
      {project && !vertexTarget(value) && <div className="error">{t('connection.vertex.invalidTarget')}</div>}
      <small>
        {t('connection.vertex.adcSetup')}
        <code>gcloud auth application-default login</code>
        {t('connection.vertex.signInHint')}
      </small>
    </>
  )
}

type Props = {
  draft: ConnectedSettings
  active: string
  open: (id: string) => void
  add: (provider: Provider) => void
  update: (connection: ModelConnection) => void
  remove: (connection: ModelConnection) => void
  registry: Catalogs
  defaults: Record<Provider, string>
  canAdd: (provider: Provider) => boolean
  canEdit: (id: string) => boolean
}

export function Connections({
  draft,
  active,
  open,
  add,
  update,
  remove,
  registry,
  defaults,
  canAdd,
  canEdit,
}: Props) {
  const [provider, choose] = useState<Provider>('custom')
  const { status: security } = useSecurity()
  const choices = Object.keys(providers).filter(isProvider).filter(canAdd)
  const keyHint = security.remote
    ? t('connection.storage.mobileRestriction')
    : security.rememberKeys
      ? security.mode === 'windows'
        ? t('connection.storage.windows')
        : t('connection.storage.password')
      : t('connection.storage.sessionOnly')
  return (
    <>
      <p className="hint">{t('connection.editor.privacyHint', keyHint)}</p>
      <div className="pick-presets">
        {quickProviders.map(({ id: p, name, hint }) => {
          const existing = draft.connections.find((c) => c.provider === p)
          if (!existing && !canAdd(p)) return null
          return (
            <button
              key={p}
              type="button"
              disabled={!existing && draft.connections.length >= 100}
              onClick={() => (existing ? open(existing.id) : add(p))}
            >
              <ProviderMark provider={p} />
              <span>
                {name}
                <small>{existing ? t('connection.editor.openSaved') : hint}</small>
              </span>
              {existing ? <ChevronDown size={15} /> : <Plus size={15} />}
            </button>
          )
        })}
      </div>
      <div className="ai-add ai-line">
        <select
          value={provider}
          onChange={(event) => {
            if (isProvider(event.target.value)) choose(event.target.value)
          }}
          aria-label={t('connection.editor.newProvider')}
        >
          {choices.map((id) => (
            <option key={id} value={id}>
              {providerName(id)}
            </option>
          ))}
        </select>
        <button
          className="secondary"
          type="button"
          disabled={draft.connections.length >= 100}
          onClick={() => add(provider)}
        >
          <Plus size={16} />
          {t('connection.editor.add')}
        </button>
      </div>
      <section className="ai-rows">
        {draft.connections.map((item) => {
          const editable = canEdit(item.id)
          const used = [draft.chat, activeModel(draft, 'memory')].some((cfg) => cfg.connectionId === item.id)
          const local = runsLocally(item)
          const Icon = local ? Monitor : Cloud
          const show = active === item.id
          const result = registry.catalogs[item.id]
          const masked = item.apiKey === keyMask
          const approved = item.provider === 'openrouter' && item.apiKey.startsWith('oauth:')
          const studio = item.provider === 'google'
          const resetStudio = needsStudioReset(item)
          const fixedAddress = studio || item.provider === 'openrouter'
          const optional = ['custom', 'lmstudio', 'strata', 'vertex'].includes(item.provider)
          const status = result?.loading
            ? t('usage.fetchingBalance')
            : resetStudio || result?.problem
              ? t('session.shortcuts.checkRequired')
              : needsKey(item)
                ? t('connection.editor.keyRequired')
                : result
                  ? t('connection.editor.check')
                  : item.apiKey
                    ? t('connection.editor.registerKey')
                    : t('common.unknown')
          const setKey = (apiKey: string) => update({ ...item, apiKey, requiresKey: !!apiKey })
          const changeProvider = (provider: Provider, baseUrl = defaults[provider]) => {
            const name = item.name === providers[item.provider] ? providers[provider] : item.name
            update({ ...item, name, provider, baseUrl, apiKey: '', requiresKey: false })
          }
          return (
            <div className="ai-entry" id={'connection-' + item.id} key={item.id}>
              <button
                type="button"
                className="ai-entry-title"
                aria-expanded={show}
                onClick={() => open(show ? '' : item.id)}
              >
                <span className="ai-icon">
                  <Icon size={19} />
                </span>
                <span className="ai-clip">
                  <strong>{item.name || providerName(item.provider)}</strong>
                  <small>
                    {providerName(item.provider)} ·{' '}
                    {item.baseUrl || defaults[item.provider] || t('connection.editor.missingAddress')}
                  </small>
                </span>
                {used && <span className="ai-tag">{t('connection.editor.assigned')}</span>}
                <span className={'ai-tag ' + (result && !result.problem && !result.loading ? '' : 'neutral')}>
                  {status}
                </span>
                <ChevronDown size={16} />
              </button>
              {show && (
                <div className="stack ai-details">
                  {editable ? (
                    <>
                      <div className="fields">
                        <label className="field">
                          {t('connection.editor.name')}
                          <input
                            required
                            maxLength={100}
                            value={item.name}
                            onChange={(e) => update({ ...item, name: e.target.value })}
                          />
                        </label>
                        <label className="field">
                          {t('connection.editor.provider')}
                          <select
                            value={item.provider}
                            onChange={(e) => {
                              if (isProvider(e.target.value)) changeProvider(e.target.value)
                            }}
                          >
                            {choices.map((id) => (
                              <option key={id} value={id}>
                                {providerName(id)}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      {item.provider === 'vertex' ? (
                        <VertexFields value={item.baseUrl} change={(url) => changeProvider('vertex', url)} />
                      ) : (
                        <label className="field">
                          {t('connection.editor.baseUrl')}
                          <input
                            type="url"
                            maxLength={2048}
                            spellCheck={false}
                            autoComplete="off"
                            placeholder={
                              defaults[item.provider] ||
                              (security.remote ? 'http://127.0.0.1:1234/v1' : 'https://example.com/v1')
                            }
                            required={item.provider === 'custom'}
                            readOnly={fixedAddress}
                            value={item.baseUrl || (fixedAddress ? defaults[item.provider] : '')}
                            onChange={(e) => changeProvider(item.provider, e.target.value)}
                          />
                        </label>
                      )}
                      {security.remote && !registry.canInspect(item) && (
                        <small role="alert" className="error">
                          {t('connection.validation.authRequiresPc')}
                        </small>
                      )}
                    </>
                  ) : (
                    <small>{t('connection.editor.pcOnly')}</small>
                  )}
                  {!security.remote && (
                    <>
                      {item.provider === 'openrouter' && <OpenRouterApproval id={item.id} accept={setKey} />}
                      {resetStudio && (
                        <div className="ai-line ai-caution" role="alert">
                          {t('connection.editor.invalidLegacyUrl')}
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => changeProvider('google')}
                          >
                            {t('connection.editor.useOfficialUrl')}
                          </button>
                        </div>
                      )}
                      <div className="field">
                        <div className="ai-line">
                          <label htmlFor={'key-' + item.id}>
                            <KeyRound size={13} />{' '}
                            {item.provider === 'vertex'
                              ? t('connection.credentials.googleToken')
                              : studio
                                ? t('setup.service.geminiKey')
                                : t('connection.credentials.apiKey')}
                            {optional ? t('connection.credentials.optional') : ''}
                          </label>
                          {studio && !resetStudio && (
                            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
                              {t('setup.connection.createGoogleKey')}
                              <ExternalLink size={13} />
                            </a>
                          )}
                        </div>
                        <div className="row">
                          <input
                            type="password"
                            id={'key-' + item.id}
                            disabled={resetStudio}
                            maxLength={8192}
                            autoComplete="new-password"
                            spellCheck={false}
                            value={masked || approved ? '' : item.apiKey}
                            onChange={(e) => setKey(studio ? e.target.value.trim() : e.target.value)}
                            placeholder={
                              approved
                                ? t('connection.credentials.approved')
                                : masked
                                  ? t('connection.credentials.keepSaved')
                                  : item.provider === 'vertex'
                                    ? t('connection.credentials.adcHint')
                                    : t('connection.credentials.enterKey')
                            }
                          />
                          {(item.apiKey || item.requiresKey) && (
                            <button type="button" className="secondary" onClick={() => setKey('')}>
                              {t('connection.credentials.clearKey')}
                            </button>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                  <div className="ai-line">
                    {!resetStudio && <InspectButton item={item} registry={registry} />}
                    {result && !result.problem && !result.loading && (
                      <small role="status">{t('connection.editor.modelCount', result.options.length)}</small>
                    )}
                    <span className="spacer" />
                    {editable && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={used}
                        onClick={() => remove(item)}
                      >
                        <Trash2 size={15} />
                        {t('connection.editor.remove')}
                      </button>
                    )}
                  </div>
                  <CatalogReference status={result?.reference} />
                  {result?.problem && (
                    <p className="error" role="alert">
                      {result.problem}
                    </p>
                  )}
                  {studio && !resetStudio && <small>{t('connection.editor.geminiHint')}</small>}
                  {item.provider === 'strata' && <small>{t('connection.editor.strataHint')}</small>}
                  {item.provider === 'lmstudio' && !security.remote && (
                    <small>{t('connection.editor.localServerHint')}</small>
                  )}
                  {item.provider === 'openrouter' && !security.remote && (
                    <small>{t('connection.editor.openRouterHint')}</small>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </section>
      <p className="hint">
        {!security.remote && t('connection.editor.storageSettings')}
        {t('connection.editor.removeAssignedHint')}
      </p>
    </>
  )
}
