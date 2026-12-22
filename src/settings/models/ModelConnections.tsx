import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Cloud, ExternalLink, KeyRound, Monitor, Plus, RefreshCw, Trash2 } from 'lucide-react'
import {
  keyMask,
  providers,
  type ModelConnection,
  type ModelOption,
  type Provider,
} from '../../../shared/types.ts'
import {
  activeModel,
  needsStudioReset,
  runsLocally,
  type ConnectedSettings,
} from '../../../shared/models/modelRoutes.ts'
import { localFetch, request, errorText } from '../../shared/api/api.ts'
import { useSecurity } from '../security/Security.tsx'
import { keyRequired } from '../../../shared/models/modelChoices.ts'
import { flexProvider } from '../../../shared/models/serviceTier.ts'
import { vertexUrl, vertexTarget } from '../../../shared/models/vertexTarget.ts'
import { ProviderMark, quickProviders } from './ProviderMark.tsx'

export type Catalog = {
  options: ModelOption[]
  loading?: boolean
  problem?: string
  reviewed?: string[]
  partial?: boolean
}
export const needsKey = keyRequired

export function newConnection(
  provider: Provider,
  connections: ModelConnection[],
  defaults: Record<Provider, string>,
): ModelConnection {
  const base = providers[provider]
  const names = new Set(connections.map((item) => item.name))
  let name = base
  for (let i = 2; names.has(name); i++) name = base + ' ' + i
  return { id: crypto.randomUUID(), provider, baseUrl: defaults[provider], name, apiKey: '' }
}

export function useCatalogs(
  canInspect: (item: ModelConnection) => boolean,
  draft: ConnectedSettings,
  refreshed: () => void,
) {
  const [catalogs, set] = useState<Record<string, Catalog>>({})
  const pending = useRef(new Map<string, AbortController>())
  useEffect(() => () => pending.current.forEach((item) => item.abort()), [])
  function reset(id: string) {
    pending.current.get(id)?.abort()
    set((previous) => {
      const next = { ...previous }
      delete next[id]
      return next
    })
  }
  function selected(id: string) {
    return [
      ...new Set(
        [draft.chat, activeModel(draft, 'memory')]
          .filter((m) => m.connectionId === id && m.model)
          .map((m) => m.model),
      ),
    ]
  }
  // Only follow up for models actually selected from an inspected OpenRouter list.
  // The public bulk index covers a subset of endpoints.
  useEffect(() => {
    for (const c of draft.connections) {
      const result = catalogs[c.id]
      if (
        c.provider !== 'openrouter' ||
        !result ||
        result.loading ||
        result.problem ||
        pending.current.has(c.id)
      )
        continue
      const ids = selected(c.id).filter(
        (id) => !result.reviewed?.includes(id) && result.options.some((o) => o.id === id),
      )
      if (ids.length) void inspect(c, ids)
    }
  }, [draft, catalogs])
  async function inspect(connection: ModelConnection, detail?: string[]) {
    if (!canInspect(connection)) return
    const { id, provider, baseUrl, apiKey } = connection
    const put = (result: Catalog) => set((previous) => ({ ...previous, [id]: result }))
    pending.current.get(id)?.abort()
    const controller = new AbortController()
    pending.current.set(id, controller)
    const prior = catalogs[id]
    const previous = prior?.options ?? []
    put({ loading: true, options: previous })
    try {
      const response = await localFetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          inspect: true,
          focus: detail ?? (provider === 'openrouter' ? selected(id) : []),
          detail: !!detail,
          slot: 'chat',
          config: {
            connectionId: id,
            provider,
            baseUrl,
            apiKey,
            model: '',
            temperature: 0.2,
            maxTokens: 512,
          },
        }),
      })
      const data = await response.json()
      if (!response.ok) throw Error(data.error || '모델 목록을 확인하지 못했습니다.')
      if (!Array.isArray(data.options))
        throw Error('모델 목록을 읽지 못했습니다. Echo 서버를 다시 시작하세요.')
      if (controller.signal.aborted) return
      const options: ModelOption[] = data.options
      if (detail) {
        const latest = new Map(options.map((o) => [o.id, o.info?.flex]))
        put({
          options: previous.map((o) => {
            const flex = latest.get(o.id)
            return flex ? { ...o, info: { ...o.info, flex } } : o
          }),
          reviewed: [...(prior?.reviewed ?? []), ...detail],
          partial: prior?.partial || data.partial,
        })
      } else {
        const old = new Map(previous.map((o) => [o.id, o.info?.flex]))
        for (const o of options) {
          const flex = old.get(o.id)
          if (!o.info?.flex && flex) o.info = { ...o.info, flex }
        }
        put({ options, reviewed: data.reviewed, partial: data.partial })
      }
      if (flexProvider(connection) && options.some((o) => o.info?.flex)) refreshed()
      return options
    } catch (e) {
      if (!controller.signal.aborted)
        put(
          detail
            ? { options: previous, reviewed: [...(prior?.reviewed ?? []), ...detail], partial: true }
            : { options: previous, problem: errorText(e) },
        )
    } finally {
      if (pending.current.get(id) === controller) pending.current.delete(id)
    }
  }
  return { catalogs, reset, inspect, canInspect }
}
export type Catalogs = ReturnType<typeof useCatalogs>

export function InspectButton({ item, registry }: { item: ModelConnection; registry: Catalogs }) {
  const busy = registry.catalogs[item.id]?.loading
  return (
    <button
      type="button"
      className="secondary"
      disabled={
        busy ||
        !!needsKey(item) ||
        !registry.canInspect(item) ||
        (['custom', 'vertex'].includes(item.provider) && !item.baseUrl)
      }
      onClick={() => registry.inspect(item)}
    >
      <RefreshCw size={14} />
      {busy ? '조회 중' : '목록 조회'}
    </button>
  )
}

export function OpenRouterApproval({ id, accept }: { id: string; accept: (receipt: string) => void }) {
  const { status } = useSecurity()
  const [pending, setPending] = useState<{ url: string; receipt: string }>()
  const [limit, setLimit] = useState('')
  const [expiration, setExpiration] = useState('')
  const [error, setError] = useState('')
  const [starting, setStarting] = useState(false)
  const acceptLatest = useRef(accept)
  acceptLatest.current = accept
  function cancel(receipt: string) {
    void request('openrouter/status', { receipt, cancel: true }).catch(() => {})
  }
  useEffect(() => {
    if (!pending) return
    const { receipt } = pending
    let active = true
    let accepted = false
    let timer: number
    async function poll() {
      try {
        const result = await request<{ status: string }>('openrouter/status', { receipt })
        if (!active) return
        if (result.status === 'ready') {
          accepted = true
          acceptLatest.current(receipt)
          setPending(undefined)
          return
        }
        if (['failed', 'expired'].includes(result.status)) throw Error()
        timer = window.setTimeout(poll, 1300)
      } catch {
        if (!active) return
        setPending(undefined)
        setError('승인을 완료하지 못했습니다. 다시 승인하거나 API 키를 입력하세요.')
      }
    }
    timer = window.setTimeout(poll, 1200)
    return () => {
      active = false
      window.clearTimeout(timer)
      if (!accepted) cancel(receipt)
    }
  }, [pending])
  async function start() {
    const amount = limit.trim()
    if (amount && (!/^\d{1,6}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0)) {
      setError('사용 한도는 0.01부터 999999.99까지 소수점 두 자리 이내로 입력하세요.')
      return
    }
    setError('')
    setStarting(true)
    const tab = window.open('about:blank', '_blank')
    if (tab) tab.opener = null
    try {
      const response = await request<{ url: string; receipt: string }>('openrouter/authorize', {
        connectionId: id,
        ...(amount && { limit: Number(amount) }),
        ...(expiration && { expiration }),
      })
      if (new URL(response.url).origin !== 'https://openrouter.ai') throw Error('승인 주소를 확인하세요.')
      setPending(response)
      tab?.location.replace(response.url)
    } catch (e) {
      tab?.close()
      setError(errorText(e))
    } finally {
      setStarting(false)
    }
  }
  return (
    <div className="ai-approval">
      <details className="secure-limits">
        <summary>승인 한도 및 만료일 (선택)</summary>
        <div className="fields">
          <label className="field">
            사용 한도 (USD)
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              maxLength={9}
              value={limit}
              placeholder="예) 5.00"
              disabled={starting || !!pending}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault()
              }}
              onChange={(e) => {
                setLimit(e.target.value)
                setError('')
              }}
            />
          </label>
          <label className="field">
            키 만료
            <select
              value={expiration}
              disabled={starting || !!pending}
              onChange={(e) => setExpiration(e.target.value)}
            >
              <option value="">기본값 사용</option>
              <option value="1-hour">1시간 후</option>
              <option value="1-day">1일 후</option>
              <option value="7-days">7일 후</option>
              <option value="30-days">30일 후</option>
              <option value="90-days">90일 후</option>
              <option value="180-days">180일 후</option>
              <option value="1-year">1년 후</option>
              <option value="never">만료 없음</option>
            </select>
          </label>
        </div>
        <small>
          새로 승인할 키에만 적용됩니다. 비워 두면 한도와 만료일이 없을 수 있습니다. OpenRouter 승인 화면에서
          최종 값을 확인하세요.
        </small>
      </details>
      <div className="ai-line">
        {pending ? (
          <>
            <a href={pending.url} target="_blank" rel="noreferrer">
              OpenRouter 승인 화면 열기 <ExternalLink size={13} />
            </a>
            <button type="button" className="secondary" onClick={() => setPending(undefined)}>
              승인 취소
            </button>
            <span role="status">승인 대기 중</span>
          </>
        ) : (
          <button type="button" disabled={starting || status.demo} className="secondary" onClick={start}>
            <ExternalLink size={14} />
            브라우저로 승인
          </button>
        )}
        <small>내 계정으로 승인하거나 아래에 API 키를 직접 입력하세요.</small>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function VertexFields({ value, change }: { value: string; change: (url: string) => void }) {
  const initial = vertexTarget(value)
  const [project, setProject] = useState(initial?.project ?? '')
  const [location, setLocation] = useState(initial?.location ?? 'global')
  return (
    <>
      <div className="fields">
        <label className="field">
          프로젝트 ID
          <input
            required
            autoComplete="off"
            spellCheck={false}
            value={project}
            maxLength={30}
            placeholder="my-project-id"
            onChange={(e) => {
              const p = e.target.value.trim()
              setProject(p)
              change(vertexUrl(p, location))
            }}
          />
        </label>
        <label className="field">
          위치
          <input
            required
            autoComplete="off"
            spellCheck={false}
            value={location}
            maxLength={45}
            placeholder="global 또는 us-central1"
            onChange={(e) => {
              const l = e.target.value.trim()
              setLocation(l)
              change(vertexUrl(project, l))
            }}
          />
        </label>
      </div>
      {project && !vertexTarget(value) && <div className="error">프로젝트 ID와 위치 형식을 확인하세요.</div>}
      <small>
        Gemini · Vertex AI API를 활성화한 프로젝트가 필요합니다. 기본 인증 정보(ADC)를 사용하려면 이 PC에서{' '}
        <code>gcloud auth application-default login</code>으로 로그인하세요. 목록의 모델도 프로젝트와 위치에
        따라 사용 권한이 다릅니다.
      </small>
    </>
  )
}

type Props = {
  draft: ConnectedSettings
  active: string
  open: (id: string) => void
  add: (provider: Provider) => void
  update: (connection: ModelConnection) => void
  remove: (connection: ModelConnection) => void
  registry: Catalogs
  defaults: Record<Provider, string>
  canAdd: (provider: Provider) => boolean
  canEdit: (id: string) => boolean
}

export function Connections({
  draft,
  active,
  open,
  add,
  update,
  remove,
  registry,
  defaults,
  canAdd,
  canEdit,
}: Props) {
  const [provider, choose] = useState<Provider>('custom')
  const { status: security } = useSecurity()
  const choices = Object.entries(providers).filter(([id]) => canAdd(id as Provider))
  const keyHint = security.remote
    ? '휴대폰에서는 인증이 필요 없는 연결을 관리할 수 있습니다. API 키와 인증 연결은 PC에서 관리하세요.'
    : security.rememberKeys
      ? security.mode === 'windows'
        ? '이 PC의 Windows 계정으로 API 키를 암호화해 저장합니다.'
        : 'Echo 비밀번호로 보호되는 저장소에 API 키를 암호화해 저장합니다.'
      : 'API 키는 서버 메모리에만 보관하며 서버를 종료하면 사라집니다.'
  return (
    <>
      <p className="hint">
        하나의 연결을 여러 역할에 배정할 수 있습니다. 목록 조회는 해당 서버에 인증 정보만 전달하고 대화 내용은
        보내지 않습니다. {keyHint}
      </p>
      <div className="pick-presets">
        {quickProviders.map(({ id: p, name, hint }) => {
          const existing = draft.connections.find((c) => c.provider === p)
          if (!existing && !canAdd(p)) return null
          return (
            <button
              key={p}
              type="button"
              disabled={!existing && draft.connections.length >= 100}
              onClick={() => (existing ? open(existing.id) : add(p))}
            >
              <ProviderMark provider={p} />
              <span>
                {name}
                <small>{existing ? '등록된 연결 열기' : hint}</small>
              </span>
              {existing ? <ChevronDown size={15} /> : <Plus size={15} />}
            </button>
          )
        })}
      </div>
      <div className="ai-add ai-line">
        <select
          value={provider}
          onChange={(event) => choose(event.target.value as Provider)}
          aria-label="새 연결 제공자"
        >
          {choices.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <button
          className="secondary"
          type="button"
          disabled={draft.connections.length >= 100}
          onClick={() => add(provider)}
        >
          <Plus size={16} />
          연결 추가
        </button>
      </div>
      <section className="ai-rows">
        {draft.connections.map((item) => {
          const editable = canEdit(item.id)
          const used = [draft.chat, activeModel(draft, 'memory')].some((cfg) => cfg.connectionId === item.id)
          const local = runsLocally(item)
          const Icon = local ? Monitor : Cloud
          const show = active === item.id
          const result = registry.catalogs[item.id]
          const masked = item.apiKey === keyMask
          const approved = item.provider === 'openrouter' && item.apiKey.startsWith('oauth:')
          const studio = item.provider === 'google'
          const resetStudio = needsStudioReset(item)
          const fixedAddress = studio || item.provider === 'openrouter'
          const optional = ['custom', 'lmstudio', 'strata', 'vertex'].includes(item.provider)
          const status = result?.loading
            ? '조회 중'
            : resetStudio || result?.problem
              ? '확인 필요'
              : needsKey(item)
                ? '키 필요'
                : result
                  ? '연결 확인'
                  : item.apiKey
                    ? '키 등록'
                    : '미확인'
          const setKey = (apiKey: string) => update({ ...item, apiKey, requiresKey: !!apiKey })
          const changeProvider = (provider: Provider, baseUrl = defaults[provider]) => {
            const name = item.name === providers[item.provider] ? providers[provider] : item.name
            update({ ...item, name, provider, baseUrl, apiKey: '', requiresKey: false })
          }
          return (
            <div className="ai-entry" id={'connection-' + item.id} key={item.id}>
              <button
                type="button"
                className="ai-entry-title"
                aria-expanded={show}
                onClick={() => open(show ? '' : item.id)}
              >
                <span className="ai-icon">
                  <Icon size={19} />
                </span>
                <span className="ai-clip">
                  <strong>{item.name || providers[item.provider]}</strong>
                  <small>
                    {providers[item.provider]} · {item.baseUrl || defaults[item.provider] || '주소 미입력'}
                  </small>
                </span>
                {used && <span className="ai-tag">배정 중</span>}
                <span className={'ai-tag ' + (result && !result.problem && !result.loading ? '' : 'neutral')}>
                  {status}
                </span>
                <ChevronDown size={16} />
              </button>
              {show && (
                <div className="stack ai-details">
                  {editable ? (
                    <>
                      <div className="fields">
                        <label className="field">
                          연결 이름
                          <input
                            required
                            maxLength={100}
                            value={item.name}
                            onChange={(e) => update({ ...item, name: e.target.value })}
                          />
                        </label>
                        <label className="field">
                          제공자
                          <select
                            value={item.provider}
                            onChange={(e) => changeProvider(e.target.value as Provider)}
                          >
                            {choices.map(([id, name]) => (
                              <option key={id} value={id}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      {item.provider === 'vertex' ? (
                        <VertexFields value={item.baseUrl} change={(url) => changeProvider('vertex', url)} />
                      ) : (
                        <label className="field">
                          API 기본 주소
                          <input
                            type="url"
                            maxLength={2048}
                            spellCheck={false}
                            autoComplete="off"
                            placeholder={
                              defaults[item.provider] ||
                              (security.remote ? 'http://127.0.0.1:1234/v1' : 'https://example.com/v1')
                            }
                            required={item.provider === 'custom'}
                            readOnly={fixedAddress}
                            value={item.baseUrl || (fixedAddress ? defaults[item.provider] : '')}
                            onChange={(e) => changeProvider(item.provider, e.target.value)}
                          />
                        </label>
                      )}
                      {security.remote && !registry.canInspect(item) && (
                        <small role="alert" className="error">
                          인증이 필요한 연결은 PC에서 등록하세요.
                        </small>
                      )}
                    </>
                  ) : (
                    <small>
                      이 연결은 PC에서만 수정하거나 삭제할 수 있습니다. 모델은 모델 배정에서 선택하세요.
                    </small>
                  )}
                  {!security.remote && (
                    <>
                      {item.provider === 'openrouter' && <OpenRouterApproval id={item.id} accept={setKey} />}
                      {resetStudio && (
                        <div className="ai-line ai-caution" role="alert">
                          이전 연결 주소를 사용할 수 없습니다. 공식 주소로 변경하면 이 연결의 키와 모델 선택이
                          초기화됩니다.
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => changeProvider('google')}
                          >
                            공식 주소로 변경
                          </button>
                        </div>
                      )}
                      <div className="field">
                        <div className="ai-line">
                          <label htmlFor={'key-' + item.id}>
                            <KeyRound size={13} />{' '}
                            {item.provider === 'vertex'
                              ? 'Google OAuth 액세스 토큰'
                              : studio
                                ? 'Gemini API 키'
                                : 'API 키'}
                            {optional ? ' (선택)' : ''}
                          </label>
                          {studio && !resetStudio && (
                            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
                              Google AI Studio에서 키 발급 <ExternalLink size={13} />
                            </a>
                          )}
                        </div>
                        <div className="row">
                          <input
                            type="password"
                            id={'key-' + item.id}
                            disabled={resetStudio}
                            maxLength={8192}
                            autoComplete="new-password"
                            spellCheck={false}
                            value={masked || approved ? '' : item.apiKey}
                            onChange={(e) => setKey(studio ? e.target.value.trim() : e.target.value)}
                            placeholder={
                              approved
                                ? '승인 완료 · 10분 안에 저장하세요'
                                : masked
                                  ? '등록된 키 유지'
                                  : item.provider === 'vertex'
                                    ? '비우면 ADC 사용 · 직접 입력한 토큰은 만료 시 재입력'
                                    : '키 입력'
                            }
                          />
                          {(item.apiKey || item.requiresKey) && (
                            <button type="button" className="secondary" onClick={() => setKey('')}>
                              키 지우기
                            </button>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                  <div className="ai-line">
                    {!resetStudio && <InspectButton item={item} registry={registry} />}
                    {result && !result.problem && !result.loading && (
                      <small role="status">모델 {result.options.length}개 확인</small>
                    )}
                    <span className="spacer" />
                    {editable && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={used}
                        onClick={() => remove(item)}
                      >
                        <Trash2 size={15} />
                        연결 삭제
                      </button>
                    )}
                  </div>
                  {result?.problem && (
                    <p className="error" role="alert">
                      {result.problem}
                    </p>
                  )}
                  {studio && !resetStudio && (
                    <small>
                      Gemini API에 직접 연결합니다. 프로젝트 ID와 위치는 Vertex AI에서만 입력합니다.
                    </small>
                  )}
                  {item.provider === 'strata' && (
                    <small>
                      Strata에서 모델을 실행하세요. 실행 중인 모델과 별칭을 조회합니다. 모델 교체는 Strata에서
                      진행하세요.
                    </small>
                  )}
                  {item.provider === 'lmstudio' && !security.remote && (
                    <small>
                      LM Studio의 Developer 또는 Bionic의 Local Model API에서 서버를 켜세요. 주소를 바꾸면
                      키와 모델 선택이 초기화됩니다.
                    </small>
                  )}
                  {item.provider === 'openrouter' && !security.remote && (
                    <small>
                      요청 비용은 본인 계정에 청구됩니다. 키를 완전히 폐기하려면 OpenRouter의 키 관리에서
                      삭제하세요.
                    </small>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </section>
      <p className="hint">
        {!security.remote && '키 보관 방식은 보안 및 개인정보에서 바꿀 수 있습니다. '}
        배정한 연결은 다른 연결로 바꾸고 진행 중인 작업이 끝난 뒤 삭제하세요.
      </p>
    </>
  )
}
