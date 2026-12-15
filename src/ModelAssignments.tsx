import {
  BrainCircuit,
  CloudUpload,
  Info,
  Layers,
  MessageSquareText,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import type { ModelConfig, ModelConnection, ModelOption } from '../shared.ts'
import { defaultRouterReasoning, routerOptions, type RouterReasoning } from '../openRouterReasoning.ts'
import {
  activeModel,
  assign,
  consentScope,
  runsLocally,
  type ConnectedSettings,
  type Role,
} from '../modelRoutes.ts'
import { InspectButton, needsKey, type Catalogs } from './ModelConnections.tsx'
import { ModelPicker } from './ModelPicker.tsx'

const roles = ['chat', 'memory'] as const
const names = { chat: '대화 생성', memory: '기억·관계' }
const presets = [
  { label: '내 PC만', chat: true, memory: true },
  { label: '대화만 외부', chat: false, memory: true },
  { label: '기억만 외부', chat: true, memory: false },
  { label: '모두 외부', chat: false, memory: false },
]
const count = (num: number) => num.toLocaleString('ko-KR')
function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  change,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  change: (x: number) => void
}) {
  return (
    <label className="field">
      {label}
      <input
        type="number"
        required
        min={min}
        max={max}
        step={step}
        value={Number.isNaN(value) ? '' : value}
        onChange={(e) => change(e.currentTarget.valueAsNumber)}
      />
    </label>
  )
}

function describe(option: ModelOption) {
  const loaded = option.loaded === true ? '로드됨' : option.loaded === false ? '설치됨 · 로드 필요' : ''
  const limit = option.contextSize ? count(option.contextSize) + ' 컨텍스트' : ''
  return [loaded, limit].filter(Boolean).join(' · ')
}

const reasoningLabels = { provider: '제공자 기본값', minimal: '최소', low: '낮음', off: '끄기' }

function RouterReasoningField({
  config,
  options,
  change,
}: {
  config: ModelConfig
  options?: RouterReasoning[]
  change: (value: RouterReasoning) => void
}) {
  const selected = config.routerReasoning ?? defaultRouterReasoning(config.model)
  const supported = options ?? routerOptions(config.model)
  // A saved preference must stay visible before the user refreshes the remote catalog.
  const choices = !options && !supported.includes(selected) ? [...supported, selected] : supported
  if (choices.length < 2) return null
  return (
    <div className="ai-interval" style={{ marginTop: 12 }}>
      <label className="field">
        추론 강도
        <select
          value={choices.includes(selected) ? selected : 'provider'}
          onChange={(e) => change(e.target.value as RouterReasoning)}
        >
          {choices.map((value) => (
            <option key={value} value={value}>
              {reasoningLabels[value]}
            </option>
          ))}
        </select>
      </label>
      <small>추론에 쓴 토큰도 최대 출력에 포함될 수 있습니다.</small>
    </div>
  )
}

type Props = {
  saved: ConnectedSettings
  draft: ConnectedSettings
  edit: (patch: Partial<ConnectedSettings>) => void
  connect: (id?: string) => void
  registry: Catalogs
}

export function ModelAssignments({ saved, draft, edit, connect, registry }: Props) {
  const route = (s: ConnectedSettings, role: Role) =>
    s.connections.find((item) => item.id === activeModel(s, role).connectionId)!
  const local = (role: Role) => runsLocally(activeModel(draft, role))
  const external = roles.filter((role) => !local(role))
  const scope = consentScope(draft)
  const chat = draft.chat
  const memory = activeModel(draft, 'memory')
  const status = (role: Role) => {
    const item = route(draft, role)
    return registry.catalogs[item.id]?.options.find((option) => option.id === activeModel(draft, role).model)
  }
  const sameServer =
    chat.provider === 'lmstudio' &&
    memory.provider === 'lmstudio' &&
    route(draft, 'chat').id === route(draft, 'memory').id
  const twoModels =
    sameServer &&
    chat.model &&
    memory.model &&
    chat.model !== memory.model &&
    !(status('chat')?.loaded && status('memory')?.loaded)
  const otherLoaded = roles.some((role) => {
    const item = route(draft, role)
    return (
      item.provider === 'lmstudio' &&
      status(role)?.loaded === false &&
      registry.catalogs[item.id]?.options.some((option) => option.loaded)
    )
  })

  function preset(chatLocal: boolean, memoryLocal: boolean) {
    function pick(role: Role, isLocal: boolean) {
      const previous = draft[role]
      const other = draft[role === 'chat' ? 'memory' : 'chat']
      const options = draft.connections.filter((item) => runsLocally(item) === isLocal)
      const item =
        options.find((item) => item.id === previous.connectionId) ??
        options.find((item) => item.id === other.connectionId) ??
        options.find((item) => !needsKey(item)) ??
        options[0]
      if (!item) return
      const next = assign(previous, item)
      if (!next.model && other.connectionId === item.id) next.model = other.model
      return next
    }
    const chat = pick('chat', chatLocal),
      memory = pick('memory', memoryLocal)
    if (!chat || !memory) return connect()
    edit({
      chat,
      memory,
      separate: chatLocal !== memoryLocal || (draft.separate && chat.model !== memory.model),
    })
  }

  function card(role: Role) {
    const recording = role === 'memory'
    const shared = recording && !draft.separate
    const cfg = activeModel(draft, role)
    const item = route(draft, role)
    const catalog = registry.catalogs[item.id]
    const selected = status(role)
    const Icon = recording ? BrainCircuit : MessageSquareText
    const change = (patch: Partial<typeof cfg>) => edit({ [role]: { ...cfg, ...patch } })
    const choose = (link: ModelConnection) => change(assign(cfg, link))
    const changeModel = (model: string) =>
      change({ model, disableReasoning: false, routerReasoning: undefined })
    const inputLimit = recording ? draft.memorySize : draft.contextSize
    const fixedTemperature =
      cfg.provider === 'anthropic' ||
      (cfg.provider === 'openai' && /^(?:o\d|gpt-(?:[5-9]|sol))/i.test(cfg.model.trim()))
    const modelInput = 'ai-' + role + '-model'
    const optionList = modelInput + '-options'
    return (
      <section key={role} className="ai-card stack">
        <div className="ai-line">
          <Icon size={18} />
          <h2>{names[role]}</h2>
          <span className="spacer" />
          <span className={'ai-tag' + (local(role) ? '' : ' external')}>
            {local(role) ? '내 PC' : '외부'}
          </span>
        </div>
        {recording ? (
          <label className="ai-check">
            <input type="checkbox" checked={shared} onChange={(e) => edit({ separate: !e.target.checked })} />
            대화 모델과 동일
          </label>
        ) : (
          <small>모든 채팅방의 답변 작성에 사용합니다.</small>
        )}
        {shared ? (
          <div className="ai-quiet stack">
            <strong>{item.name}</strong>
            <span>{cfg.model || '대화 모델을 선택하세요.'}</span>
            <small>대화 모델의 출력 한도로 기억과 관계를 함께 정리합니다.</small>
          </div>
        ) : (
          <>
            <label className="field">
              연결
              <select
                aria-label={names[role] + ' 연결'}
                value={item.id}
                onChange={(e) => choose(draft.connections.find((c) => c.id === e.target.value)!)}
              >
                {draft.connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {needsKey(c) ? ' · 키 필요' : ''}
                  </option>
                ))}
              </select>
            </label>
            <div className="field">
              <label htmlFor={modelInput}>모델 ID</label>
              <div className="row">
                <input
                  id={modelInput}
                  list={optionList}
                  maxLength={200}
                  value={cfg.model}
                  aria-label={names[role] + ' 모델 ID'}
                  onChange={(e) => changeModel(e.target.value)}
                  placeholder="모델 ID 직접 입력"
                  spellCheck={false}
                  autoComplete="off"
                />
                <InspectButton item={item} registry={registry} />
              </div>
              {!!catalog?.options.length && (
                <>
                  <datalist id={optionList}>
                    {catalog.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {describe(option)}
                      </option>
                    ))}
                  </datalist>
                  <select
                    aria-label={names[role] + ' 조회된 모델'}
                    value={selected?.id ?? ''}
                    onChange={(e) => changeModel(e.target.value)}
                  >
                    <option value="">조회된 모델 {catalog.options.length}개에서 선택</option>
                    {catalog.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {[option.id, describe(option)].filter(Boolean).join(' · ')}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
            <div className="ai-line">
              {needsKey(item) ? (
                <button type="button" className="secondary" onClick={() => connect(item.id)}>
                  연결 설정
                </button>
              ) : (
                <small>
                  {(selected && describe(selected)) ||
                    (item.provider === 'lmstudio'
                      ? catalog
                        ? '로드 여부 미확인 · LM Studio에서 확인하세요.'
                        : '목록을 조회하면 설치 및 로드 상태를 확인할 수 있습니다.'
                      : '모델의 요금과 사용 조건을 확인하세요.')}
                </small>
              )}
              {catalog?.problem && (
                <span className="error" role="alert">
                  {catalog.problem}
                </span>
              )}
            </div>
          </>
        )}
        {recording && selected?.structured === false && (
          <small className="ai-caution">
            구조화 출력 지원이 확인되지 않아 기억 갱신에 실패할 수 있습니다.
          </small>
        )}
        {selected?.contextSize && inputLimit + cfg.maxTokens > selected.contextSize ? (
          <small className="ai-caution">입력 한도와 최대 출력의 합이 이 모델의 컨텍스트를 넘습니다.</small>
        ) : null}
        <details className="ai-tuning">
          <summary>생성 설정 · 입력 {count(inputLimit)} 토큰</summary>
          <div className="ai-numbers">
            <NumberField
              label="입력 한도"
              value={inputLimit}
              min={1024}
              max={131072}
              change={(n) => edit(recording ? { memorySize: n } : { contextSize: n })}
            />
            {!shared && (
              <>
                <NumberField
                  label="최대 출력"
                  value={cfg.maxTokens}
                  min={128}
                  max={32768}
                  change={(maxTokens) => change({ maxTokens })}
                />
                {!fixedTemperature && (
                  <NumberField
                    label="온도"
                    value={cfg.temperature}
                    min={0}
                    max={2}
                    step={0.01}
                    change={(temperature) => change({ temperature })}
                  />
                )}
              </>
            )}
          </div>
          {!shared && cfg.provider === 'lmstudio' && (
            <label className="ai-check">
              <input
                type="checkbox"
                checked={cfg.disableReasoning ?? false}
                onChange={(e) => change({ disableReasoning: e.target.checked })}
              />
              추론 끄기 (지원 모델만)
            </label>
          )}
          {!shared && cfg.provider === 'openrouter' && (
            <RouterReasoningField
              config={cfg}
              options={selected?.routerOptions}
              change={(routerReasoning) => change({ routerReasoning })}
            />
          )}
          {!recording && (
            <small>최대 출력과 온도는 새 방의 기본값입니다. 기존 방은 방별 설정을 유지합니다.</small>
          )}
        </details>
        {recording && (
          <div className="ai-interval">
            <NumberField
              label="자동 갱신 주기 (턴)"
              value={draft.interval}
              min={0}
              max={100}
              change={(interval) => edit({ interval })}
            />
            <small>입력과 답변 한 쌍이 1턴입니다. 0이면 수동으로만 갱신합니다.</small>
          </div>
        )}
      </section>
    )
  }

  return (
    <>
      <ModelPicker saved={saved} draft={draft} edit={edit} connect={connect} registry={registry}>
        <div className="ai-line ai-applied">
          <small>현재 설정</small>
          {roles.map((role) => (
            <span key={role} className="ai-tag neutral">
              {role === 'chat' ? '대화' : '기억'} · {route(saved, role).name} ·{' '}
              {activeModel(saved, role).model || '미지정'}
            </span>
          ))}
        </div>
        <div className="ai-presets">
          {presets.map((p) => {
            const missing = [p.chat, p.memory].some(
              (isLocal) => !draft.connections.some((item) => runsLocally(item) === isLocal),
            )
            return (
              <button
                key={p.label}
                type="button"
                aria-pressed={p.chat === local('chat') && p.memory === local('memory')}
                title={missing ? '먼저 연결을 추가하세요.' : p.label}
                onClick={() => preset(p.chat, p.memory)}
              >
                {p.label}
                {missing && <span aria-label="연결 추가 필요">+</span>}
              </button>
            )
          })}
        </div>
        <div className="ai-twins">{roles.map(card)}</div>
      </ModelPicker>
      {status('memory')?.structured === false && (
        <div className="ai-caution">
          기억·관계 모델에 구조화 출력 지원 표시가 없습니다. 갱신이 실패할 수 있습니다.
        </div>
      )}
      {roles.some(
        (r) =>
          (status(r)?.contextSize ?? Infinity) <
          activeModel(draft, r).maxTokens + (r === 'chat' ? draft.contextSize : draft.memorySize),
      ) && (
        <div className="ai-caution">
          입력과 최대 출력의 합이 컨텍스트를 초과합니다. 세부 설정에서 한도를 조정하세요.
        </div>
      )}
      {(twoModels || otherLoaded) && (
        <div className="stack ai-caution">
          <div className="ai-line">
            <TriangleAlert size={17} />
            <strong>다른 모델과 함께 로드하면 메모리가 부족할 수 있습니다.</strong>
          </div>
          <p>
            여유가 있으면 두 모델을 준비한 후 목록을 다시 조회하세요. 한 번에 하나만 실행하려면 작업 종료 후
            LM Studio에서 직접 교체하고 기억을 수동 갱신하세요.
          </p>
          <div className="ai-line">
            {twoModels && (
              <button type="button" className="secondary" onClick={() => edit({ separate: false })}>
                <Layers size={14} />
                대화 모델 하나로 처리
              </button>
            )}
            {draft.interval > 0 && (
              <button type="button" className="secondary" onClick={() => edit({ interval: 0 })}>
                기억을 수동 갱신으로 전환
              </button>
            )}
          </div>
        </div>
      )}
      <div className="stack ai-exposure">
        <div className="ai-line">
          {external.length ? <CloudUpload size={18} /> : <ShieldCheck size={18} />}
          <strong>{external.length ? '외부로 보내는 내용' : '모든 작업을 이 PC에서 처리'}</strong>
          <span className="spacer" />
          <small>실패 시 다른 연결로 자동 전환하지 않습니다.</small>
        </div>
        {external.map((role) => {
          const item = route(draft, role)
          return (
            <div key={role} className="ai-destination">
              <strong>
                {names[role]} → {item.name} · {activeModel(draft, role).model || '모델 미지정'}
              </strong>
              <small>
                {item.baseUrl || '제공자 기본 주소'} ·{' '}
                {role === 'chat'
                  ? '메시지 전송·재생성'
                  : (draft.interval ? draft.interval + '턴마다 또는 ' : '') + '수동 갱신'}
              </small>
              <p>
                {role === 'chat'
                  ? '플랫폼·작품 지침, 선택된 로어북, 페르소나, 활성 노트, 최근 대화와 새 입력, 선택된 기억·관계'
                  : '기록 지침, 사용자와 참여자 이름, 미처리 대화와 이전 요약, 관련 사실·관계'}
              </p>
            </div>
          )
        })}
        {!!external.length && (
          <>
            {local('memory') && (
              <span className="ai-line">
                <Info size={15} />
                기억을 이 PC에서 작성해도 대화에 쓰는 기억은 함께 전송됩니다.
              </span>
            )}
            <p>해당 서비스와 모델 제공사가 내용을 처리하며 계정 요금제에 따라 비용이 발생할 수 있습니다.</p>
            {scope && (
              <label className="ai-check">
                <input
                  type="checkbox"
                  checked={draft.externalConsent === scope}
                  onChange={(e) => edit({ externalConsent: e.target.checked ? scope : undefined })}
                />
                전체 채팅방의 다음 요청부터 위 외부 전송에 동의합니다.
              </label>
            )}
          </>
        )}
      </div>
    </>
  )
}
