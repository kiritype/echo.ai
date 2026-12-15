import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react'
import type { SecurityStatus } from '../securityTypes.ts'
import { request, errorText } from './api.ts'
import { protectDrafts } from './jobs.tsx'
import { clearWidgetCache } from './ReactWidget.tsx'
import { ProtectionForm } from './Protection.tsx'
import './security.css'

type Action = 'setup' | 'lock' | 'unlock' | 'configure' | 'forget'
type Access = {
  status: SecurityStatus
  change: (action: Action, body?: unknown) => Promise<void>
  busy: boolean
}
const Security = createContext<Access | null>(null)
export function useSecurity() {
  const value = useContext(Security)
  if (!value) throw Error('보안 상태를 확인할 수 없습니다.')
  return value
}

// Remove the single-use launch ticket before routing, and exchange it just once,
// even if React remounts the boundary during development.
export function startSession() {
  document.documentElement.dataset.theme = localStorage.getItem('echo-theme') === 'dark' ? 'dark' : 'light'
  if (location.hash.startsWith('#echo=')) {
    const ticket = new URLSearchParams(location.hash.slice(1)).get('echo')
    history.replaceState(null, '', location.pathname + location.search)
    return request<SecurityStatus>('security/session', { ticket })
  }
  return request<SecurityStatus>('security/status')
}

export function SecurityBoundary({
  initial,
  children,
}: {
  initial: Promise<SecurityStatus>
  children: ReactNode
}) {
  const [status, setStatus] = useState<SecurityStatus>()
  const [error, report] = useState('')
  const [busy, setBusy] = useState(false)
  const changing = useRef(false)
  const generation = useRef(0)
  const last = useRef<SecurityStatus | undefined>(undefined)
  const channel = useRef<BroadcastChannel | null>(null)

  function apply(next: SecurityStatus, refreshLibrary = false) {
    const previous = last.current
    if (!previous || next.state !== previous.state || next.encryptData !== previous.encryptData) {
      protectDrafts(next.encryptData, next.state !== 'ready')
      if (next.state !== 'ready') clearWidgetCache()
    }
    if (
      next.state === 'ready' &&
      previous?.state === 'ready' &&
      (refreshLibrary || next.storedKeys !== previous.storedKeys)
    )
      window.dispatchEvent(new Event('echo-refresh-library'))
    last.current = next
    if (!document.hidden || next.state !== 'ready') delete document.documentElement.dataset.curtain
    report('')
    if (
      !previous ||
      (Object.keys(next) as (keyof SecurityStatus)[]).some((key) => next[key] !== previous[key])
    )
      setStatus(next)
  }

  async function change(action: Action, body: unknown = {}) {
    if (changing.current) throw Error('변경 사항을 적용하고 있습니다.')
    changing.current = true
    setBusy(true)
    ++generation.current
    try {
      const next = await request<SecurityStatus>('security/' + action, body)
      apply(next, action === 'configure' || action === 'forget')
      channel.current?.postMessage('check')
    } finally {
      changing.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    let live = true
    function bootstrap(session: Promise<SecurityStatus>) {
      const version = ++generation.current
      void session.then(
        (next) => live && version === generation.current && apply(next),
        (e) => live && version === generation.current && report(errorText(e)),
      )
    }
    bootstrap(initial)
    // Opening the launch link in a tab already on the local address can be
    // a fragment navigation. The router must never interpret a ticket as a page.
    function launch(event: HashChangeEvent) {
      if (!location.hash.startsWith('#echo=')) return
      event.stopImmediatePropagation()
      if (last.current?.state === 'ready' || changing.current) {
        const previous = new URL(event.oldURL).hash
        history.replaceState(
          null,
          '',
          location.pathname + location.search + (previous.startsWith('#echo=') ? '' : previous),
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
    let live = true
    let checking = false
    let active = false
    let lastActivity = 0
    async function check() {
      if (changing.current || checking) return
      checking = true
      const version = generation.current
      const now = Date.now()
      const touch = active && now - lastActivity >= 20_000
      if (touch) {
        lastActivity = now
        active = false
      }
      try {
        const next = await request<SecurityStatus>(
          touch ? 'security/activity' : 'security/status',
          touch ? {} : undefined,
        )
        if (live && version === generation.current) apply(next)
      } catch (e) {
        if (
          live &&
          version === generation.current &&
          last.current?.mode === 'password' &&
          last.current.state === 'ready'
        ) {
          // Do not leave personal data visible when the server is no longer available.
          apply({ ...last.current, state: 'locked' })
          report(errorText(e))
        }
      } finally {
        checking = false
      }
    }
    function visibility() {
      if (!document.hidden) void check()
      else if (last.current?.mode === 'password') document.documentElement.dataset.curtain = 'true'
    }
    function activity(e: Event) {
      if (e.isTrusted && !document.hidden && last.current?.state === 'ready' && last.current.idleMinutes)
        active = true
    }
    const events = ['keydown', 'pointerdown', 'pointermove', 'wheel']
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('echo-security')
      channel.current.onmessage = check
    }
    const timer = window.setInterval(check, status.mode === 'password' ? 4000 : 20000)
    for (const event of events) window.addEventListener(event, activity, { passive: true })
    window.addEventListener('echo-session-check', check)
    window.addEventListener('pageshow', check)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      live = false
      channel.current?.close()
      channel.current = null
      clearInterval(timer)
      for (const event of events) window.removeEventListener(event, activity)
      window.removeEventListener('echo-session-check', check)
      window.removeEventListener('pageshow', check)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [status?.state, status?.mode, status?.demo])

  if (status?.state === 'ready')
    return <Security.Provider value={{ status, change, busy }}>{children}</Security.Provider>
  if (!status && !error)
    return (
      <div role="status" className="empty">
        Echo를 여는 중…
      </div>
    )
  const setup = status?.state === 'setup'
  const locked = status?.state === 'locked'
  return (
    <main className="secure-gate">
      <section className={'stack secure-box' + (setup ? ' setup' : '')}>
        <div className="brand">
          <img alt="" src="/echo.svg" />
          <span>
            echo<span>.ai</span>
          </span>
        </div>
        {setup ? (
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
              <h1>실행 창에서 Echo를 열어 주세요</h1>
              <p className="hint">
                Echo.exe에서 ‘브라우저 열기’를 누르세요. 직접 서버를 실행했다면 터미널에 표시된 시작 링크를
                사용하세요.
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
