import { useLayoutEffect, useRef, useState } from 'react'
import type { UsageTotals } from '../../shared/chat/usage.ts'
import { useCostDisplay } from '../shared/ui/CostDisplay.tsx'
import { cost, languageMetrics, metrics, metricValue, type Metric } from './analysis.ts'

export const count = (n: number) => n.toLocaleString('ko-KR')
export const tokens = (sum: number, known: number) => (known ? count(sum) : '미확인')

export function Switch<T extends string>({
  label,
  options,
  value,
  change,
}: {
  label: string
  options: Partial<Record<T, string>>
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

export function UsageSummary({ total: t }: { total: UsageTotals }) {
  const { money, detail } = useCostDisplay()
  if (!t.requests && t.images)
    return (
      <section className="usage-line" aria-label="그림 생성 요약" aria-live="polite">
        <h2>그림 {count(t.images)}장 완성</h2>
        <small>다시 그린 횟수를 포함합니다. 보조 모델을 사용한 경우 ‘장면 설명’에서 토큰을 확인하세요.</small>
      </section>
    )
  const known = t.reported + t.estimated
  const missing = t.requests - known
  const average = (sum: number, measured: number) => {
    if (!measured) return '보고된 수치 없음'
    return (
      '평균 ' +
      count(Math.round(sum / measured)) +
      (measured < t.requests ? ' · ' + count(measured) + '건 기준' : '')
    )
  }
  return (
    <section aria-label="사용량 요약" aria-live="polite">
      <div className="usage-metrics">
        <div>
          요청 수<strong>{count(t.requests)}건</strong>
          <small>실패 기록 {count(t.failed)}건 포함</small>
        </div>
        <div>
          입력 토큰<strong>{tokens(t.input, t.inputs)}</strong>
          <small>{average(t.input, t.inputs)}</small>
        </div>
        <div>
          총 출력 토큰<strong>{tokens(t.output, t.outputs)}</strong>
          <small>{average(t.output, t.outputs)}</small>
        </div>
        <div>
          토큰 비용{t.estimated > 0 && ' · 추정 포함'}
          <strong title={detail(cost(t))}>{money(cost(t))}</strong>
          <small>
            {known
              ? '요청당 ' + money(cost(t)! / known) + ' · ' + count(known) + '건 기준'
              : '계산 가능한 요청 없음'}
          </small>
        </div>
      </div>
      <div className="usage-basis">
        {t.sceneRequests > 0 && (
          <span>
            언어 모델 요청 중 장면 설명 <b>{count(t.sceneRequests)}건</b>
          </span>
        )}
        {t.images > 0 && (
          <span>
            완성된 그림 <b>{count(t.images)}장</b> · 다시 그리기 포함
          </span>
        )}
        {t.reported > 0 && (
          <span>
            제공사 보고 {count(t.reported)}건 <b>{detail(t.reportedUsd)}</b>
          </span>
        )}
        {t.estimated > 0 && (
          <span>
            당시 단가로 추정 {count(t.estimated)}건 <b>{detail(t.estimatedUsd)}</b>
          </span>
        )}
        {missing > 0 && <strong>비용 미확인 {count(missing)}건 제외</strong>}
      </div>
      {t.searches > 0 && (
        <p className="hint">
          서치챗 허용 {count(t.searches)}건 · 검색료 별도
          {t.pricedSearches > 0 && ' · 표시된 내역이 유료라면 약 ' + money(t.searchUsd)}
          {t.pricedSearches < t.searches && ' · 검색료 미확인 ' + count(t.searches - t.pricedSearches) + '건'}
        </p>
      )}
      {(t.reasonings > 0 || t.cacheReads > 0) && (
        <div className="usage-basis">
          {t.cacheReads > 0 && (
            <span>
              입력 중 캐시 읽기 {count(t.cacheRead)}토큰 · {count(t.cacheReads)}건 보고
            </span>
          )}
          {t.reasonings > 0 && (
            <span>
              출력 중 추론 {count(t.reasoning)}토큰 · {count(t.reasonings)}건 보고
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
  const [choice, setMetric] = useState<Metric>('cost')
  const onlyImages = days.every(([, t]) => !t.requests)
  const hasImages = days.some(([, t]) => t.images > 0)
  const metric = onlyImages ? 'images' : choice === 'images' && !hasImages ? 'cost' : choice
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
  const peak = days.reduce((max, [, t]) => Math.max(max, metricValue(t, metric) ?? 0), 0)
  const multipleYears = days[0]?.[0].slice(0, 4) !== latest?.slice(0, 4)
  return (
    <section>
      <div className="usage-line">
        <h2>{onlyImages ? '일별 그림 생성' : '일별 추이'}</h2>
        {!onlyImages && (
          <Switch
            label="일별 기준"
            options={hasImages ? metrics : languageMetrics}
            value={metric}
            change={setMetric}
          />
        )}
      </div>
      <div className="usage-trend" data-metric={metric} ref={chart}>
        {days.map(([day, t]) => {
          const value = metricValue(t, metric)
          const partial =
            metric === 'cost'
              ? t.reported + t.estimated < t.requests
              : metric === 'tokens' && (t.inputs < t.requests || t.outputs < t.requests)
          const amount =
            value === undefined
              ? t.requests
                ? '미확인'
                : '—'
              : metric === 'cost'
                ? money(value)
                : count(value) + (metric === 'requests' ? '건' : metric === 'images' ? '장' : '')
          const description =
            day +
            ' · ' +
            metrics[metric] +
            ' ' +
            amount +
            (partial && value !== undefined ? ' · 일부 미확인' : '')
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
              <small>{day.slice(multipleYears ? 2 : 5).replaceAll('-', '.')}</small>
            </button>
          )
        })}
      </div>
      <div className="usage-line">
        <small>
          {scrollable ? '좌우로 넘겨 날짜를 선택하세요.' : '날짜를 눌러 하루만 볼 수 있어요.'} 기록이 있는
          날만 표시합니다.
          {(metric === 'tokens' || metric === 'cost') && ' * 일부 미확인'}
        </small>
        {selected && (
          <button className="usage-link" onClick={() => select('')}>
            날짜 선택 해제
          </button>
        )}
      </div>
    </section>
  )
}
