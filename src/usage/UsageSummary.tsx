import { locale, t } from '../i18n/index.ts'
import { useLayoutEffect, useRef, useState } from 'react'
import type { UsageTotals } from '../../shared/chat/usage.ts'
import { useCostDisplay } from '../shared/ui/CostDisplay.tsx'
import { cost, metrics, metricValue, type Metric } from './analysis.ts'

export const count = (n: number) => n.toLocaleString(locale())
const basis = (n: number) =>
  n === 1 ? t('usage.singleRequestBasis') : t('usage.multipleRequestBasis', count(n))
export const tokens = (sum: number, known: number) => (known ? count(sum) : t('common.unknown'))

// A report day is a calendar date on the host PC. Keep it on that date
// even if a paired browser is in another time zone.
export function usageDate(day: string, short?: boolean) {
  if (locale() === 'ko-KR') return short === undefined ? day : day.slice(short ? 2 : 5).replaceAll('-', '.')
  return new Date(day + 'T00:00:00Z').toLocaleDateString(locale(), {
    timeZone: 'UTC',
    year: short === undefined ? 'numeric' : short ? '2-digit' : undefined,
    month: '2-digit',
    day: '2-digit',
  })
}

export function Switch<T extends string>({
  label,
  options,
  value,
  change,
}: {
  label: string
  options: Record<T, string>
  value: T
  change: (key: T) => void
}) {
  return (
    <div className="usage-switch" role="group" aria-label={label}>
      {(Object.keys(options) as T[]).map((key) => (
        <button key={key} aria-pressed={value === key} onClick={() => change(key)}>
          {options[key]}
        </button>
      ))}
    </div>
  )
}

export function UsageSummary({ total }: { total: UsageTotals }) {
  const { money, detail } = useCostDisplay()
  const known = total.reported + total.estimated
  const missing = total.requests - known
  const average = (sum: number, measured: number) => {
    if (!measured) return t('usage.noReportedValues')
    return (
      t('usage.averagePrefix') +
      count(Math.round(sum / measured)) +
      (measured < total.requests ? ' · ' + basis(measured) : '')
    )
  }
  return (
    <section aria-label={t('usage.summary')} aria-live="polite">
      <div className="usage-metrics">
        <div>
          {t('usage.requestCount')}
          <strong>{t('common.itemCount', count(total.requests))}</strong>
          <small>
            {t('usage.failedRecords')} {count(total.failed)}
            {t('usage.includedCountSuffix')}
          </small>
        </div>
        <div>
          {t('usage.inputTokens')}
          <strong>{tokens(total.input, total.inputs)}</strong>
          <small>{average(total.input, total.inputs)}</small>
        </div>
        <div>
          {t('usage.totalOutputTokens')}
          <strong>{tokens(total.output, total.outputs)}</strong>
          <small>{average(total.output, total.outputs)}</small>
        </div>
        <div>
          {t('usage.tokenCost')}
          {total.estimated > 0 && t('usage.estimatesSuffix')}
          <strong title={detail(cost(total))}>{money(cost(total))}</strong>
          <small>
            {known
              ? t('usage.perRequestPrefix') + money(cost(total)! / known) + ' · ' + basis(known)
              : t('usage.noPricedRequests')}
          </small>
        </div>
      </div>
      <div className="usage-basis">
        {total.reported > 0 && (
          <span>
            {t('usage.providerReport')} {t('common.itemCount', count(total.reported))}{' '}
            <b>{detail(total.reportedUsd)}</b>
          </span>
        )}
        {total.estimated > 0 && (
          <span>
            {t('usage.historicalRateEstimate')} {t('common.itemCount', count(total.estimated))}{' '}
            <b>{detail(total.estimatedUsd)}</b>
          </span>
        )}
        {missing > 0 && (
          <strong>
            {t('usage.unknownCost')} {count(missing)}
            {t('usage.excludedCountSuffix')}
          </strong>
        )}
      </div>
      {total.routerSearches > 0 && (
        <p className="hint">
          {t('usage.routerSearchCount', count(total.routerSearches))}
          {' · '}
          {total.routerCounted
            ? t('context.search.routerQueries', count(total.routerQueries))
            : t('context.search.unknownQueryCount')}
          {total.routerCounted > 0 &&
            total.routerCounted < total.routerSearches &&
            t('context.receipt.sampleRatio', count(total.routerCounted), count(total.routerSearches))}
          {' · '}
          {t('context.search.routerCost')}
        </p>
      )}
      {total.searches > 0 && (
        <p className="hint">
          {t('usage.webSearchCount', count(total.searches))}
          {total.pricedSearches > 0 && t('usage.estimatedSearchFeePrefix') + money(total.searchUsd)}
          {total.pricedSearches < total.searches &&
            t('usage.unknownSearchFeeCount', count(total.searches - total.pricedSearches))}
        </p>
      )}
      {(total.reasonings > 0 || total.cacheReads > 0) && (
        <div className="usage-basis">
          {total.cacheReads > 0 && (
            <span>
              {t('usage.cachedInput')} {count(total.cacheRead)}
              {t('usage.tokenSeparator')} {count(total.cacheReads)}
              {t('usage.reportedCountSuffix')}
            </span>
          )}
          {total.reasonings > 0 && (
            <span>
              {t('usage.reasoningOutput')} {count(total.reasoning)}
              {t('usage.tokenSeparator')} {count(total.reasonings)}
              {t('usage.reportedCountSuffix')}
            </span>
          )}
        </div>
      )}
    </section>
  )
}

export function UsageTrend({
  days,
  selected,
  select,
}: {
  days: [string, UsageTotals][]
  selected: string
  select: (day: string) => void
}) {
  const { money } = useCostDisplay()
  const [metric, setMetric] = useState<Metric>('cost')
  const chart = useRef<HTMLDivElement>(null)
  const [scrollable, setScrollable] = useState(false)
  const latest = days.at(-1)?.[0]
  // Fit whole days across the viewport even with long USD amounts. Let a
  // phone swipe through earlier dates without truncating either edge.
  useLayoutEffect(() => {
    const el = chart.current!
    const fit = () => {
      let label = 42
      for (const item of el.querySelectorAll<HTMLElement>('b, small'))
        label = Math.max(label, item.offsetWidth)
      const visible = Math.max(1, Math.min(days.length, Math.floor((el.clientWidth - 2) / (label + 18))))
      el.style.setProperty('--visible-days', String(visible))
      setScrollable(visible < days.length)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    return () => observer.disconnect()
  }, [days, metric])
  useLayoutEffect(() => {
    if (chart.current) chart.current.scrollLeft = chart.current.scrollWidth
  }, [latest])
  const peak = days.reduce((max, [, total]) => Math.max(max, metricValue(total, metric) ?? 0), 0)
  const multipleYears = days[0]?.[0].slice(0, 4) !== latest?.slice(0, 4)
  return (
    <section>
      <div className="usage-line">
        <h2>{t('usage.dailyTrend')}</h2>
        <Switch label={t('usage.dailyMetric')} options={metrics} value={metric} change={setMetric} />
      </div>
      <div className="usage-trend" data-metric={metric} ref={chart}>
        {days.map(([day, total]) => {
          const value = metricValue(total, metric)
          const partial =
            metric === 'cost'
              ? total.reported + total.estimated < total.requests
              : metric === 'tokens' && (total.inputs < total.requests || total.outputs < total.requests)
          const amount =
            value === undefined
              ? t('common.unknown')
              : metric === 'cost'
                ? money(value)
                : metric === 'requests'
                  ? t('common.itemCount', count(value))
                  : count(value)
          const description =
            usageDate(day) +
            ' · ' +
            metrics[metric] +
            ' ' +
            amount +
            (partial && value !== undefined ? t('usage.unknownPartSuffix') : '')
          return (
            <button
              key={day}
              title={description}
              aria-label={description}
              aria-pressed={selected === day}
              onClick={() => select(selected === day ? '' : day)}
            >
              <b>
                {amount}
                {partial && value !== undefined && '*'}
              </b>
              <span style={{ height: value && peak ? Math.max(3, (value / peak) * 104) : 0 }} />
              <small>{usageDate(day, multipleYears)}</small>
            </button>
          )
        })}
      </div>
      <div className="usage-line">
        <small>
          {scrollable ? t('usage.swipeDatesHint') : t('usage.selectDateHint')} {t('usage.activeDaysHint')}
          {metric !== 'requests' && t('usage.incompleteLegend')}
        </small>
        {selected && (
          <button className="usage-link" onClick={() => select('')}>
            {t('usage.clearDate')}
          </button>
        )}
      </div>
    </section>
  )
}
