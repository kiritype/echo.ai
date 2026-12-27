import { t, providerName } from '../i18n/index.ts'
import { useEffect, useMemo, useState } from 'react'
import { ChartColumn, RefreshCw } from 'lucide-react'
import type { UsageReport } from '../../shared/chat/usage.ts'
import type { Catalog } from '../../shared/types.ts'
import { TokenReceipts } from '../chat/context/TokenReceipts.tsx'
import { errorText, request } from '../shared/api/api.ts'
import { useCostDisplay } from '../shared/ui/CostDisplay.tsx'
import {
  analyzeUsage,
  breakdowns,
  cost,
  dateRange,
  periods,
  purposes,
  type Breakdown,
  type Period,
  type UsageRow,
} from './analysis.ts'
import { count, Switch, tokens, usageDate, UsageSummary, UsageTrend } from './UsageSummary.tsx'

const tiers = {
  get standard() {
    return t('common.standard')
  },
  flex: 'Flex',
  get priority() {
    return t('common.priority')
  },
  get other() {
    return t('common.other')
  },
}
const initial = { bot: '', model: '', kind: '', day: '', from: '', to: '' }
type Props = { initialBot?: string; library: Catalog; revision: string }

export function UsagePage({ initialBot, library, revision }: Props) {
  const [report, setReport] = useState<UsageReport>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [reload, refresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setBusy(true)
    setError('')
    request<UsageReport>('usage', undefined, signal)
      .then((data) => {
        if (!signal.aborted) setReport(data)
      })
      .catch((err) => {
        if (!signal.aborted) setError(errorText(err))
      })
      .finally(() => {
        if (!signal.aborted) setBusy(false)
      })
    return () => controller.abort()
  }, [revision, reload])
  return (
    <div className="usage-page">
      <div className="usage-line">
        <h1>
          <ChartColumn size={22} /> {t('usage.title')}
        </h1>
        <button className="secondary" disabled={busy} onClick={() => refresh((n) => n + 1)}>
          <RefreshCw size={15} />
          {busy ? t('common.loading') : t('common.refresh')}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {report && !error && <UsageDashboard report={report} initialBot={initialBot} library={library} />}
    </div>
  )
}

export function UsageDashboard({
  report,
  initialBot,
  library,
}: Omit<Props, 'revision'> & { report: UsageReport }) {
  const { money, basis } = useCostDisplay()
  const [filter, setFilter] = useState({ ...initial, bot: initialBot ?? '' })
  const [period, setPeriod] = useState<Period>('all')
  const [by, setBy] = useState<Breakdown>(initialBot ? 'room' : 'bot')
  const [room, setRoom] = useState('')
  const range = period === 'custom' ? filter : dateRange(period, report.today)
  const { from, to } = range
  const { total, days, rows, models, month } = useMemo(
    () => analyzeUsage(report, { ...filter, from, to }, by),
    [report, filter, from, to, by],
  )
  function change(patch: Partial<typeof initial>) {
    setFilter({ ...filter, day: '', ...patch })
  }
  function reset() {
    setFilter(initial)
    setPeriod('all')
    setBy('bot')
  }
  const bots = new Map(library.bots.map((bot) => [bot.id, bot.title]))
  const rooms = new Map(library.rooms.map((room) => [room.id, room.title]))
  const connections = new Map(library.settings.connections?.map((c) => [c.id, c.name]))
  function rowLabel({ id, group }: UsageRow) {
    const provider = providerName(group.provider)
    const work = bots.get(group.botId) ?? t('usage.unknownStory')
    const { requestedTier, serviceTier, connectionId } = group
    switch (by) {
      case 'bot':
        return (
          <button
            title={t('usage.storySessionsHint')}
            onClick={() => {
              setFilter({ ...filter, bot: id })
              setBy('room')
            }}
          >
            {work} →
          </button>
        )
      case 'room':
        return (
          <>
            <button title={t('usage.allSessionReceiptsHint')} onClick={() => setRoom(id)}>
              {rooms.get(id) ?? t('usage.unknownSession')} →
            </button>
            <small>
              {work} {t('usage.allReceiptsSuffix')}
            </small>
          </>
        )
      case 'model':
        return (
          <>
            <button
              title={t('usage.modelStoriesHint')}
              onClick={() => {
                setFilter({ ...filter, model: id })
                setBy('bot')
              }}
            >
              {group.model} →
            </button>
            <small>{provider}</small>
          </>
        )
      case 'kind':
        return purposes[group.kind]
      case 'route':
        return (
          <>
            {connectionId
              ? (connections.get(connectionId) ?? t('usage.previousConnection'))
              : t('usage.unknownConnection')}{' '}
            · {provider}
            <small>
              {t('common.requests')} {requestedTier ? tiers[requestedTier] : t('common.unknown')}{' '}
              {t('usage.appliedSuffix')} {serviceTier ? tiers[serviceTier] : t('common.unknown')}
            </small>
          </>
        )
    }
  }
  const known = cost(total)
  const invalid = !!(from && to && from > to)
  return (
    <>
      <div className="usage-line">
        <small>{t('usage.receiptsDateBasis')}</small>
        <button className="usage-link" onClick={reset}>
          {t('usage.resetFilters')}
        </button>
      </div>
      <div className="usage-filters">
        <select
          aria-label={t('usage.dateFilter')}
          value={period}
          onChange={(e) => {
            const next = e.target.value as Period
            setPeriod(next)
            change(dateRange(next, report.today))
          }}
        >
          {Object.entries(periods).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label={t('usage.storyFilter')}
          value={filter.bot}
          onChange={(e) => change({ bot: e.target.value })}
        >
          <option value="">{t('usage.allStories')}</option>
          {filter.bot && !bots.has(filter.bot) && (
            <option value={filter.bot}>{t('usage.unknownStory')}</option>
          )}
          {Array.from(bots, ([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label={t('usage.modelFilter')}
          value={filter.model}
          onChange={(e) => change({ model: e.target.value })}
        >
          <option value="">{t('usage.allModels')}</option>
          {filter.model && !models.has(filter.model) && (
            <option value={filter.model}>{t('usage.previousModel')}</option>
          )}
          {Array.from(models, ([id, g]) => (
            <option key={id} value={id}>
              {g.model} · {providerName(g.provider)}
            </option>
          ))}
        </select>
        <select
          aria-label={t('usage.requestFilter')}
          value={filter.kind}
          onChange={(e) => change({ kind: e.target.value })}
        >
          <option value="">{t('usage.allRequests')}</option>
          {Object.entries(purposes).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        {period === 'custom' && (
          <>
            <label>
              {t('usage.startDate')}
              <input type="date" value={from} onChange={(e) => change({ from: e.target.value })} />
            </label>
            <label>
              {t('usage.endDate')}
              <input type="date" value={to} onChange={(e) => change({ to: e.target.value })} />
            </label>
          </>
        )}
      </div>
      {invalid ? (
        <p role="alert">{t('usage.invalidDateRange')}</p>
      ) : !days.length ? (
        <p className="usage-empty" role="status">
          {report.groups.length ? t('usage.noMatch') : t('usage.noReceipts')}
        </p>
      ) : (
        <>
          <div className="usage-line">
            <b>
              {filter.day || days.length === 1
                ? usageDate(filter.day || days[0][0])
                : usageDate(days[0][0]) + ' ~ ' + usageDate(days.at(-1)![0])}
            </b>
            {month.requests > 0 && (
              <small>
                {t('usage.currentMonthTokenCost')} {money(cost(month))}
                {month.estimated > 0 && t('usage.estimatesSuffix')}
                {cost(month) !== undefined &&
                  month.estimated + month.reported < month.requests &&
                  t('usage.unknownPartSuffix')}
              </small>
            )}
          </div>
          {total.requests > 0 ? <UsageSummary total={total} /> : <p>{t('usage.noReceiptsOnDate')}</p>}
          <UsageTrend days={days} selected={filter.day} select={(day) => change({ day })} />
          <section>
            <div className="usage-line">
              <h2>{t('usage.details')}</h2>
              <Switch label={t('usage.breakdown')} options={breakdowns} value={by} change={setBy} />
            </div>
            <table className="usage-table" aria-label={breakdowns[by] + t('usage.detailsSuffix')}>
              <thead>
                <tr>
                  <th>{breakdowns[by]}</th>
                  <th>{t('usage.requestCount')}</th>
                  <th>{t('usage.inputTokens')}</th>
                  <th>{t('usage.totalOutputTokens')}</th>
                  <th>{t('usage.tokenCost')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const totals = row.totals
                  const amount = cost(totals)
                  const priced = totals.estimated + totals.reported
                  return (
                    <tr key={by + row.id}>
                      <th scope="row">{rowLabel(row)}</th>
                      <td>
                        {t('common.requests')} {t('common.itemCount', count(totals.requests))}
                        {totals.failed > 0 && (
                          <small>
                            {t('usage.failedRecords')} {t('common.itemCount', count(totals.failed))}
                          </small>
                        )}
                      </td>
                      <td>
                        <span>{t('common.input')} </span>
                        {tokens(totals.input, totals.inputs)}
                        {totals.inputs > 0 && totals.inputs < totals.requests && (
                          <small>
                            {count(totals.inputs)}
                            {t('usage.reportedOnlySuffix')}
                          </small>
                        )}
                      </td>
                      <td>
                        <span>{t('usage.totalOutput')} </span>
                        {tokens(totals.output, totals.outputs)}
                        {totals.outputs > 0 && totals.outputs < totals.requests && (
                          <small>
                            {count(totals.outputs)}
                            {t('usage.reportedOnlySuffix')}
                          </small>
                        )}
                      </td>
                      <td>
                        <b>{money(amount)}</b>
                        {amount !== undefined && (
                          <small>
                            {totals.estimated > 0 ? t('usage.includesEstimates') : t('usage.providerReport')}{' '}
                            {t('usage.averageSuffix')} {money(amount / priced)}
                          </small>
                        )}
                        {priced < totals.requests && (
                          <small>
                            {t('common.unknown')} {t('common.itemCount', count(totals.requests - priced))}
                          </small>
                        )}
                        {!!known && amount !== undefined && (
                          <div className="usage-track">
                            <i style={{ width: (amount / known) * 100 + '%' }} />
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        </>
      )}
      <footer className="hint">
        {basis} {t('usage.calculationHint')}
      </footer>
      {room && <TokenReceipts roomId={room} close={() => setRoom('')} />}
    </>
  )
}
