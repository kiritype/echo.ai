import { useEffect, useMemo, useState } from 'react'
import { ChartColumn, RefreshCw } from 'lucide-react'
import type { UsageReport } from '../../shared/chat/usage.ts'
import { providers, type Catalog } from '../../shared/types.ts'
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
import { count, Switch, tokens, UsageSummary, UsageTrend } from './UsageSummary.tsx'

const tiers = { standard: '일반', flex: 'Flex', priority: '우선', other: '기타' }
const usageProviders = { ...providers, comfyui: 'ComfyUI' }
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
          <ChartColumn size={22} /> 사용 통계
        </h1>
        <button className="secondary" disabled={busy} onClick={() => refresh((n) => n + 1)}>
          <RefreshCw size={15} />
          {busy ? '불러오는 중…' : '새로고침'}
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
  function rowLabel({ id, group, totals }: UsageRow) {
    const provider = usageProviders[group.provider]
    const work = bots.get(group.botId) ?? '작품 이름 미확인'
    const { requestedTier, serviceTier, connectionId } = group
    switch (by) {
      case 'bot':
        return (
          <button
            title="이 작품의 세션별 내역 보기"
            onClick={() => {
              setFilter({ ...filter, bot: id })
              setBy('room')
            }}
          >
            {work} →
          </button>
        )
      case 'room':
        if (totals.requests === totals.sceneRequests)
          return (
            <>
              {rooms.get(id) ?? '세션 이름 미확인'}
              <small>{work}</small>
            </>
          )
        return (
          <>
            <button title="대화와 기억·관계 영수증 보기" onClick={() => setRoom(id)}>
              {rooms.get(id) ?? '세션 이름 미확인'} →
            </button>
            <small>{work} · 대화·기억 영수증</small>
          </>
        )
      case 'model':
        return (
          <>
            <button
              title="이 모델의 작품별 내역 보기"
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
        if (group.provider === 'comfyui') return '로컬 ComfyUI'
        return (
          <>
            {connectionId ? (connections.get(connectionId) ?? '이전 연결') : '연결 미확인'} · {provider}
            <small>
              요청 {requestedTier ? tiers[requestedTier] : '미확인'} · 적용{' '}
              {serviceTier ? tiers[serviceTier] : '미확인'}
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
        <small>보관 중인 방의 사용 기록 · PC 현지 날짜 기준</small>
        <button className="usage-link" onClick={reset}>
          필터 초기화
        </button>
      </div>
      <div className="usage-filters">
        <select
          aria-label="기간 필터"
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
        <select aria-label="작품 필터" value={filter.bot} onChange={(e) => change({ bot: e.target.value })}>
          <option value="">모든 작품</option>
          {filter.bot && !bots.has(filter.bot) && <option value={filter.bot}>작품 이름 미확인</option>}
          {Array.from(bots, ([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label="모델 필터"
          value={filter.model}
          onChange={(e) => change({ model: e.target.value })}
        >
          <option value="">모든 모델</option>
          {filter.model && !models.has(filter.model) && <option value={filter.model}>이전 모델</option>}
          {Array.from(models, ([id, g]) => (
            <option key={id} value={id}>
              {g.model} · {usageProviders[g.provider]}
            </option>
          ))}
        </select>
        <select
          aria-label="요청 종류 필터"
          value={filter.kind}
          onChange={(e) => change({ kind: e.target.value })}
        >
          <option value="">모든 요청</option>
          {Object.entries(purposes).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        {period === 'custom' && (
          <>
            <label>
              시작일
              <input type="date" value={from} onChange={(e) => change({ from: e.target.value })} />
            </label>
            <label>
              종료일
              <input type="date" value={to} onChange={(e) => change({ to: e.target.value })} />
            </label>
          </>
        )}
      </div>
      {invalid ? (
        <p role="alert">종료일을 시작일과 같거나 늦게 지정하세요.</p>
      ) : !days.length ? (
        <p className="usage-empty" role="status">
          {report.groups.length
            ? '선택한 조건에 해당하는 사용 기록이 없습니다.'
            : '아직 영수증이 없습니다. 대화, 기억·관계 요청과 장면 일러스트 사용량을 여기에서 확인할 수 있어요.'}
        </p>
      ) : (
        <>
          <div className="usage-line">
            <b>{filter.day || (days.length === 1 ? days[0][0] : days[0][0] + ' ~ ' + days.at(-1)![0])}</b>
            {month.requests > 0 && (
              <small>
                같은 조건의 이번 달 토큰 비용 {money(cost(month))}
                {month.estimated > 0 && ' · 추정 포함'}
                {cost(month) !== undefined &&
                  month.estimated + month.reported < month.requests &&
                  ' · 일부 미확인'}
              </small>
            )}
          </div>
          {total.requests > 0 || total.images > 0 ? (
            <UsageSummary total={total} />
          ) : (
            <p>선택한 날짜에 남아 있는 사용 기록이 없습니다.</p>
          )}
          <UsageTrend days={days} selected={filter.day} select={(day) => change({ day })} />
          <section>
            <div className="usage-line">
              <h2>사용 내역</h2>
              <Switch label="세부 분류" options={breakdowns} value={by} change={setBy} />
            </div>
            <table className="usage-table" aria-label={breakdowns[by] + ' 사용 내역'}>
              <thead>
                <tr>
                  <th>{breakdowns[by]}</th>
                  <th>{total.images ? '요청 · 그림' : '요청 수'}</th>
                  <th>입력 토큰</th>
                  <th>총 출력 토큰</th>
                  <th>토큰 비용</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const t = row.totals
                  const amount = cost(t)
                  const priced = t.estimated + t.reported
                  return (
                    <tr key={by + row.id}>
                      <th scope="row">{rowLabel(row)}</th>
                      <td>
                        {t.requests > 0 && <>요청 {count(t.requests)}건</>}
                        {t.images > 0 && <small>그림 {count(t.images)}장</small>}
                        {t.failed > 0 && <small>실패 기록 {count(t.failed)}건</small>}
                      </td>
                      <td>
                        <span>입력 </span>
                        {t.requests ? tokens(t.input, t.inputs) : '—'}
                        {t.inputs > 0 && t.inputs < t.requests && <small>{count(t.inputs)}건만 보고</small>}
                      </td>
                      <td>
                        <span>총 출력 </span>
                        {t.requests ? tokens(t.output, t.outputs) : '—'}
                        {t.outputs > 0 && t.outputs < t.requests && (
                          <small>{count(t.outputs)}건만 보고</small>
                        )}
                      </td>
                      <td>
                        <b>{t.requests ? money(amount) : '—'}</b>
                        {amount !== undefined && (
                          <small>
                            {t.estimated > 0 ? '추정 포함' : '제공사 보고'} · 평균 {money(amount / priced)}
                          </small>
                        )}
                        {priced < t.requests && <small>미확인 {count(t.requests - priced)}건</small>}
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
        {basis} · 토큰 수는 제공사 보고분만, 비용은 계산 가능한 요청만 합산해 평균을 냅니다. 검색료는
        제외합니다. 재생성 전 요청과 사용 기록이 남은 실패도 포함합니다. 방을 삭제하면 해당 통계도 사라집니다.
        실제 청구액은 제공사에서 확인하세요.
      </footer>
      {room && <TokenReceipts roomId={room} close={() => setRoom('')} />}
    </>
  )
}
