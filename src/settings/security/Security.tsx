import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ArrowRight, BookOpen, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react'
import type { SecurityStatus } from '../../../shared/securityTypes.ts'
import { request, errorText } from '../../shared/api/api.ts'
import { protectDrafts } from '../../app/jobs.tsx'
import { clearWidgetCache } from '../../widgets/ReactWidget.tsx'
import { ProtectionForm } from './Protection.tsx'
import { PairDevice } from './RemoteAccess.tsx'
import { createSessionCheck } from './sessionCheck.ts'

type Action = 'setup' | 'lock' | 'unlock' | 'configure' | 'forget' | 'pair' | 'logout'
type InitialSession = SecurityStatus & { pairError?: string }
const entryHash = /^#(echo|pair)=/
type Access = {
  status: SecurityStatus
  change: (action: Action, body?: unknown) => Promise<void>
  busy: boolean
}
const Security = createContext<Access | null>(null)
export function manualHref(status: SecurityStatus) {
  return status.bundledManual ? '/manual/' : 'https://echoai.cftm.net/'
}

export function useSecurity() {
  const value = useContext(Security)
  if (!value) throw Error('보안 상태를 확인할 수 없습니다.')
  return value
}

// Remove the single-use launch ticket before routing, and exchange it just once,
// even if React remounts the boundary during development.
export async function startSession(): Promise<InitialSession> {
  const params = entryHash.test(location.hash) ? new URLSearchParams(location.hash.slice(1)) : undefined
  if (params) history.replaceState(null, '', location.pathname + location.search)
  document.documentElement.dataset.theme = localStorage.getItem('echo-theme') === 'dark' ? 'dark' : 'light'
  const ticket = params?.get('echo')
  if (ticket && location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname))
    return request<SecurityStatus>('security/session', { ticket })

  const current = await request<SecurityStatus>('security/status')
  const code = params?.get('pair')
  if (
    current.remote &&
    !current.otpEnabled &&
    current.state === 'ticket' &&
    code &&
    location.protocol === 'https:'
  ) {
    if (!/^\d{8}$/.test(code)) return { ...current, pairError: 'QR 코드를 다시 확인하세요.' }
    try {
      return await request<SecurityStatus>('security/pair', { code })
    } catch (e) {
      return { ...current, pairError: errorText(e) }
    }
  }
  return current
}

export function SecurityBoundary({
  initial,
  children,
}: {
  initial: Promise<InitialSession>
  children: ReactNode
}) {
  const [status, setStatus] = useState<SecurityStatus>()
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  const changing = useRef(false)
  const generation = useRef(0)
  const last = useRef<SecurityStatus | undefined>(undefined)
  const channel = useRef<BroadcastChannel | null>(null)

  // Keep private content covered until React has actually removed it.
  useLayoutEffect(() => {
    if (status?.state !== 'ready') delete document.documentElement.dataset.curtain
  }, [status?.state])

  function apply(next: SecurityStatus, refreshLibrary = false) {
    const previous = last.current
    if (!previous || next.state !== previous.state || next.encryptData !== previous.encryptData) {
      protectDrafts(!!next.remote || next.encryptData, next.state !== 'ready')
      if (next.state !== 'ready') clearWidgetCache()
    }
    if (
      next.state === 'ready' &&
      previous?.state === 'ready' &&
      (refreshLibrary || next.storedKeys !== previous.storedKeys)
    )
      window.dispatchEvent(new Event('echo-refresh-library'))
    last.current = next
    if (next.state === 'ready') {
      if (document.hidden && next.remote) document.documentElement.dataset.curtain = 'hidden'
      else delete document.documentElement.dataset.curtain
    }
    if (!next.remote || previous?.state !== next.state || previous?.otpEnabled !== next.otpEnabled) report('')
    if (
      !previous ||
      (Object.keys(next) as (keyof SecurityStatus)[]).some((key) => next[key] !== previous[key])
    )
      setStatus(next)
  }

  async function change(action: Action, body: unknown = {}) {
    if (changing.current) throw Error('변경 사항을 적용하고 있습니다.')
    if (!!last.current?.remote !== (action === 'pair' || action === 'logout'))
      throw Error('현재 연결에서 사용할 수 없는 기능입니다.')
    changing.current = true
    report('')
    setBusy(true)
    ++generation.current
    try {
      const next = await request<SecurityStatus>('security/' + action, body)
      if (action === 'logout') history.replaceState(null, '', location.pathname)
      apply(next, action === 'configure' || action === 'forget')
      channel.current?.postMessage('check')
    } finally {
      changing.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    let live = true
    function bootstrap(session: Promise<InitialSession>) {
      const version = ++generation.current
      void session.then(
        ({ pairError, ...next }) => {
          if (!live || version !== generation.current) return
          apply(next)
          report(pairError ?? '')
        },
        (e) => live && version === generation.current && report(errorText(e)),
      )
    }
    bootstrap(initial)
    // Opening the launch link in a tab already on the local address can be
    // a fragment navigation. The router must never interpret a ticket as a page.
    function launch(event: HashChangeEvent) {
      if (!entryHash.test(location.hash)) return
      event.stopImmediatePropagation()
      if (last.current?.state === 'ready' || changing.current) {
        const previous = new URL(event.oldURL).hash
        history.replaceState(
          null,
          '',
          location.pathname + location.search + (entryHash.test(previous) ? '' : previous),
        )
      } else bootstrap(startSession())
    }
    window.addEventListener('hashchange', launch, true)
    return () => {
      live = false
      window.removeEventListener('hashchange', launch, true)
    }
  }, [initial])

  useEffect(() => {
    if (!status || status.demo) return
    const remote = !!status.remote
    const probe = createSessionCheck(remote)
    let retry: number | undefined
    let retried = false
    let active = false
    let lastActivity = 0
    function check() {
      if (changing.current || probe.busy() || (remote && document.hidden)) return
      window.clearTimeout(retry)
      if (remote && document.documentElement.dataset.curtain === 'hidden')
        document.documentElement.dataset.curtain = 'checking'
      const version = generation.current
      const now = Date.now()
      // On resume, GET status can distinguish an expired cookie from a lost connection.
      const touch =
        active && now - lastActivity >= 20_000 && !(remote && document.documentElement.dataset.curtain)
      if (touch) {
        lastActivity = now
        active = false
      }
      void probe.run(
        touch,
        (next) => {
          if (version !== generation.current) return
          retried = false
          apply(next)
        },
        (error) => {
          if (version !== generation.current || last.current?.state !== 'ready') return
          if (remote) {
            // Keep the same chat and its in-memory draft. Only a confirmed
            // ticket response or logout should return the phone to pairing.
            conceal()
            if (!retried && !document.hidden) {
              retried = true
              retry = window.setTimeout(check, touch ? 0 : 800)
            }
          } else if (last.current.mode === 'password') {
            apply({ ...last.current, state: 'locked' })
            report(errorText(error))
          }
        },
      )
    }
    function visibility() {
      if (!document.hidden) void check()
      else conceal()
    }
    function conceal() {
      if (remote) {
        window.clearTimeout(retry)
        probe.cancel()
      }
      if (last.current?.state === 'ready' && (remote || last.current.mode === 'password'))
        document.documentElement.dataset.curtain = document.hidden ? 'hidden' : 'checking'
    }
    function online() {
      probe.cancel()
      check()
    }
    function activity(e: Event) {
      if (
        e.isTrusted &&
        !document.hidden &&
        last.current?.state === 'ready' &&
        (last.current.remote || last.current.idleMinutes)
      )
        active = true
    }
    const events = ['keydown', 'pointerdown', 'pointermove', 'wheel']
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('echo-security')
      channel.current.onmessage = check
    }
    const timer = window.setInterval(check, status.remote || status.mode === 'password' ? 4000 : 20000)
    for (const event of events) window.addEventListener(event, activity, { passive: true })
    window.addEventListener('echo-session-check', check)
    window.addEventListener('pageshow', check)
    window.addEventListener('focus', check)
    if (status.remote) {
      window.addEventListener('pagehide', conceal)
      window.addEventListener('offline', conceal)
      window.addEventListener('online', online)
    }
    document.addEventListener('visibilitychange', visibility)
    return () => {
      probe.cancel()
      window.clearTimeout(retry)
      channel.current?.close()
      channel.current = null
      clearInterval(timer)
      for (const event of events) window.removeEventListener(event, activity)
      window.removeEventListener('echo-session-check', check)
      window.removeEventListener('pageshow', check)
      window.removeEventListener('focus', check)
      window.removeEventListener('pagehide', conceal)
      window.removeEventListener('offline', conceal)
      window.removeEventListener('online', online)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [status?.state, status?.mode, status?.demo, status?.remote])

  if (status?.state === 'ready')
    return (
      <Security.Provider value={{ status, change, busy }}>
        {children}
        {status.remote && (
          <div className="session-reconnect" role="status">
            <RefreshCw size={20} />
            <strong>PC 연결을 확인하고 있습니다</strong>
            <small>연결되면 자동으로 돌아갑니다. 오래 걸리면 Tailscale 연결을 확인하세요.</small>
          </div>
        )}
      </Security.Provider>
    )
  if (!status && !error)
    return (
      <div role="status" className="empty">
        Echo를 여는 중…
      </div>
    )
  const setup = status?.state === 'setup'
  const locked = status?.state === 'locked'
  const remote = status?.remote || (!status && location.protocol === 'https:')
  return (
    <main className="secure-gate">
      <section className={'stack secure-box' + (setup ? ' setup' : '')}>
        <div className="brand">
          <img alt="" src="/echo.svg" />
          <span>
            echo<span>.ai</span>
          </span>
          {status && !remote && (
            <a className="secure-help" href={manualHref(status)} target="_blank" rel="noreferrer">
              <BookOpen size={15} />
              사용 설명서
            </a>
          )}
        </div>
        {status?.remote ? (
          <PairDevice
            key={status.otpEnabled ? 'otp' : 'pair'}
            otpEnabled={!!status.otpEnabled}
            busy={busy}
            pair={(code) => change('pair', { code })}
          />
        ) : remote ? (
          <button type="button" className="secondary" onClick={() => location.reload()}>
            <RefreshCw size={16} /> 연결 다시 확인
          </button>
        ) : setup ? (
          <>
            <div className="secure-intro">
              <h1>내 데이터를 어떻게 보호할까요?</h1>
              <p className="hint">나중에 전체 설정의 보안 및 개인정보에서 바꿀 수 있습니다.</p>
            </div>
            <ProtectionForm status={status} busy={busy} submit={(settings) => change('setup', settings)} />
          </>
        ) : locked ? (
          <Unlock busy={busy} change={change} />
        ) : (
          <>
            <div className="secure-intro">
              <ShieldCheck size={25} />
              <h1>Echo를 다시 열어 주세요</h1>
              <p className="hint">
                Windows 작업 표시줄의 알림 영역에서 Echo AI 아이콘을 오른쪽 클릭하고 ‘브라우저 열기’를
                선택하세요. 소스에서 실행했다면 터미널에 표시된 시작 링크를 사용하세요.
              </p>
            </div>
            <button className="secondary" onClick={() => location.reload()}>
              <RefreshCw size={16} /> 연결 다시 확인
            </button>
          </>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </section>
    </main>
  )
}

function Unlock({ busy, change }: Pick<Access, 'busy' | 'change'>) {
  const [password, setPassword] = useState('')
  const [error, report] = useState('')
  const input = useRef<HTMLInputElement>(null)
  return (
    <form
      className="stack"
      onSubmit={async (event) => {
        event.preventDefault()
        report('')
        try {
          await change('unlock', { password })
        } catch (e) {
          setPassword('')
          report(errorText(e))
          input.current?.focus()
        }
      }}
    >
      <div className="secure-intro">
        <LockKeyhole size={25} />
        <h1>Echo가 잠겨 있습니다</h1>
        <p className="hint">이 PC에서 설정한 Echo 비밀번호를 입력하세요.</p>
      </div>
      <input
        autoFocus
        required
        ref={input}
        aria-label="Echo 비밀번호"
        type="password"
        autoComplete="current-password"
        placeholder="비밀번호"
        readOnly={busy}
        maxLength={256}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? '확인 중…' : '잠금 해제'} <ArrowRight size={16} />
      </button>
    </form>
  )
}
