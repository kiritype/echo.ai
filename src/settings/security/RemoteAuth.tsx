import { localizeMessage, t } from '../../i18n/index.ts'
import { useRef, useState } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type { OtpEnrollment, RemoteAuthRequest, RemoteStatus } from '../../../shared/remote.ts'

type Props = {
  view: RemoteStatus
  enrollment?: OtpEnrollment
  pending: boolean
  run: (action: RemoteAuthRequest) => void
}

function Registration({ uri, pending, run }: Pick<Props, 'pending' | 'run'> & { uri: string }) {
  const [code, setCode] = useState('')
  const input = useRef<HTMLInputElement>(null)
  return (
    <form
      className="remote-pair remote-registration"
      onSubmit={(event) => {
        event.preventDefault()
        if (pending || code.length !== 6) return
        run({ action: 'confirm', code })
        setCode('')
        input.current?.focus()
      }}
    >
      <QRCodeSVG title={t('security.otp.enrollmentQr')} size={196} marginSize={4} level="M" value={uri} />
      <div className="remote-instructions">
        <strong>{t('security.otp.enroll')}</strong>
        <small>{t('security.otp.scanInstructions')}</small>
        <small>{t('security.otp.enrollmentWarning')}</small>
        <input
          ref={input}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label={t('security.otp.verificationCode')}
          placeholder={t('security.otp.verificationCode')}
          value={code}
          readOnly={pending}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          required
        />
        <div className="ai-line">
          <button className="primary" type="submit" disabled={pending || code.length !== 6}>
            <Check size={15} />
            {t('security.otp.confirmEnrollment')}
          </button>
          <button
            className="secondary"
            type="button"
            disabled={pending}
            onClick={() => run({ action: 'cancel' })}
          >
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </form>
  )
}

export function RemoteAuth({ view, enrollment, pending, run }: Props) {
  function disable() {
    const prompt = view.authError ? t('security.otp.confirmReset') : t('security.otp.confirmRemoval')
    if (confirm(prompt)) run({ action: 'disable' })
  }
  if (view.authError)
    return (
      <div className="ai-line">
        <p role="alert" className="error">
          {localizeMessage(view.authError)}
        </p>
        <button type="button" className="secondary" disabled={pending} onClick={disable}>
          {t('security.remote.resetAuth')}
        </button>
      </div>
    )
  if (!view.canProtect) return <small>{t('security.remote.protectionRequired')}</small>
  return (
    <>
      <div className="remote-options">
        <label className="ai-check">
          <input
            id="remote-auto-start"
            type="checkbox"
            checked={view.autoStart}
            disabled={pending}
            onChange={(event) => run({ action: 'auto-start', enabled: event.target.checked })}
          />
          {t('security.remote.autoStart')}
        </label>
        <small>{t('security.remote.autoStartHint')}</small>
      </div>
      {enrollment ? (
        <Registration uri={enrollment.uri} pending={pending} run={run} />
      ) : (
        <div className="ai-line remote-auth">
          <div>
            <strong role="status">
              {view.otpEnabled ? t('security.otp.enabled') : t('security.otp.mobileSignIn')}
            </strong>
            <small>
              {view.otpEnabled ? t('security.otp.signInInstructions') : t('security.otp.pairingBenefit')}
            </small>
          </div>
          {view.otpEnabled ? (
            <button type="button" className="secondary" disabled={pending} onClick={disable}>
              {t('security.otp.remove')}
            </button>
          ) : (
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => run({ action: 'begin' })}
            >
              <ShieldCheck size={15} />
              {t('security.otp.registerButton')}
            </button>
          )}
        </div>
      )}
    </>
  )
}
