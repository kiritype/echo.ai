import { readDevicePreference, saveDevicePreference } from '../../shared/devicePreferences.ts'
import { providerName, t } from '../../i18n/index.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Check, ExternalLink, Send } from 'lucide-react'
import { keyMask, type Catalog, type ModelConnection, type Settings } from '../../../shared/types.ts'
import { connectedSettings, consentScope } from '../../../shared/models/modelRoutes.ts'
import { intervalLabel } from '../../chat/memory/memorySchedule.ts'
import { errorFeedback, useFeedback } from '../feedback.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
import { RouteLink } from '../../shared/ui/RouteLink.tsx'
import { useSecurity } from '../security/Security.tsx'
import { newConnection, OpenRouterApproval, useCatalogs } from './ModelConnections.tsx'
import { ProviderMark, quickProviders, type QuickProvider } from './ProviderMark.tsx'
import { TutorialPrices } from './TutorialPrices.tsx'
import {
  initialModels,
  offerTutorial,
  tutorialDraft,
  tutorialOptions,
  tutorialPayload,
  type Service,
  type Selection,
} from './tutorial.ts'

type Props = {
  library: Catalog
  saveSettings: (settings: Settings, baseRevision?: string) => Promise<void>
  connect: (provider: QuickProvider) => void
  example: () => void
}
const services = ['google', 'openrouter'] as const
const marker = 'echo-model-tutorial'
const steps = () => [
  t('setup.step.service'),
  t('setup.step.connection'),
  t('setup.step.model'),
  t('setup.step.complete'),
]
const emptySelection = { chat: '', memory: '' }

function existing(library: Catalog, service: Service) {
  return connectedSettings(library.settings).connections.find(
    (c) => c.provider === service && (!c.baseUrl || c.baseUrl === library.defaults[service]),
  )
}

export function FirstSetup(props: Props) {
  const { library, connect } = props
  const { status } = useSecurity()
  const [skipped, skip] = useState(() => readDevicePreference('echo-start') === 'skip')
  const [open, show] = useState(() =>
    offerTutorial(library, status, skipped || !!readDevicePreference(marker)),
  )
  const { chat, memory } = library.settings
  const ready = !status.remote && !status.demo && status.state === 'ready'
  const previous = readDevicePreference(marker)
  const welcome = !skipped && !chat.model && !library.rooms.length
  const guide = ready && !chat.model && !memory.model
  if (!open && !guide && !welcome) return null
  const resume =
    services.find(
      (id) => id === previous && ((library.settings.connections?.length ?? 0) < 100 || existing(library, id)),
    ) ?? services.find((id) => existing(library, id))

  return (
    <>
      {(welcome || guide) && (
        <div className="welcome-panel stack">
          {welcome && (
            <>
              <h3>{t('setup.service.chooseLocation')}</h3>
              <p className="hint">
                {status.remote ? t('setup.service.credentialsOnPc') : t('setup.service.localOrExternal')}
              </p>
            </>
          )}
          <div className="row">
            {guide && (
              <button className="primary" onClick={() => show(true)}>
                {resume ? t('setup.service.resume') : t('setup.service.connect')} <ArrowRight size={15} />
              </button>
            )}
            {guide && !welcome && (
              <small>{resume ? providerName(resume) : 'Google AI Studio · OpenRouter'}</small>
            )}
            {welcome &&
              quickProviders.map(
                ({ id, name }) =>
                  (!status.remote || id === 'lmstudio' || id === 'strata') && (
                    <RouteLink
                      key={id}
                      to={'settings/connections/' + id}
                      className={!guide && id === 'lmstudio' ? 'primary' : 'secondary'}
                      activate={() => connect(id)}
                    >
                      {name}
                    </RouteLink>
                  ),
              )}
            {welcome && (
              <button
                onClick={() => {
                  skip(true)
                  saveDevicePreference('echo-start', 'skip')
                }}
              >
                {t('setup.service.prepareStory')}
              </button>
            )}
          </div>
        </div>
      )}
      {ready &&
        open &&
        createPortal(
          <Tutorial
            {...props}
            resume={resume}
            close={() => {
              show(false)
              skip(true)
              saveDevicePreference('echo-start', 'skip')
            }}
          />,
          document.body,
        )}
    </>
  )
}

function ServiceChoice({
  choose,
  connect,
  close,
}: {
  choose: (service: Service) => void
  connect: Props['connect']
  close: () => void
}) {
  return (
    <>
      <div className="tutorial-line">
        <div>
          <h3>{t('setup.service.chooseProvider')}</h3>
          <p className="hint">{t('setup.service.assignModelsHint')}</p>
        </div>
        <Send className="tutorial-send" size={35} />
      </div>
      <div className="tutorial-pair">
        {services.map((service) => (
          <button
            className="tutorial-service"
            key={service}
            aria-label={providerName(service)}
            onClick={() => choose(service)}
          >
            <span className="row">
              <ProviderMark provider={service} />
              <b>{providerName(service)}</b>
            </span>
            <small>
              {service === 'google' ? t('setup.service.googleHint') : t('setup.service.openRouterHint')}
            </small>
            <span className="tutorial-line">
              {service === 'google' ? t('setup.service.geminiKey') : t('setup.service.browserOrKey')}{' '}
              <ArrowRight size={16} />
            </span>
          </button>
        ))}
      </div>
      <div className="tutorial-line">
        <small>{t('setup.service.otherConnection')}</small>
        {quickProviders
          .filter(({ id }) => id !== 'google' && id !== 'openrouter')
          .map(({ id, name }) => (
            <RouteLink
              to={'settings/connections/' + id}
              className="tutorial-link"
              key={id}
              activate={() => {
                close()
                connect(id)
              }}
            >
              {name}
            </RouteLink>
          ))}
      </div>
      <div className="actions">
        <button className="secondary" onClick={close}>
          {t('setup.service.setUpLater')}
        </button>
      </div>
    </>
  )
}

function Credentials({
  connection,
  change,
  connect,
}: {
  connection: ModelConnection
  change: (key: string) => void
  connect: () => void
}) {
  const { status } = useSecurity()
  const { provider, apiKey } = connection
  const google = provider === 'google'
  const approved = apiKey.startsWith('oauth:')
  return (
    <>
      <h3 className="row">
        <ProviderMark provider={provider} />
        {t('setup.connection.providerTitle', providerName(provider))}
      </h3>
      {apiKey === keyMask ? (
        <p className="hint">
          {t('setup.connection.savedKeyHint', connection.name)}
          <RouteLink to={'settings/connections/' + provider} className="tutorial-link" activate={connect}>
            {t('settings.navigation.connections')}
          </RouteLink>
          {t('setup.connection.openSettingsSuffix')}
        </p>
      ) : (
        <>
          {google ? (
            <p className="hint">
              <a href="https://aistudio.google.com/api-keys" target="_blank" rel="noreferrer">
                {t('setup.connection.createGoogleKey')}
                <ExternalLink size={13} />
              </a>
              <br />
              {t('setup.connection.googleKeySteps')}
            </p>
          ) : !approved ? (
            <OpenRouterApproval id={connection.id} accept={change} />
          ) : null}
          {approved ? (
            <div className="tutorial-line" role="status">
              <b>{t('setup.connection.approvalDeadline')}</b>
              <button className="tutorial-link" onClick={() => change('')}>
                {t('setup.connection.reenter')}
              </button>
            </div>
          ) : (
            <label className="field">
              {google ? t('setup.service.geminiKey') : t('setup.connection.openRouterKey')}
              <input
                type="password"
                autoComplete="new-password"
                maxLength={8192}
                spellCheck={false}
                value={apiKey}
                onChange={(event) => change(event.target.value.trim())}
                placeholder={t('setup.connection.pasteKey')}
              />
            </label>
          )}
          <small>
            {status.rememberKeys ? t('setup.connection.encryptedStorage') : t('setup.connection.sessionOnly')}
          </small>
        </>
      )}
      <p className="hint">{t('setup.connection.listPrivacy', providerName(provider))}</p>
    </>
  )
}

function Tutorial({
  library,
  saveSettings,
  connect,
  example,
  resume,
  close,
}: Props & { resume?: Service; close: () => void }) {
  const [base] = useState(() => ({
    saved: connectedSettings(library.settings),
    revision: library.settingsRevision,
  }))
  const { saved, revision } = base
  const source = (id: Service) =>
    existing(library, id) ?? newConnection(id, saved.connections, library.defaults)
  const [connection, setConnection] = useState(() => (resume ? source(resume) : undefined))
  const [selection, select] = useState<Selection>(emptySelection)
  const [confirmed, consent] = useState('')
  const [step, go] = useState(resume ? 1 : 0)
  const [error, report] = useFeedback()
  const [saving, pending] = useState(false)
  const draft = connection ? tutorialDraft(saved, connection, selection) : saved
  const registry = useCatalogs(
    (c) => !!c.apiKey,
    draft,
    () => {},
  )
  const catalog = connection ? registry.catalogs[connection.id] : undefined
  const options = tutorialOptions(catalog?.options ?? [])
  const service = connection?.provider as Service
  const scope = consentScope(draft)
  const selected = !!selection.chat && !!selection.memory
  const stale = revision !== library.settingsRevision && !saving && step !== 3
  const progress = useRef<HTMLOListElement>(null)
  useLayoutEffect(() => {
    const screen = progress.current?.closest('.dialog-content')
    screen?.scrollTo(0, 0)
    progress.current?.focus({ preventScroll: true })
  }, [step])
  useEffect(() => {
    // Store only the last service. Keys, OAuth receipts and consent never go in browser storage.
    saveDevicePreference(marker, service ?? 'dismissed')
  }, [service])

  function back() {
    consent('')
    report('')
    select(emptySelection)
    if (connection) registry.reset(connection.id)
    if (step === 1) setConnection(undefined)
    go(step - 1)
  }

  async function inspect() {
    if (!connection || !connection.apiKey || catalog?.loading || stale) return
    report('')
    const result = await registry.inspect(connection)
    if (!result) return
    const available = tutorialOptions(result)
    if (!available.length) return report('setup.connection.noAvailableModels')
    select(initialModels(service, available))
    go(2)
  }

  async function save() {
    if (!selected || !scope || scope !== confirmed || stale || saving || catalog?.loading) return
    pending(true)
    report('')
    try {
      const payload = tutorialPayload(saved, draft, options, confirmed)
      if (catalog?.reference?.features) payload.featureCatalog = catalog.reference.features
      await saveSettings(payload, revision)
      setConnection(undefined)
      go(3)
    } catch (e) {
      report(errorFeedback(e))
    } finally {
      pending(false)
    }
  }

  return (
    <Modal
      title={t('setup.title')}
      width={680}
      close={() => {
        if (!saving) close()
      }}
    >
      <div className="tutorial stack">
        <ol className="tutorial-steps" aria-label={t('setup.steps')} ref={progress} tabIndex={-1}>
          {steps().map((name, i) => (
            <li key={name} aria-current={step === i ? 'step' : undefined} data-done={i < step}>
              <span>{i < step ? <Check size={13} /> : i + 1}</span>
              {name}
            </li>
          ))}
        </ol>
        {step === 0 && (
          <ServiceChoice
            choose={(id) => {
              if (saved.connections.length >= 100 && !existing(library, id))
                return report('setup.connectionLimit')
              report('')
              setConnection(source(id))
              go(1)
            }}
            connect={connect}
            close={close}
          />
        )}
        {step === 1 && connection && (
          <fieldset disabled={catalog?.loading} className="stack">
            <Credentials
              connection={connection}
              change={(apiKey) => {
                registry.reset(connection.id)
                report('')
                setConnection({ ...connection, apiKey, requiresKey: !!apiKey })
              }}
              connect={() => {
                close()
                connect(service)
              }}
            />
          </fieldset>
        )}
        {step === 2 && connection && (
          <fieldset className="stack tutorial-models" disabled={saving}>
            <h3 className="row">
              <ProviderMark provider={service} />
              {t('setup.modelSelection', providerName(service))}
            </h3>
            <TutorialPrices
              draft={draft}
              options={options}
              change={(role, id) => {
                select({ ...selection, [role]: id })
                consent('')
                report('')
              }}
            />
            {catalog?.partial && <small>{t('setup.partialPricing')}</small>}
            <div className="tutorial-consent stack">
              <p>
                {t('setup.transferNotice', service === 'google' ? 'Google' : t('setup.openRouterRecipients'))}
              </p>
              <small>
                <b>{t('setup.chatAndRetry')}</b>
                {t('setup.chatData')}
              </small>
              <small>
                <b>{t('common.memoryAndRelationships')}</b>
                {t('setup.memoryData', intervalLabel(draft.interval))}
              </small>
              <label className="ai-check">
                <input
                  type="checkbox"
                  disabled={!selected || saving || !!catalog?.loading || stale}
                  checked={!!confirmed && confirmed === scope}
                  onChange={(event) => consent(event.target.checked ? scope : '')}
                />
                {t('setup.consent')}
              </label>
            </div>
          </fieldset>
        )}
        {step === 3 && (
          <>
            <h3 className="row">
              <Check size={19} />
              {t('setup.ready')}
            </h3>
            <div className="panel stack">
              <b>{t('setup.chatModel', selection.chat)}</b>
              <b>{t('setup.memoryModel', selection.memory)}</b>
              <small>{t('setup.nextSteps')}</small>
            </div>
            <div className="actions">
              <button className="secondary" onClick={close}>
                {t('setup.viewStories')}
              </button>
              {!library.bots.length && (
                <button
                  className="primary"
                  onClick={() => {
                    close()
                    example()
                  }}
                >
                  {t('setup.startWithExample')}
                </button>
              )}
            </div>
          </>
        )}
        {(stale || catalog?.problem || error) && (
          <p role="alert" className="error">
            {stale ? t('setup.staleSettings') : catalog?.problem || error}
          </p>
        )}
        {(step === 1 || step === 2) && (
          <div className="actions">
            <button className="tutorial-link" onClick={close} disabled={saving}>
              {t('setup.service.setUpLater')}
            </button>
            <span className="spacer" />
            <button className="secondary" disabled={saving} onClick={back}>
              {step === 1 ? t('setup.chooseService') : t('setup.connectionScreen')}
            </button>
            {step === 1 ? (
              <button
                className="primary"
                disabled={!connection?.apiKey || !!catalog?.loading || stale}
                onClick={inspect}
              >
                {catalog?.loading ? t('usage.fetchingBalance') : t('setup.fetchModels')}
              </button>
            ) : (
              <button
                className="primary"
                onClick={save}
                disabled={
                  saving || stale || !selected || !confirmed || scope !== confirmed || !!catalog?.loading
                }
              >
                {saving
                  ? t('setup.saving')
                  : catalog?.loading
                    ? t('setup.checkingPrices')
                    : t('setup.finish')}
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
