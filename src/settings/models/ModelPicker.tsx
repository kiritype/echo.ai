import { t, locale } from '../../i18n/index.ts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  BrainCircuit,
  Check,
  ChevronDown,
  Cloud,
  LayoutGrid,
  MessageSquareText,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Star,
} from 'lucide-react'
import {
  activeModel,
  assign,
  runsLocally,
  type ConnectedSettings,
  type Role,
} from '../../../shared/models/modelRoutes.ts'
import { intervalLabel } from '../../chat/memory/memorySchedule.ts'
import {
  modelRef,
  sameModel,
  selectModel,
  uniqueChoices,
  keyRequired,
  shareMemory,
  switchAssignment,
} from '../../../shared/models/modelChoices.ts'
import type { ModelConnection, ModelOption, ModelRef } from '../../../shared/types.ts'
import { CatalogReference, type Catalogs } from './ModelConnections.tsx'
import { ProviderMark } from './ProviderMark.tsx'
import {
  cacheModels,
  catalogModelId,
  modelInfo,
  publicModels,
  priceLabel,
} from '../../../shared/models/modelCatalog.ts'
import { flexQuote } from '../../../shared/models/serviceTier.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'
import { FlexRate } from '../../shared/ui/FlexRate.tsx'
import { googleThinkingLabel } from '../../shared/ui/reasoningLabels.ts'

type Props = {
  focusMemoryOutput?: boolean
  saved: ConnectedSettings
  draft: ConnectedSettings
  edit: (patch: Partial<ConnectedSettings>) => void
  connect: (id?: string) => void
  registry: Catalogs
  children: ReactNode
}
const norm = (value: string) => value.toLowerCase().replace(/[\s/_.-]+/g, '')
function status(c: ModelConnection, o?: ModelOption) {
  if (keyRequired(c)) return t('model.picker.authRequired')
  if (runsLocally(c))
    return o?.loaded === true
      ? t('model.status.loaded')
      : o?.loaded === false
        ? t('model.picker.installed')
        : t('common.local')
  if (o?.price === 'free') return t('model.picker.free')
  if (o?.price === 'paid') return t('model.picker.paid')
  return t('common.externalApi')
}
const count = (size: number) => (size % 1024 === 0 ? size / 1024 + 'K' : size.toLocaleString(locale()))

export function ModelPicker({ saved, draft, edit, connect, registry, children, focusMemoryOutput }: Props) {
  const { money } = useCostDisplay()
  const available = (c: ModelConnection) =>
    registry.canInspect(c) && !keyRequired(c) && (!['custom', 'vertex'].includes(c.provider) || !!c.baseUrl)
  const [role, setRole] = useState<Role>(focusMemoryOutput && draft.separate ? 'memory' : 'chat')
  const [filter, filterBy] = useState('')
  const [term, search] = useState('')
  const [stars, starOnly] = useState(false)
  const [expanded, expand] = useState(!!focusMemoryOutput)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!focusMemoryOutput) return
    // Shared memory uses the chat model's global budget. Do not switch the
    // assignment just to open its settings, or focus an uneditable copy.
    const target = saved.separate ? 'memory' : 'chat'
    expand(true)
    setRole(target)
    const frame = requestAnimationFrame(() => {
      const field = panel.current?.querySelector<HTMLInputElement>('#ai-' + target + '-output')
      if (!field) return
      const options = field.closest('details')
      if (options) options.open = true
      field.focus({ preventScroll: true })
      field.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [focusMemoryOutput, saved.separate])
  function reveal(manual: boolean) {
    expand(true)
    if (manual) {
      const target = draft.connections.find((c) => c.id === filter)
      const current = activeModel(draft, role)
      if (target && target.id !== current.connectionId) {
        edit(
          switchAssignment(draft, {
            [role]: assign(current, target),
            separate: role === 'memory' || draft.separate,
          }),
        )
      } else if (role === 'memory' && !draft.separate)
        edit(switchAssignment(draft, { separate: true, memory: { ...draft.chat } }))
    }
    requestAnimationFrame(() => {
      panel.current?.scrollIntoView({ block: 'nearest' })
      if (manual) {
        const field = document.getElementById('ai-' + role + '-model')
        field?.focus()
        field?.scrollIntoView({ block: 'center' })
      } else
        panel.current?.querySelectorAll('details').forEach((d) => {
          d.open = true
        })
    })
  }
  const [limit, setLimit] = useState(60)
  const { connections, modelFavorites = [] } = draft
  const selected = activeModel(draft, role)
  const selectedId = catalogModelId(selected)
  const applied = activeModel(saved, role)
  const selectedInfo = modelInfo(
    draft,
    selected,
    registry.catalogs[selected.connectionId!]?.options.find((o) => o.id === selectedId),
  )
  const selectedFlex = flexQuote(selected, selectedInfo)
  const shown = connections.filter((c) => !filter || filter === c.id)
  const { catalogs, inspect } = registry
  const referenceConnection =
    shown.find((c) => c.id === selected.connectionId && catalogs[c.id]?.reference) ??
    shown.find((c) => catalogs[c.id]?.reference)
  useEffect(() => {
    for (const c of connections) {
      if (!catalogs[c.id] && runsLocally(c) && available(c)) void inspect(c)
    }
  }, [connections, catalogs, inspect])
  const isStar = (ref: ModelRef) => modelFavorites.some((f) => sameModel(f, ref))
  const adjust = (id = '') => {
    filterBy(id)
    search('')
    starOnly(false)
    setLimit(60)
  }
  function toggleStar(ref: ModelRef) {
    edit({
      modelFavorites: isStar(ref)
        ? modelFavorites.filter((f) => !sameModel(f, ref))
        : [...modelFavorites, ref],
    })
  }
  const rows = shown
    .flatMap((c) => {
      const catalog = catalogs[c.id]
      const options = new Map(catalog?.options.map((o) => [o.id, o]))
      const includeApplied = applied.provider === c.provider && applied.baseUrl === c.baseUrl
      const refs = uniqueChoices(
        [c],
        modelRef(selected),
        includeApplied ? modelRef(applied) : [],
        modelFavorites,
        draft.recentModels ?? [],
        [...options.keys()].map((model) => ({ connectionId: c.id, model })),
        (draft.modelCatalog ?? [])
          .filter((x) => x.connectionId === c.id)
          .map(({ model, connectionId }) => ({ model, connectionId })),
        ...(!catalog?.options.length && filter === c.id
          ? [publicModels(c).map((model) => ({ connectionId: c.id, model }))]
          : []),
      )
      return refs.map((ref) => ({
        ref,
        c,
        option: options.get(catalogModelId({ provider: c.provider, model: ref.model })),
      }))
    })
    .filter(
      ({ ref, c, option }) =>
        (!stars || isStar(ref)) &&
        [ref.model, c.name, option?.name ?? ''].some((s) => norm(s).includes(norm(term))),
    )
  const busy = shown.some((c) => catalogs[c.id]?.loading)
  const ready = connections.filter((c) => catalogs[c.id]?.options.length).length
  function railItem(c: ModelConnection) {
    const problem = !!catalogs[c.id]?.problem || !available(c)
    return (
      <button
        type="button"
        key={c.id}
        aria-pressed={filter === c.id}
        title={c.name}
        onClick={() => adjust(c.id)}
      >
        <ProviderMark provider={c.provider} />
        <span>{c.name === 'LM Studio / Bionic' ? 'LM Studio' : c.name}</span>
        <i
          className={problem ? 'warn' : catalogs[c.id] && !catalogs[c.id]?.loading ? 'ok' : ''}
          aria-label={
            problem
              ? t('session.shortcuts.checkRequired')
              : catalogs[c.id]?.loading
                ? t('usage.fetchingBalance')
                : t('model.picker.connectionStatus')
          }
        />
      </button>
    )
  }
  function card(r: Role) {
    const mem = r === 'memory'
    const m = activeModel(draft, r)
    const c = connections.find((v) => v.id === m.connectionId)!
    const id = catalogModelId(m)
    const opt = catalogs[c.id]?.options.find((v) => v.id === id)
    const Icon = runsLocally(c) ? Monitor : Cloud
    return (
      <div className={'pick-slot' + (r === role ? ' selected' : '')}>
        <button
          type="button"
          aria-pressed={r === role}
          onClick={() => {
            setRole(r)
            adjust()
          }}
        >
          <span>
            {mem ? <BrainCircuit size={16} /> : <MessageSquareText size={16} />}{' '}
            {mem ? t('common.memoryAndRelationships') : t('model.picker.chatModel')}{' '}
            {!mem && <ChevronDown size={14} />}
          </span>
          <strong title={m.model}>{opt?.name || m.model || t('common.chooseModel')}</strong>
          <small>
            <Icon size={14} />
            {c.name} · {status(c, opt)}
            {mem && t('model.picker.defaultSuffix', intervalLabel(draft.interval))}
          </small>
        </button>
        {mem && (
          <label className="pick-link">
            {t('model.picker.sameAsChat')}
            <input
              type="checkbox"
              role="switch"
              checked={!draft.separate}
              onChange={(e) => {
                const linked = e.target.checked
                setRole(linked ? 'chat' : 'memory')
                adjust()
                edit(shareMemory({ ...draft, modelCatalog: cacheModels(draft, catalogs) }, linked))
              }}
            />
          </label>
        )}
      </div>
    )
  }
  return (
    <section className="pick-root">
      <div className="pick-layout">
        <div className="pick-side">
          <div className="row">
            <b>{t('model.picker.myConnections')}</b>
            <span className="spacer" />
            <button
              className="icon"
              type="button"
              title={t('settings.navigation.connections')}
              onClick={() => connect(filter || undefined)}
            >
              <Settings2 size={16} />
            </button>
          </div>
          <button type="button" aria-pressed={!filter} onClick={() => adjust()}>
            <LayoutGrid size={16} />
            {t('common.allModels')}
          </button>
          {[true, false].map((pc) => {
            const group = connections.filter((c) => runsLocally(c) === pc)
            return group.length ? (
              <div className="pick-group" key={String(pc)}>
                <small>{pc ? t('common.local') : t('common.externalApi')}</small>
                {group.map(railItem)}
              </div>
            ) : null
          })}
          <button type="button" className="secondary" onClick={() => connect()}>
            <Plus size={15} />
            {t('connection.editor.add')}
          </button>
          <small className="pick-ready">{t('model.picker.checkConnections', ready)}</small>
        </div>
        <div className="pick-compact row">
          <select
            value={filter}
            onChange={(e) => adjust(e.target.value)}
            aria-label={t('model.picker.groupByConnection')}
          >
            <option value="">{t('common.allModels')}</option>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button className="secondary" type="button" onClick={() => connect()}>
            <Plus size={14} />
            {t('connection.editor.add')}
          </button>
        </div>
        <div className="pick-body">
          <div className="pick-roles">
            {card('chat')}
            {card('memory')}
          </div>
          <div className="pick-current-budget">
            <strong>{role === 'chat' ? t('common.chat') : t('common.memory')}</strong>
            <span>
              {t(
                'model.picker.inputAndOutput',
                count(role === 'chat' ? draft.contextSize : draft.memorySize),
                count(selected.maxTokens),
              )}
            </span>
            {selected.model && !runsLocally(selected) && (
              <span>
                {selectedFlex && t('model.picker.standardPrefix')}
                {priceLabel(selectedInfo.rates, money, t)}
              </span>
            )}
            <button type="button" onClick={() => reveal(false)}>
              {t('model.picker.showLimitsAndRates')}
            </button>
            {(selectedFlex || selectedInfo.flex) && (
              <FlexRate quote={selectedFlex} checkedAt={selectedInfo.flex?.checkedAt} />
            )}
          </div>
          {role === 'memory' && !draft.separate && (
            <p className="hint">{t('model.picker.separateMemoryHint')}</p>
          )}
          <div className="pick-tools row">
            <label>
              <Search size={16} />
              <input
                type="search"
                value={term}
                onChange={(e) => {
                  search(e.target.value)
                  setLimit(60)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault()
                }}
                aria-label={t('model.picker.search')}
                placeholder={t('model.picker.searchPlaceholder')}
              />
            </label>
            <button
              type="button"
              className="secondary"
              aria-label={t('model.picker.favoritesOnly')}
              aria-pressed={stars}
              onClick={() => {
                starOnly(!stars)
                setLimit(60)
              }}
            >
              <Star size={15} />
              <span>{t('common.favorite')}</span>
            </button>
            <button
              type="button"
              className="secondary"
              title={t('model.picker.refresh')}
              aria-label={t('model.picker.refresh')}
              disabled={busy || !shown.some(available)}
              onClick={() => shown.filter(available).forEach((c) => void inspect(c))}
            >
              <RefreshCw size={15} />
            </button>
          </div>
          {referenceConnection && (
            <CatalogReference
              status={catalogs[referenceConnection.id].reference}
              name={shown.length > 1 ? referenceConnection.name : undefined}
            />
          )}
          {shown.some((c) => !runsLocally(c) && available(c) && !catalogs[c.id]) && (
            <p className="hint">
              {t('model.picker.refreshHint')}
              {shown.some((c) => c.provider === 'google') && t('model.picker.studioThinkingHint')}
            </p>
          )}
          {shown.map((c) => {
            const result = catalogs[c.id]
            const issue = keyRequired(c)
              ? t('model.picker.authRequired')
              : !available(c)
                ? t('model.picker.missingConnection')
                : result?.problem ||
                  (result && !result.loading && !result.options.length
                    ? c.provider === 'strata'
                      ? t('model.picker.startStrata')
                      : t('model.picker.noChatModels')
                    : '')
            return issue ? (
              <button type="button" key={c.id} className="pick-issue" onClick={() => connect(c.id)}>
                {c.name} · {issue} <b>{t('model.assignment.connectionSettings')}</b>
              </button>
            ) : null
          })}
          <div className="pick-table">
            <div className="pick-labels">
              <span>
                {role === 'chat' ? t('common.chat') : t('common.memoryAndRelationships')}
                {t('model.picker.selectionCount', rows.length)}
              </span>
              <span>{t('setup.step.connection')}</span>
              <span>{t('common.context')}</span>
              <span>{t('model.picker.status')}</span>
            </div>
            {rows.slice(0, limit).map(({ c, ref, option }) => {
              const chosen = sameModel(selected, ref)
              const route = { ...c, ...ref }
              const info = modelInfo(draft, route, option)
              const flex = flexQuote(route, info)
              const details = [
                info.maxOutput !== undefined && t('model.picker.maxOutput', count(info.maxOutput)),
                googleThinkingLabel(route, info),
              ]
                .filter(Boolean)
                .join(' · ')
              const size = info.contextWindow ?? info.maxInput
              const star = isStar(ref)
              const label = ref.model + ' · ' + c.name
              const offline = catalogs[c.id]?.problem
              const unlisted = !option && !offline && !catalogs[c.id]?.loading
              return (
                <div key={JSON.stringify(ref)} className={'pick-item' + (chosen ? ' selected' : '')}>
                  <button
                    type="button"
                    className="pick-row"
                    title={label}
                    aria-pressed={chosen}
                    disabled={!!keyRequired(c)}
                    onClick={() =>
                      edit(selectModel({ ...draft, modelCatalog: cacheModels(draft, catalogs) }, role, ref))
                    }
                  >
                    <span className="pick-title">
                      <i>{chosen && <Check size={13} />}</i>
                      <span>
                        <b>{option?.name || ref.model}</b>
                        {option?.name && option.name !== ref.model && <small>{ref.model}</small>}
                        {!runsLocally(c) && (
                          <small className="pick-rate">
                            {flex && t('model.picker.standardPrefix')}
                            {priceLabel(info.rates, money, t)}
                          </small>
                        )}
                        {flex ? (
                          <FlexRate quote={flex} compact />
                        ) : info.flex?.supported === false ? (
                          <small>{t('usage.flexUnsupported')}</small>
                        ) : c.provider === 'openrouter' &&
                          option &&
                          !catalogs[c.id]?.reviewed?.includes(ref.model) ? (
                          <small>{t('model.picker.checkFlexOnSelect')}</small>
                        ) : null}
                        {details && <small>{details}</small>}
                        {!chosen && sameModel(applied, ref) && <small>{t('model.picker.active')}</small>}
                      </span>
                    </span>
                    <span className="pick-provider">
                      <ProviderMark provider={c.provider} />
                      {c.name}
                    </span>
                    <span>{size ? count(size) : '—'}</span>
                    <span className={runsLocally(c) ? 'pick-local' : ''}>
                      {offline
                        ? t('session.shortcuts.checkRequired')
                        : unlisted
                          ? t('common.unknown')
                          : !option && !runsLocally(c)
                            ? t('model.picker.referenceOnly')
                            : status(c, option)}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={t('model.picker.favoriteNamed', label)}
                    aria-pressed={star}
                    className="icon"
                    onClick={() => toggleStar(ref)}
                  >
                    <Star size={16} fill={star ? 'currentColor' : 'none'} />
                  </button>
                </div>
              )
            })}
            {!rows.length && (
              <p className="hint pick-empty" role="status">
                {busy
                  ? t('model.picker.loading')
                  : stars
                    ? t('model.picker.noFavorites')
                    : term
                      ? t('model.picker.noMatches')
                      : t('model.picker.manualIdHint')}
              </p>
            )}
            {rows.length > limit && (
              <button type="button" className="secondary" onClick={() => setLimit(limit + 60)}>
                {t('model.picker.showMore', rows.length - limit)}
              </button>
            )}
          </div>
          <div className="pick-links row">
            <button type="button" onClick={() => reveal(true)}>
              <Plus size={14} />
              {t('model.assignment.enterModelId')}
            </button>
            <span className="spacer" />
            <button
              type="button"
              onClick={() => (expanded ? expand(false) : reveal(false))}
              aria-expanded={expanded}
            >
              <SlidersHorizontal size={14} />
              {t('model.picker.advancedSettings')}
              {expanded ? t('common.collapse') : ''}
            </button>
          </div>
        </div>
      </div>
      <div ref={panel} hidden={!expanded} className="pick-advanced" onInvalidCapture={() => expand(true)}>
        {children}
      </div>
    </section>
  )
}
