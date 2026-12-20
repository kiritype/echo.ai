import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { RefreshCw, TriangleAlert } from 'lucide-react'
import type { RouterRevision } from '../../shared/jobs.ts'
import { routerTargets, type RouterCredit } from '../../shared/models/openRouterCredits.ts'
import type { Settings } from '../../shared/types.ts'
import { request } from '../shared/api/api.ts'

type Amount = Extract<RouterCredit, { balanceUsd: number }>
type Reading = { value?: Amount; error?: 'auth' | 'unavailable' }
type Target = ReturnType<typeof routerTargets>[number]
type Readings = { scope: string; entries: Reading[] }
const Balance = createContext<ReactNode>(null)

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 4,
})
function amount(value: number) {
  if (value !== 0 && Math.abs(value) < 0.0001) return value < 0 ? '−<$0.0001' : '<$0.0001'
  return dollars.format(value)
}

export function balanceReadings(targets: Target[], results: RouterCredit[], previous: Reading[]): Reading[] {
  return targets.map(({ connectionId }, i) => {
    const result = results.find((row) => row.connectionId === connectionId)
    if (result && 'balanceUsd' in result) return { value: result }
    // Never keep an amount for a missing or unauthorized account.
    if (!result || result.error === 'auth') return { error: result?.error ?? 'unavailable' }
    return { value: previous[i]?.value, error: result.error }
  })
}

export function BalanceButton({
  targets,
  entries,
  busy,
  refresh,
}: {
  targets: Target[]
  entries: Reading[]
  busy: boolean
  refresh: () => void
}) {
  const failed = entries.some((entry) => entry.error)
  const lines = targets.map(({ name, role }, i) => {
    const { value, error } = entries[i] ?? {}
    const label = role === 'memory' ? '기억' : targets.length > 1 ? '대화' : ''
    const status = error === 'auth' ? '조회 권한 확인 필요' : error ? '조회 실패' : ''
    const text = value
      ? (error ? '이전 ' : '') + amount(value.balanceUsd)
      : error
        ? error === 'auth'
          ? '권한 확인'
          : '조회 실패'
        : '조회 중'
    const detail = [
      label,
      name,
      status,
      text,
      value?.grantUsd !== undefined && '별도 지급 잔액 ' + amount(value.grantUsd),
      value && new Date(value.checkedAt).toLocaleString('ko-KR') + ' 확인',
    ]
      .filter(Boolean)
      .join(' · ')
    return { label, text, detail, error }
  })
  const title = ['OpenRouter 계정 잔액', ...lines.map((line) => line.detail), '잔액 새로고침'].join('\n')
  return (
    <button
      type="button"
      className="router-balance"
      title={title}
      aria-label={title}
      aria-busy={busy}
      disabled={busy}
      onClick={refresh}
    >
      <span className="router-service">OpenRouter</span>
      <span className="router-amounts" aria-live="polite" aria-atomic="true">
        {lines.map(({ label, text, error }, i) => (
          <span key={targets[i].connectionId} className={error ? 'router-warning' : undefined}>
            {label && <small>{label} </small>}
            {text}
          </span>
        ))}
      </span>
      {failed ? <TriangleAlert className="router-warning" size={14} /> : <RefreshCw size={13} />}
    </button>
  )
}

// Keep a single subscription above the page switch, including the compact chat header.
export function RouterBalanceProvider({
  settings,
  revision,
  children,
}: {
  settings: Settings
  revision?: RouterRevision
  children: ReactNode
}) {
  const targets = routerTargets(settings)
  const scope =
    targets.length && revision
      ? JSON.stringify([revision.assignment, ...targets.map((t) => t.connectionId)])
      : ''
  const [state, setState] = useState<Readings>()
  const [busy, setBusy] = useState(false)
  const [manual, update] = useState(0)
  const refresh = () => update((n) => n + 1)
  const completed = revision?.completed
  const lastCall = useRef<RouterRevision | undefined>(undefined)
  useEffect(() => {
    if (!scope) {
      setState(undefined)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    let timer: number | undefined
    async function load(recheck: boolean) {
      setBusy(true)
      const rows = await request<RouterCredit[]>('openrouter/credits', undefined, signal).catch(() =>
        targets.map(({ connectionId }) => ({
          connectionId,
          error: 'unavailable' as const,
        })),
      )
      if (signal.aborted) return
      setState((old) => ({
        scope,
        entries: balanceReadings(targets, rows, old?.scope === scope ? old.entries : []),
      }))
      setBusy(false)
      // Charges can post just after the response. One trailing read covers a
      // burst of completions, without continuously polling the account.
      if (recheck && rows.some((row) => !('error' in row) || row.error !== 'auth'))
        timer = window.setTimeout(() => void load(false), 4000)
    }
    const changed =
      lastCall.current?.assignment === revision?.assignment && lastCall.current?.completed !== completed
    lastCall.current = revision
    void load(changed && !!completed)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [scope, completed, manual])
  const button = targets.length ? (
    <BalanceButton
      targets={targets}
      busy={busy || !scope}
      entries={state?.scope === scope ? state.entries : []}
      refresh={refresh}
    />
  ) : null
  return <Balance.Provider value={button}>{children}</Balance.Provider>
}

export function RouterBalance() {
  return useContext(Balance)
}
