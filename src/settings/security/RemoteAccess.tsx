import { localizeMessage, t } from '../../i18n/index.ts'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Copy, ExternalLink, QrCode, RefreshCw, Smartphone } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type { OtpEnrollment, RemoteAction, RemoteAuthRequest, RemoteStatus } from '../../../shared/remote.ts'
import { request } from '../../shared/api/api.ts'
import { errorFeedback, useFeedback } from '../feedback.ts'
import { RemoteAuth } from './RemoteAuth.tsx'

const stateLabels = () => ({
  off: t('common.off'),
  starting: t('app.connecting'),
  approval: t('security.remote.awaitingApproval'),
  ready: t('context.search.enabled'),
  failed: t('security.remote.failed'),
})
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
          {copied ? t('security.remote.copied') : t('security.remote.copyAddress')}
        </button>
      </div>
      {error && <small role="alert">{t('security.remote.manualCopy')}</small>}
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
            title={t('security.remote.pairingQr')}
            size={176}
            marginSize={4}
            level="M"
            value={view.origin + '/#pair=' + code}
          />
          <div className="remote-instructions">
            <strong>{t('security.remote.scanQr')}</strong>
            <small>{t('security.remote.tailscaleInstructions')}</small>
            <div className="ai-line">
              <strong className="remote-digits">
                {code.slice(0, 4)} {code.slice(4)}
              </strong>
              <span className="ai-tag neutral">
                {t('security.remote.codeRemaining', Math.floor(seconds / 60), seconds % 60)}
              </span>
            </div>
            <small>{t('security.remote.privateCode')}</small>
          </div>
        </div>
      )}
      <div className="ai-line">
        <strong role="status">{t('security.remote.connectedBrowsers', view.connected)}</strong>
        <span className="spacer" />
        {canPair && (
          <button type="button" className="secondary" disabled={pending} onClick={() => run('pair')}>
            {code ? <RefreshCw size={15} /> : <QrCode size={15} />}
            {code ? t('security.remote.renewCode') : t('security.remote.getCode')}
          </button>
        )}
        {view.connected > 0 && (
          <button type="button" className="secondary" disabled={pending} onClick={() => run('revoke')}>
            {t('security.remote.disconnectAll')}
          </button>
        )}
      </div>
      <small>{t('security.remote.sessionDuration')}</small>
    </>
  )
}

export function RemoteAccess() {
  const [view, setView] = useState<RemoteStatus>()
  const [enrollment, setEnrollment] = useState<OtpEnrollment>()
  const [pending, setPending] = useState(false)
  const [error, report] = useFeedback()
  const [refreshError, setRefreshError] = useFeedback()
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
      report('security.otp.enrollmentExpired')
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
        if (live && version === generation.current) setRefreshError(errorFeedback(e))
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
      report(errorFeedback(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <section className="stack ai-card remote-card" aria-labelledby="remote-title">
      <div className="ai-line">
        <Smartphone size={20} />
        <h2 id="remote-title">
          <label htmlFor="remote-switch">{t('security.remote.title')}</label>
        </h2>
        <span className="spacer" />
        <label className="ai-check" htmlFor="remote-switch">
          <span role="status" className={state === 'ready' ? 'ai-tag' : 'ai-tag neutral'}>
            {state ? stateLabels()[state] : t('security.remote.checking')}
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
      {!enabled && !view?.approvalUrl && <p className="hint">{t('security.remote.mobilePermissions')}</p>}
      {state === 'starting' && <p className="hint">{t('security.remote.preparingServe')}</p>}
      {(state === 'approval' || (state === 'failed' && view?.approvalUrl)) && (
        <div className="stack ai-approval">
          <p className="hint">
            {t('security.remote.httpsApproval')}
            {state === 'failed'
              ? t('security.remote.enableAfterApproval')
              : t('security.remote.checkAddress')}
          </p>
          {view?.approvalUrl && (
            <a className="ai-line" href={view.approvalUrl} target="_blank" rel="noreferrer">
              {t('security.remote.approveInTailscale')}
              <ExternalLink size={15} />
            </a>
          )}
        </div>
      )}
      {view?.state === 'ready' && view.origin && <Address key={view.origin} origin={view.origin} />}
      {view && <RemoteAuth view={view} enrollment={enrollment} pending={pending} run={run} />}
      {(error || refreshError || view?.error) && (
        <p className="error" role="alert">
          {error || refreshError || localizeMessage(view?.error)}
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
  const [error, report] = useFeedback()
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
          report(errorFeedback(e))
          input.current?.focus()
        }
      }}
    >
      <div className="secure-intro">
        <Smartphone size={25} />
        <h1>{t('security.pair.connectToPc')}</h1>
        <p className="hint">{otpEnabled ? t('security.pair.otpHint') : t('security.pair.pairingHint')}</p>
      </div>
      <input
        ref={input}
        aria-label={otpEnabled ? t('security.pair.otpCode') : t('security.pair.oneTimeCode')}
        type="text"
        inputMode="numeric"
        enterKeyHint="go"
        autoComplete="one-time-code"
        placeholder={otpEnabled ? t('security.pair.otpCode') : t('security.pair.connectionCode')}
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
        {busy ? t('security.pair.verifying') : t('security.pair.connect')} <ArrowRight size={16} />
      </button>
    </form>
  )
}
