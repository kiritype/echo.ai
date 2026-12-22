import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Check, ExternalLink, Send } from 'lucide-react'
import {
  keyMask,
  providers,
  type Catalog,
  type ModelConnection,
  type Settings,
} from '../../../shared/types.ts'
import { connectedSettings, consentScope } from '../../../shared/models/modelRoutes.ts'
import { intervalLabel } from '../../chat/memory/memorySchedule.ts'
import { errorText } from '../../shared/api/api.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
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
const steps = ['서비스', '연결', '모델', '완료']
const emptySelection = { chat: '', memory: '' }

function existing(library: Catalog, service: Service) {
  return connectedSettings(library.settings).connections.find(
    (c) => c.provider === service && (!c.baseUrl || c.baseUrl === library.defaults[service]),
  )
}

export function FirstSetup(props: Props) {
  const { library, connect } = props
  const { status } = useSecurity()
  const [skipped, skip] = useState(() => localStorage.getItem('echo-start') === 'skip')
  const [open, show] = useState(() =>
    offerTutorial(library, status, skipped || !!localStorage.getItem(marker)),
  )
  const { chat, memory } = library.settings
  const ready = !status.remote && !status.demo && status.state === 'ready'
  const previous = localStorage.getItem(marker)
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
              <h3>대화를 어디서 생성할까요?</h3>
              <p className="hint">
                {status.remote
                  ? '외부 서비스의 API 키와 브라우저 승인은 Echo를 실행한 PC에서 설정하세요.'
                  : '내 PC에서는 LM Studio나 Strata를 실행하세요. 외부 API를 사용하면 모델 제공사에 대화와 작품 정보가 전달되고 요금이 발생할 수 있습니다.'}
              </p>
            </>
          )}
          <div className="row">
            {guide && (
              <button className="primary" onClick={() => show(true)}>
                {resume ? '이어서 설정' : 'AI 연결하기'} <ArrowRight size={15} />
              </button>
            )}
            {guide && !welcome && (
              <small>{resume ? providers[resume] : 'Google AI Studio · OpenRouter'}</small>
            )}
            {welcome &&
              quickProviders.map(
                ({ id, name }) =>
                  (!status.remote || id === 'lmstudio' || id === 'strata') && (
                    <button
                      key={id}
                      className={!guide && id === 'lmstudio' ? 'primary' : 'secondary'}
                      onClick={() => connect(id)}
                    >
                      {name}
                    </button>
                  ),
              )}
            {welcome && (
              <button
                onClick={() => {
                  skip(true)
                  localStorage.setItem('echo-start', 'skip')
                }}
              >
                작품 먼저 준비하기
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
              localStorage.setItem('echo-start', 'skip')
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
          <h3>어떤 서비스로 시작할까요?</h3>
          <p className="hint">연결한 뒤 대화와 기억·관계 모델을 각각 고를 수 있어요.</p>
        </div>
        <Send className="tutorial-send" size={35} />
      </div>
      <div className="tutorial-pair">
        {services.map((service) => (
          <button
            className="tutorial-service"
            key={service}
            aria-label={providers[service]}
            onClick={() => choose(service)}
          >
            <span className="row">
              <ProviderMark provider={service} />
              <b>{providers[service]}</b>
            </span>
            <small>
              {service === 'google'
                ? 'Google 계정으로 Gemini를 직접 사용합니다.'
                : 'OpenAI, Anthropic, Google 등 여러 회사의 모델을 비교합니다.'}
            </small>
            <span className="tutorial-line">
              {service === 'google' ? 'Gemini API 키' : '브라우저 승인 또는 키'} <ArrowRight size={16} />
            </span>
          </button>
        ))}
      </div>
      <div className="tutorial-line">
        <small>다른 연결</small>
        {quickProviders
          .filter(({ id }) => id !== 'google' && id !== 'openrouter')
          .map(({ id, name }) => (
            <button
              className="tutorial-link"
              key={id}
              onClick={() => {
                close()
                connect(id)
              }}
            >
              {name}
            </button>
          ))}
      </div>
      <div className="actions">
        <button className="secondary" onClick={close}>
          나중에 설정하기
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
        {providers[provider]} 연결
      </h3>
      {apiKey === keyMask ? (
        <p className="hint">
          ‘{connection.name}’에 등록한 키를 사용합니다. 키를 바꾸려면{' '}
          <button className="tutorial-link" onClick={connect}>
            연결 관리
          </button>
          를 여세요.
        </p>
      ) : (
        <>
          {google ? (
            <p className="hint">
              <a href="https://aistudio.google.com/api-keys" target="_blank" rel="noreferrer">
                Google AI Studio에서 키 발급 <ExternalLink size={13} />
              </a>
              <br />
              Google 계정으로 로그인한 뒤 ‘API 키 만들기’에서 프로젝트를 선택하세요. 키를 복사해 아래에 붙여
              넣으세요.
            </p>
          ) : !approved ? (
            <OpenRouterApproval id={connection.id} accept={change} />
          ) : null}
          {approved ? (
            <div className="tutorial-line" role="status">
              <b>승인 완료 · 승인 시작 후 10분 안에 저장하세요.</b>
              <button className="tutorial-link" onClick={() => change('')}>
                다시 입력
              </button>
            </div>
          ) : (
            <label className="field">
              {google ? 'Gemini API 키' : 'OpenRouter API 키'}
              <input
                type="password"
                autoComplete="new-password"
                maxLength={8192}
                spellCheck={false}
                value={apiKey}
                onChange={(event) => change(event.target.value.trim())}
                placeholder="발급한 키 붙여넣기"
              />
            </label>
          )}
          <small>
            {status.rememberKeys
              ? '설정을 완료하면 선택한 보호 방식으로 API 키를 암호화해 저장합니다.'
              : '키는 이번 실행에서만 사용합니다. Echo를 종료하면 다시 입력해야 합니다.'}
          </small>
        </>
      )}
      <p className="hint">
        목록을 조회하면 {providers[provider]}에 인증 정보를 보냅니다. 대화나 작품은 보내지 않으며 시험 답변도
        생성하지 않습니다.
      </p>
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
  const [error, report] = useState('')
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
    localStorage.setItem(marker, service ?? 'dismissed')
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
    if (!available.length)
      return report('선택할 수 있는 대화 모델이 없습니다. 계정 권한과 제공사의 모델 목록을 확인하세요.')
    select(initialModels(service, available))
    go(2)
  }

  async function save() {
    if (!selected || !scope || scope !== confirmed || stale || saving || catalog?.loading) return
    pending(true)
    report('')
    try {
      await saveSettings(tutorialPayload(saved, draft, options, confirmed), revision)
      setConnection(undefined)
      go(3)
    } catch (e) {
      report(errorText(e))
    } finally {
      pending(false)
    }
  }

  return (
    <Modal
      title="AI 첫 설정"
      width={680}
      close={() => {
        if (!saving) close()
      }}
    >
      <div className="tutorial stack">
        <ol className="tutorial-steps" aria-label="설정 순서" ref={progress} tabIndex={-1}>
          {steps.map((name, i) => (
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
                return report('연결 관리에서 기존 연결을 정리하세요. 최대 100개까지 등록할 수 있습니다.')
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
              {providers[service]} · 모델 선택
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
            {catalog?.partial && (
              <small>
                일부 요금 정보를 조회하지 못했습니다. 내장 단가도 없는 경우 미확인으로 표시합니다.
              </small>
            )}
            <div className="tutorial-consent stack">
              <p>
                전체 채팅방의 다음 요청부터{' '}
                {service === 'google' ? 'Google' : 'OpenRouter와 선택한 모델 제공사'}에 아래 내용을 보냅니다.
                사용량에 따라 요금이 발생할 수 있습니다.
              </p>
              <small>
                <b>대화·재생성</b> · 플랫폼과 작품 지침, 로어북, 페르소나, 노트, 입력과 최근 대화, 고정한 원문
                전체, 이전·검색·직접 선택한 청크, 메모와 관련 사실·관계
              </small>
              <small>
                <b>기억·관계</b> · 기록 지침, 사용자와 참여자 이름, 미처리 대화, 메모와 관련 사실·관계. 기본{' '}
                {intervalLabel(draft.interval)}이며 갱신할 때마다 한 번 더 요청합니다.
              </small>
              <label className="ai-check">
                <input
                  type="checkbox"
                  disabled={!selected || saving || !!catalog?.loading || stale}
                  checked={!!confirmed && confirmed === scope}
                  onChange={(event) => consent(event.target.checked ? scope : '')}
                />
                외부 전송과 요금 안내를 확인하고 동의합니다.
              </label>
            </div>
          </fieldset>
        )}
        {step === 3 && (
          <>
            <h3 className="row">
              <Check size={19} />첫 대화를 시작할 준비가 됐어요.
            </h3>
            <div className="panel stack">
              <b>대화 · {selection.chat}</b>
              <b>기억·관계 · {selection.memory}</b>
              <small>
                전체 설정 → 모델 배정에서 언제든지 바꿀 수 있습니다. 작품을 열고 새 채팅을 시작하세요.
              </small>
            </div>
            <div className="actions">
              <button className="secondary" onClick={close}>
                내 작품 보기
              </button>
              {!library.bots.length && (
                <button
                  className="primary"
                  onClick={() => {
                    close()
                    example()
                  }}
                >
                  예시 작품으로 시작
                </button>
              )}
            </div>
          </>
        )}
        {(stale || catalog?.problem || error) && (
          <p role="alert" className="error">
            {stale
              ? '다른 창에서 설정이 변경되었습니다. 첫 설정을 닫고 다시 열어 주세요.'
              : catalog?.problem || error}
          </p>
        )}
        {(step === 1 || step === 2) && (
          <div className="actions">
            <button className="tutorial-link" onClick={close} disabled={saving}>
              나중에 설정하기
            </button>
            <span className="spacer" />
            <button className="secondary" disabled={saving} onClick={back}>
              {step === 1 ? '서비스 선택' : '연결 화면'}
            </button>
            {step === 1 ? (
              <button
                className="primary"
                disabled={!connection?.apiKey || !!catalog?.loading || stale}
                onClick={inspect}
              >
                {catalog?.loading ? '조회 중' : '모델 목록 조회'}
              </button>
            ) : (
              <button
                className="primary"
                onClick={save}
                disabled={
                  saving || stale || !selected || !confirmed || scope !== confirmed || !!catalog?.loading
                }
              >
                {saving ? '저장 중' : catalog?.loading ? '요금 확인 중' : '설정 완료'}
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
