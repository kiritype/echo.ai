import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Copy, ExternalLink, QrCode, RefreshCw, Smartphone } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type { OtpEnrollment, RemoteAction, RemoteAuthRequest, RemoteStatus } from '../../../shared/remote.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { RemoteAuth } from './RemoteAuth.tsx'

const stateLabels = {
  off: '꺼짐',
  starting: '연결 중',
  approval: '승인 대기',
  ready: '켜짐',
  failed: '연결 실패',
}
const endpoint = 'security/remote'

function Address({ origin }: { origin: string }) {
  const [copied, setCopied] = useState(false)
  const [error, report] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2200)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <>
      <div className="ai-line remote-address">
        <span>{origin}</span>
        <button
          type="button"
          className="secondary"
          onClick={async () => {
            try {
              // The pairing code stays on screen. Only copy the bookmarkable address.
              await navigator.clipboard.writeText(origin)
              setCopied(true)
              report(false)
            } catch {
              report(true)
            }
          }}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? '복사 완료' : '주소 복사'}
        </button>
      </div>
      {error && <small role="alert">주소를 선택해서 직접 복사해 주세요.</small>}
    </>
  )
}

function Connection({
  view,
  enrolling,
  pending,
  run,
}: {
  view: RemoteStatus
  enrolling: boolean
  pending: boolean
  run: (action: RemoteAction) => void
}) {
  const [now, setNow] = useState(Date.now)
  const seconds = Math.ceil(((view.expiresAt ?? 0) - now) / 1000)
  const canPair = !view.otpEnabled && !view.authError && !enrolling
  const code = canPair && seconds > 0 && view.code
  useEffect(() => {
    if (!code) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [code])
  if (!view.origin) return null
  return (
    <>
      {code && (
        <div className="remote-pair">
          <QRCodeSVG
            title="휴대폰 연결용 일회용 QR 코드"
            size={176}
            marginSize={4}
            level="M"
            value={view.origin + '/#pair=' + code}
          />
          <div className="remote-instructions">
            <strong>휴대폰으로 QR 코드를 스캔하세요.</strong>
            <small>
              이 PC와 같은 계정으로 휴대폰의 Tailscale을 켜세요. 직접 접속하려면 위 주소를 열고 아래 코드를
              입력하세요.
            </small>
            <div className="ai-line">
              <strong className="remote-digits">
                {code.slice(0, 4)} {code.slice(4)}
              </strong>
              <span className="ai-tag neutral">
                {Math.floor(seconds / 60)}분 {seconds % 60}초 남음
              </span>
            </div>
            <small>한 번만 쓸 수 있는 코드입니다. 다른 사람과 공유하지 마세요.</small>
          </div>
        </div>
      )}
      <div className="ai-line">
        <strong role="status">연결된 브라우저 {view.connected}개</strong>
        <span className="spacer" />
        {canPair && (
          <button type="button" className="secondary" disabled={pending} onClick={() => run('pair')}>
            {code ? <RefreshCw size={15} /> : <QrCode size={15} />}
            {code ? '코드 다시 받기' : '새 연결 코드 받기'}
          </button>
        )}
        {view.connected > 0 && (
          <button type="button" className="secondary" disabled={pending} onClick={() => run('revoke')}>
            모두 연결 해제
          </button>
        )}
      </div>
      <small>
        PC에서 Echo가 실행 중일 때 최대 12시간 연결됩니다. Echo를 잠그거나 외부 접속을 끄면 모든 연결이
        해제됩니다.
      </small>
    </>
  )
}

export function RemoteAccess() {
  const [view, setView] = useState<RemoteStatus>()
  const [enrollment, setEnrollment] = useState<OtpEnrollment>()
  const [pending, setPending] = useState(false)
  const [error, report] = useState('')
  const [refreshError, setRefreshError] = useState('')
  const generation = useRef(0)
  const attempts = useRef(0)
  const state = view?.state
  const enabled = state === 'ready' || state === 'starting' || state === 'approval'
  const delay = state === 'starting' || state === 'approval' ? 1000 : enabled ? 3000 : 10000
  function update(next: RemoteStatus) {
    setView(next)
    setRefreshError('')
    if (next.otpEnabled || !next.canProtect || next.authError) setEnrollment(undefined)
  }
  useEffect(() => {
    if (!enrollment) return
    const timer = window.setTimeout(() => {
      setEnrollment(undefined)
      report('등록 시간이 지났습니다. Google OTP 등록을 다시 눌러 주세요.')
    }, enrollment.expiresAt - Date.now())
    return () => clearTimeout(timer)
  }, [enrollment])
  useEffect(() => {
    if (pending) return
    const version = generation.current
    let live = true
    let checking = false
    async function refresh() {
      if (checking || document.hidden || version !== generation.current) return
      checking = true
      try {
        const next = await request<RemoteStatus>(endpoint)
        if (live && version === generation.current) update(next)
      } catch (e) {
        if (live && version === generation.current) setRefreshError(errorText(e))
      } finally {
        checking = false
      }
    }
    if (!view) void refresh()
    const timer = window.setInterval(refresh, delay)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      live = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [pending, delay])
  async function run(action: RemoteAction | RemoteAuthRequest) {
    if (pending) return
    ++generation.current
    setPending(true)
    report('')
    try {
      if (typeof action === 'string') {
        update(await request<RemoteStatus>(endpoint, { action }))
      } else if (action.action === 'begin') {
        // The registration URI is only returned by this one local request, never by polling.
        attempts.current = 0
        setEnrollment(await request<OtpEnrollment>(endpoint + '/otp', action))
      } else {
        if (action.action === 'cancel') setEnrollment(undefined)
        update(await request<RemoteStatus>(endpoint + '/otp', action))
      }
    } catch (e) {
      if (typeof action !== 'string' && action.action === 'confirm' && ++attempts.current >= 5)
        setEnrollment(undefined)
      report(errorText(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <section className="stack ai-card remote-card" aria-labelledby="remote-title">
      <div className="ai-line">
        <Smartphone size={20} />
        <h2 id="remote-title">
          <label htmlFor="remote-switch">외부 접속 · Tailscale</label>
        </h2>
        <span className="spacer" />
        <label className="ai-check" htmlFor="remote-switch">
          <span role="status" className={state === 'ready' ? 'ai-tag' : 'ai-tag neutral'}>
            {state ? stateLabels[state] : '확인 중'}
          </span>
          <input
            type="checkbox"
            id="remote-switch"
            role="switch"
            aria-labelledby="remote-title"
            checked={enabled}
            disabled={!view || pending || (!enabled && !!view.authError)}
            onChange={(event) => run(event.target.checked ? 'start' : 'stop')}
          />
        </label>
      </div>
      {!enabled && !view?.approvalUrl && (
        <p className="hint">
          같은 Tailscale 계정으로 연결한 휴대폰에서 작품·보관함·대화를 편집하거나 삭제하고 모델을 변경할 수
          있습니다. 변경 사항은 PC에도 반영됩니다. API 키와 보안 설정은 PC에서만 관리합니다.
        </p>
      )}
      {state === 'starting' && <p className="hint">이 PC에서 Tailscale Serve를 준비하고 있습니다.</p>}
      {(state === 'approval' || (state === 'failed' && view?.approvalUrl)) && (
        <div className="stack ai-approval">
          <p className="hint">
            Tailscale에서 HTTPS 사용을 승인하세요. 인증서를 발급하면 이 PC의 도메인 이름이 공개 인증서 기록에
            남습니다.{' '}
            {state === 'failed'
              ? '승인 후 외부 접속을 다시 켜세요.'
              : '승인 후 이 화면에서 연결 주소를 확인하세요.'}
          </p>
          {view?.approvalUrl && (
            <a className="ai-line" href={view.approvalUrl} target="_blank" rel="noreferrer">
              Tailscale에서 승인하기 <ExternalLink size={15} />
            </a>
          )}
        </div>
      )}
      {view?.state === 'ready' && view.origin && <Address key={view.origin} origin={view.origin} />}
      {view && <RemoteAuth view={view} enrollment={enrollment} pending={pending} run={run} />}
      {(error || refreshError || view?.error) && (
        <p className="error" role="alert">
          {error || refreshError || view?.error}
        </p>
      )}
      {view?.state === 'ready' && (
        <Connection view={view} enrolling={!!enrollment} pending={pending} run={run} />
      )}
    </section>
  )
}

export function PairDevice({
  otpEnabled,
  busy,
  pair,
}: {
  otpEnabled: boolean
  busy: boolean
  pair: (code: string) => Promise<void>
}) {
  const [code, setCode] = useState('')
  const [error, report] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const digits = otpEnabled ? 6 : 8
  return (
    <form
      className="stack remote-login"
      onSubmit={async (event) => {
        event.preventDefault()
        if (busy || code.length !== digits) return
        report('')
        try {
          await pair(code)
        } catch (e) {
          setCode('')
          report(errorText(e))
          input.current?.focus()
        }
      }}
    >
      <div className="secure-intro">
        <Smartphone size={25} />
        <h1>내 PC에 연결</h1>
        <p className="hint">
          {otpEnabled
            ? 'Google Authenticator에서 Echo AI의 6자리 코드를 입력하세요. 이미 쓴 코드는 다음 코드로 바뀔 때까지 기다려 주세요.'
            : 'PC의 Echo에서 전체 설정 → 보안 및 개인정보 → 외부 접속을 열고 QR 코드를 스캔하거나 일회용 코드를 입력하세요.'}
        </p>
      </div>
      <input
        ref={input}
        aria-label={otpEnabled ? 'Google OTP 코드 6자리' : '일회용 연결 코드 8자리'}
        type="text"
        inputMode="numeric"
        enterKeyHint="go"
        autoComplete="one-time-code"
        placeholder={otpEnabled ? 'Google OTP 코드 6자리' : '연결 코드 8자리'}
        value={code}
        readOnly={busy}
        required
        onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, digits))}
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="primary" type="submit" disabled={busy || code.length !== digits}>
        {busy ? '확인 중…' : '연결하기'} <ArrowRight size={16} />
      </button>
    </form>
  )
}
