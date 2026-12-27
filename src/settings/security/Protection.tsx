import { t } from '../../i18n/index.ts'
import { useState } from 'react'
import { ArrowRight, Check, Clock3, KeyRound, LockKeyhole, Monitor, ShieldCheck } from 'lucide-react'
import type { SecurityConfig, SecurityMode, SecurityStatus } from '../../../shared/securityTypes.ts'
import { errorFeedback, useFeedback } from '../feedback.ts'

export const protections = {
  windows: {
    get title() {
      return t('security.protection.personalPc')
    },
    icon: Monitor,
    get detail() {
      return t('security.protection.windowsHint')
    },
  },
  password: {
    get title() {
      return t('security.protection.password')
    },
    icon: LockKeyhole,
    get detail() {
      return t('security.protection.passwordHint')
    },
  },
  session: {
    get title() {
      return t('security.protection.sessionOnly')
    },
    icon: Clock3,
    get detail() {
      return t('security.protection.sessionHint')
    },
  },
} as const
const modes = Object.keys(protections) as SecurityMode[]

type FormProps = {
  status: SecurityStatus
  busy: boolean
  submit: (value: SecurityConfig) => Promise<void>
}

export function ProtectionForm({ status, busy, submit }: FormProps) {
  const initial = status.state === 'setup'
  const [mode, select] = useState<SecurityMode>(
    initial ? (status.windows ? 'windows' : 'session') : status.mode,
  )
  const [remember, setRemember] = useState(initial || status.mode === 'session' || status.rememberKeys)
  const [encrypted, setEncrypted] = useState(status.encryptData)
  const [idleMinutes, setMinutes] = useState(status.mode === 'password' ? status.idleMinutes : 15)
  const [lockOnWindows, setWindows] = useState(
    status.mode === 'password' ? status.lockOnWindows : status.windows,
  )
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, report] = useFeedback()
  const master = mode === 'password'
  const wasProtected = !initial && status.mode === 'password'
  const encryptData = master || (mode === 'windows' && encrypted)
  const rememberKeys = mode !== 'session' && remember
  const decrypt = status.encryptData && !encryptData
  const migrate =
    status.hasData && (encryptData !== status.encryptData || (encryptData && mode !== status.mode))
  const change =
    initial ||
    status.mode !== mode ||
    encryptData !== status.encryptData ||
    rememberKeys !== status.rememberKeys ||
    (master && (password || idleMinutes !== status.idleMinutes || lockOnWindows !== status.lockOnWindows))

  async function save() {
    if (!change || busy) return
    if (master && password !== repeat) return report('security.protection.passwordsDiffer')
    if (master && (!wasProtected || password) && password.trim().length < 10)
      return report('common.invalidPassword')
    if (decrypt && !confirm(t('security.protection.confirmDecryption'))) return
    if (
      !initial &&
      status.rememberKeys &&
      !rememberKeys &&
      status.storedKeys > 0 &&
      !confirm(t('security.protection.confirmClearKeys'))
    )
      return
    report('')
    try {
      await submit({
        mode,
        encryptData,
        rememberKeys,
        idleMinutes: master ? idleMinutes : 0,
        lockOnWindows: master && status.windows && lockOnWindows,
        ...(wasProtected && { currentPassword: current }),
        ...(master && password && { password }),
      })
    } catch (e) {
      report(errorFeedback(e))
      setCurrent('')
    }
  }

  return (
    <form
      className="stack"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <fieldset className="stack secure-fields" disabled={busy}>
        <div className="secure-options" role="radiogroup" aria-label={t('security.protection.method')}>
          {modes.map((key) => {
            if (key === 'windows' && !status.windows) return null
            const { title, icon: Icon, detail } = protections[key]
            return (
              <label key={key} className={'secure-choice' + (mode === key ? ' selected' : '')}>
                <input
                  type="radio"
                  name="mode"
                  value={key}
                  checked={key === mode}
                  aria-label={title}
                  onChange={() => {
                    select(key)
                    setPassword('')
                    setRepeat('')
                    report('')
                  }}
                />
                <span className="secure-icon">
                  <Icon size={20} />
                </span>
                <span>
                  <b>{title}</b>
                  {initial && key === 'windows' && (
                    <span className="secure-label">{t('security.protection.recommended')}</span>
                  )}
                  <small>{detail}</small>
                </span>
              </label>
            )
          })}
        </div>

        {wasProtected && (
          <label className="field">
            {t('security.password.current')}
            <input
              type="password"
              autoComplete="current-password"
              value={current}
              required
              maxLength={256}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </label>
        )}
        {master && (
          <>
            <div className="fields">
              <label className="field">
                {wasProtected ? t('security.password.newPassword') : t('security.password.label')}
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    wasProtected ? t('security.password.keepCurrent') : t('security.password.minimumLength')
                  }
                  required={!wasProtected}
                  minLength={10}
                  maxLength={256}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <label className="field">
                {wasProtected ? t('security.password.confirmNew') : t('security.password.confirm')}
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={t('setup.connection.reenter')}
                  required={!wasProtected || !!password}
                  maxLength={256}
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              </label>
            </div>
            <p className="ai-caution">{t('security.password.recoveryWarning')}</p>
            <div className="ai-line">
              <label className="secure-idle">
                {t('security.lock.automatic')}
                <select value={idleMinutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                  {[0, 5, 15, 30, 60].map((minutes) => (
                    <option value={minutes} key={minutes}>
                      {minutes ? t('security.lock.afterMinutes', minutes) : t('common.disabled')}
                    </option>
                  ))}
                </select>
              </label>
              {status.windows && (
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={lockOnWindows}
                    onChange={(e) => setWindows(e.target.checked)}
                  />
                  {t('security.lock.withWindows')}
                </label>
              )}
            </div>
            <small>{t('security.lock.draftWarning')}</small>
          </>
        )}
        {mode !== 'session' && (
          <div className="secure-checks">
            <label className="ai-check">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <KeyRound size={15} />
              {t('security.protection.encryptKeys')}
            </label>
            {!remember && <small>{t('security.protection.reauthorizeHint')}</small>}
            {mode === 'windows' && (
              <>
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={encrypted}
                    onChange={(e) => setEncrypted(e.target.checked)}
                  />
                  <ShieldCheck size={15} />
                  {t('security.protection.encryptData')}
                </label>
                <small>{t('security.protection.sharedAccountHint')}</small>
              </>
            )}
          </div>
        )}
        {decrypt && <p className="ai-caution">{t('security.protection.decryptionHint')}</p>}
        {migrate && encryptData && <p className="ai-caution">{t('security.protection.migrationWarning')}</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={!change}>
          {busy
            ? t('security.protection.applying')
            : initial
              ? t('security.protection.continue')
              : t('security.protection.applyChanges')}
          {initial ? <ArrowRight size={17} /> : <Check size={17} />}
        </button>
      </fieldset>
    </form>
  )
}
