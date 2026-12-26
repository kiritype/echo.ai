import { t } from '../i18n/index.ts'
import { emptyUsage, type UsageGroup, type UsageReport, type UsageTotals } from '../../shared/chat/usage.ts'

export const purposes = {
  get chat() {
    return t('usage.newChat')
  },
  get retry() {
    return t('usage.regeneration')
  },
  get memory() {
    return t('common.memoryAndRelationships')
  },
}
export const breakdowns = {
  get bot() {
    return t('usage.byStory')
  },
  get room() {
    return t('usage.bySession')
  },
  get model() {
    return t('usage.byModel')
  },
  get kind() {
    return t('usage.byPurpose')
  },
  get route() {
    return t('usage.byConnectionTier')
  },
}
export const metrics = {
  get cost() {
    return t('usage.cost')
  },
  get tokens() {
    return t('common.tokens')
  },
  get requests() {
    return t('common.requests')
  },
}
export const periods = {
  get all() {
    return t('usage.allTime')
  },
  get month() {
    return t('usage.thisMonth')
  },
  get week() {
    return t('usage.lastWeek')
  },
  get recent() {
    return t('usage.lastThirtyDays')
  },
  get custom() {
    return t('usage.customRange')
  },
}
export type Breakdown = keyof typeof breakdowns
export type Metric = keyof typeof metrics
export type Period = keyof typeof periods
export type UsageFilter = { bot: string; model: string; kind: string; from: string; to: string; day: string }

// Use the server's calendar date on every device, including across DST transitions.
export function dateRange(period: Period, today: string) {
  if (period === 'all') return { from: '', to: '' }
  if (period === 'month') return { from: today.slice(0, 8) + '01', to: today }
  const from = new Date(today)
  from.setUTCDate(from.getUTCDate() - (period === 'week' ? 6 : 29))
  return { from: from.toISOString().slice(0, 10), to: today }
}

export function modelKey(group: UsageGroup) {
  return group.provider + ':' + group.model
}

export function cost(t: UsageTotals) {
  return t.reported + t.estimated ? t.reportedUsd + t.estimatedUsd : undefined
}

export function metricValue(t: UsageTotals, metric: Metric) {
  if (metric === 'cost') return cost(t)
  if (metric === 'tokens') return t.inputs + t.outputs ? t.input + t.output : undefined
  return t.requests
}

const fields = Object.keys(emptyUsage()) as (keyof UsageTotals)[]
function add(target: UsageTotals, values: UsageTotals) {
  for (const key of fields) target[key] += values[key]
}

function groupKey(group: UsageGroup, by: Breakdown) {
  switch (by) {
    case 'bot':
      return group.botId
    case 'room':
      return group.roomId
    case 'model':
      return modelKey(group)
    case 'kind':
      return group.kind
    case 'route':
      return JSON.stringify([group.provider, group.connectionId, group.requestedTier, group.serviceTier])
  }
}

export type UsageRow = { id: string; group: UsageGroup; totals: UsageTotals }

export function analyzeUsage(report: UsageReport, filter: UsageFilter, by: Breakdown) {
  const total = emptyUsage()
  const month = emptyUsage()
  const days = new Map<string, UsageTotals>()
  const rows = new Map<string, UsageRow>()
  const models = new Map<string, UsageGroup>()
  const current = report.today.slice(0, 7)
  for (const group of report.groups) {
    const { day, totals } = group
    const model = modelKey(group)
    models.set(model, group)
    if (
      (filter.bot && filter.bot !== group.botId) ||
      (filter.model && filter.model !== model) ||
      (filter.kind && filter.kind !== group.kind)
    )
      continue
    if (day.startsWith(current) && day <= report.today) add(month, totals)
    if ((filter.from && day < filter.from) || (filter.to && day > filter.to)) continue
    const daily = days.get(day) ?? emptyUsage()
    add(daily, totals)
    days.set(day, daily)
    // Selecting a day narrows the summary and table, not the chart itself.
    if (filter.day && day !== filter.day) continue
    add(total, totals)
    const id = groupKey(group, by)
    const row = rows.get(id) ?? { id, group, totals: emptyUsage() }
    add(row.totals, totals)
    rows.set(id, row)
  }
  return {
    total,
    month,
    models,
    days: Array.from(days).sort(([a], [b]) => a.localeCompare(b)),
    rows: Array.from(rows.values()).sort(
      (a, b) => (cost(b.totals) ?? -1) - (cost(a.totals) ?? -1) || b.totals.requests - a.totals.requests,
    ),
  }
}
