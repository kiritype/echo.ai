import { t, locale, providerName } from '../../i18n/index.ts'
import { useEffect, useState } from 'react'
import { ArrowRight, Database, KeyRound, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react'
import type { UsageEntry } from '../../../shared/securityTypes.ts'
import { request } from '../../shared/api/api.ts'
import { errorFeedback, useFeedback } from '../feedback.ts'
import { isProvider } from '../models/ProviderMark.tsx'
import { Modal } from '../../shared/ui/Modal.tsx'
import { ProtectionForm, protections } from './Protection.tsx'
import { RemoteAccess } from './RemoteAccess.tsx'
import { useSecurity } from './Security.tsx'

const roleLabel = () => ({
  chat: t('common.chat'),
  memory: t('common.memoryAndRelationships'),
  models: t('security.activity.modelList'),
  credits: t('security.activity.balanceCheck'),
})
const dateFormat = () =>
  new Intl.DateTimeFormat(locale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

function UsageHistory() {
  const dates = dateFormat()
  const roles = roleLabel()
  const [entries, setEntries] = useState<UsageEntry[]>()
  const [error, report] = useFeedback()
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let live = true
    request<{ entries: UsageEntry[] }>('security/usage')
      .then((result) => {
        if (live) setEntries(result.entries)
      })
      .catch((e) => {
        if (live) report(errorFeedback(e))
      })
    return () => {
      live = false
    }
  }, [revision])
  return (
    <section className="stack ai-card">
      <div className="ai-line">
        <h2>{t('security.activity.externalApi')}</h2>
        <span className="spacer" />
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setEntries(undefined)
            report('')
            refresh(revision + 1)
          }}
        >
          <RefreshCw size={15} />
          {t('security.activity.refresh')}
        </button>
      </div>
      <small>{t('security.activity.retentionHint')}</small>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : !entries?.length ? (
        <div role="status" className="ai-quiet">
          {entries ? t('security.activity.empty') : t('security.activity.loading')}
        </div>
      ) : (
        <ul className="secure-history">
          {entries.map(({ provider, model, at, role }, index) => (
            <li key={index}>
              <div>
                <strong>{isProvider(provider) ? providerName(provider) : provider}</strong>
                {model && <small>{model}</small>}
              </div>
              <span className="ai-tag neutral">{roles[role]}</span>
              <small>{dates.format(at)}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

type Props = { dirty: boolean; pending: boolean; connections: () => void }

export function SecurityPanel({ dirty, pending, connections }: Props) {
  const { status, busy, change } = useSecurity()
  const [editing, edit] = useState(false)
  const [revision, refresh] = useState(0)
  const [error, report] = useFeedback()
  const [message, notify] = useFeedback()
  const protectedMode = status.mode === 'password'
  const { title, icon: Icon } = protections[status.mode]
  const blocked = dirty || pending || busy
  async function forget() {
    if (!confirm(t('security.keys.confirmClearAll'))) return
    report('')
    notify('')
    try {
      await change('forget')
      notify('security.keys.cleared')
    } catch (e) {
      report(errorFeedback(e))
    }
  }
  if (status.remote) return null
  return (
    <div className="ai-page stack secure-panel">
      <div className="ai-line ai-title">
        <h1>{t('settings.navigation.security')}</h1>
      </div>
      {status.demo ? (
        <p className="hint">{t('security.protection.demoUnavailable')}</p>
      ) : (
        <>
          {status.hasLegacy && (
            <p className="ai-caution" role="alert">
              {t('security.protection.legacyFiles')}
            </p>
          )}
          {(dirty || pending) && (
            <p className="ai-caution" role="status">
              {dirty ? t('security.protection.resolveDrafts') : t('security.protection.waitForJobs')}
            </p>
          )}
          <section className="stack ai-card">
            <div className="ai-line">
              <Icon size={20} />
              <h2>{title}</h2>
              <span className="spacer" />
              <button
                type="button"
                className="secondary"
                disabled={blocked}
                onClick={() => {
                  report('')
                  notify('')
                  edit(true)
                }}
              >
                {protectedMode
                  ? t('security.protection.editPasswordAndLock')
                  : t('security.protection.changeMethod')}
              </button>
            </div>
            <div className="secure-item">
              <LockKeyhole size={17} />
              <div>
                <strong>{t('security.lock.title')}</strong>
                <small>
                  {protectedMode
                    ? (status.idleMinutes
                        ? t('security.lock.autoLockMinutes', status.idleMinutes)
                        : t('security.lock.autoLockOff')) +
                      (status.lockOnWindows ? t('security.lock.windowsLinked') : '')
                    : t('security.lock.passwordRequired')}
                </small>
              </div>
              <span className={'ai-tag' + (protectedMode ? '' : ' neutral')}>
                {protectedMode ? t('security.password.label') : t('common.off')}
              </span>
            </div>
            <div className="secure-item">
              <Database size={17} />
              <div>
                <strong>{t('security.data.local')}</strong>
                <small>{t('security.data.scope')}</small>
              </div>
              <span className={'ai-tag' + (status.encryptData ? '' : ' neutral')}>
                {status.encryptData ? t('security.data.encrypted') : t('security.data.plainText')}
              </span>
            </div>
            {status.encryptData && <small>{t('security.data.backupWarning')}</small>}
          </section>
          <RemoteAccess key={revision} />
          <section className="stack ai-card">
            <div className="ai-line">
              <KeyRound size={19} />
              <h2>{t('security.keys.storage')}</h2>
              <span className={'ai-tag' + (status.rememberKeys ? '' : ' neutral')}>
                {status.rememberKeys ? t('security.keys.encrypted') : t('security.keys.sessionOnly')}
              </span>
            </div>
            <p className="hint">
              {status.rememberKeys
                ? t('security.keys.savedCount', status.storedKeys)
                : t('security.keys.lifetimeHint')}
              {t('security.keys.revocationHint')}
            </p>
            <div className="ai-line">
              <button className="secondary" type="button" onClick={connections}>
                {t('security.keys.manageConnections')}
                <ArrowRight size={15} />
              </button>
              <button className="secondary" type="button" disabled={blocked} onClick={forget}>
                {t('security.keys.clearAll')}
              </button>
            </div>
          </section>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="hint ai-line" role="status">
              <ShieldCheck size={16} />
              {message}
            </p>
          )}
          <UsageHistory />
          {editing && (
            <Modal title={t('security.protection.changeMethod')} close={() => !busy && edit(false)}>
              <ProtectionForm
                status={status}
                busy={blocked}
                submit={async (config) => {
                  await change('configure', config)
                  refresh((value) => value + 1)
                  edit(false)
                  notify('security.status.applied')
                }}
              />
            </Modal>
          )}
        </>
      )}
    </div>
  )
}
