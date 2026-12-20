import {
  BrainCircuit,
  CloudUpload,
  Info,
  Layers,
  MessageSquareText,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react'
import type { ModelConfig, ModelConnection, ModelOption } from '../../../shared/types.ts'
import {
  defaultRouterReasoning,
  routerOptions,
  type RouterReasoning,
} from '../../../shared/models/openRouterReasoning.ts'
import { effortLevels, supportsEffort, type ReasoningEffort } from '../../../shared/models/reasoning.ts'
import {
  activeModel,
  assign,
  consentScope,
  runsLocally,
  type ConnectedSettings,
  type Role,
} from '../../../shared/models/modelRoutes.ts'
import { InspectButton, needsKey, type Catalogs } from './ModelConnections.tsx'
import { ModelPicker } from './ModelPicker.tsx'
import { cacheModels, limits, modelInfo } from '../../../shared/models/modelCatalog.ts'
import { flexQuote } from '../../../shared/models/serviceTier.ts'
import { FlexRate } from '../../shared/ui/FlexRate.tsx'
import { selectModel, shareMemory, switchAssignment } from '../../../shared/models/modelChoices.ts'
import { ModelBudget } from './ModelBudget.tsx'
import { intervalLabel } from '../../chat/memory/memorySchedule.ts'
import { reasoningLabels } from '../../shared/ui/reasoningLabels.ts'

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

function RouterReasoningField({
  config,
  model,
  cachedOptions,
  change,
}: {
  config: ModelConfig
  model?: ModelOption
  cachedOptions?: RouterReasoning[]
  change: (value: RouterReasoning | number) => void
}) {
  const selected = config.routerReasoning ?? defaultRouterReasoning(config.model)
  const supported = model?.routerOptions ?? cachedOptions ?? routerOptions(config.model)
  const budget = typeof selected === 'number'
  const allowBudget = model?.routerBudget || budget
  // A saved preference must stay visible before the user refreshes the remote catalog.
  const choices = !budget && !supported.includes(selected) ? [...supported, selected] : supported
  const max = config.maxTokens - 1
  if (!config.model) return null
  if (choices.length < 2 && !allowBudget)
    return (
      <small>
        {model
          ? '이 모델에 표시할 추론 옵션이 없습니다.'
          : '목록을 조회하면 지원하는 추론 옵션이 표시됩니다.'}
      </small>
    )
  return (
    <>
      <div className="ai-interval" style={{ marginTop: 12 }}>
        <label className="field">
          추론 강도
          <select
            value={budget ? 'budget' : selected}
            onChange={(e) =>
              change(
                e.target.value === 'budget'
                  ? Math.min(1024, Math.floor(config.maxTokens / 2))
                  : (e.target.value as RouterReasoning),
              )
            }
          >
            {choices.map((value) => (
              <option key={value} value={value}>
                {reasoningLabels[value]}
              </option>
            ))}
            {allowBudget && <option value="budget">토큰 지정</option>}
          </select>
        </label>
        {budget ? (
          <NumberField label="추론 예산 (토큰)" value={selected} min={1} max={max} change={change} />
        ) : (
          <small>강도를 낮추면 답변에 더 많은 토큰을 쓸 수 있습니다.</small>
        )}
      </div>
      {budget && <small>각 방의 총 출력 한도보다 작게 지정하세요. 모델마다 허용하는 범위가 다릅니다.</small>}
      {model && (budget ? !model.routerBudget : !supported.includes(selected)) && (
        <small className="error">
          저장된 값의 지원 여부를 확인할 수 없습니다. 추론 설정을 다시 선택하세요.
        </small>
      )}
    </>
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
    edit(
      switchAssignment(
        { ...draft, modelCatalog: cacheModels(draft, registry.catalogs) },
        {
          chat,
          memory,
          separate: chatLocal !== memoryLocal || (draft.separate && chat.model !== memory.model),
        },
      ),
    )
  }

  function card(role: Role) {
    const recording = role === 'memory'
    const shared = recording && !draft.separate
    const cfg = activeModel(draft, role)
    const item = route(draft, role)
    const catalog = registry.catalogs[item.id]
    const selected = status(role)
    const info = modelInfo(draft, cfg, selected)
    const flex = flexQuote(cfg, info)
    const { maxInput, maxOutput } = limits(info, cfg.maxTokens)
    const setInput = (n: number) => edit(recording ? { memorySize: n } : { contextSize: n })
    const Icon = recording ? BrainCircuit : MessageSquareText
    const change = (patch: Partial<typeof cfg>) => edit({ [role]: { ...cfg, ...patch } })
    const choose = (link: ModelConnection) => edit(switchAssignment(draft, { [role]: assign(cfg, link) }))
    const changeModel = (model: string) => {
      const next = { ...draft, modelCatalog: cacheModels(draft, registry.catalogs) }
      if (
        model &&
        (catalog?.options.some((o) => o.id === model) ||
          draft.modelBudgets?.some((b) => b.connectionId === item.id && b.model === model))
      )
        edit(selectModel(next, role, { model, connectionId: item.id }))
      else change({ model, disableReasoning: false, routerReasoning: undefined, reasoningEffort: undefined })
    }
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
            <input
              type="checkbox"
              checked={shared}
              onChange={(e) =>
                edit(
                  shareMemory(
                    { ...draft, modelCatalog: cacheModels(draft, registry.catalogs) },
                    e.target.checked,
                  ),
                )
              }
            />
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
        {!shared && (flex || info.flex) && (
          <div className="ai-quiet stack">
            <FlexRate quote={flex} checkedAt={info.flex?.checkedAt} />
            {flex && <small>채팅방 설정의 입출력에서 대화와 기억 등급을 따로 선택할 수 있습니다.</small>}
          </div>
        )}
        {recording && selected?.structured === false && (
          <small className="ai-caution">
            구조화 출력 지원이 확인되지 않아 기억 갱신에 실패할 수 있습니다.
          </small>
        )}
        <details className="ai-tuning">
          <summary>
            생성 설정 · 입력 {count(inputLimit)} 토큰{flex && ' · 일반 단가'}
          </summary>
          <ModelBudget
            info={info}
            local={local(role)}
            input={inputLimit}
            output={cfg.maxTokens}
            change={setInput}
          />
          <div className="ai-numbers">
            <NumberField
              label="입력 한도"
              value={inputLimit}
              min={1024}
              max={maxInput ?? Number.MAX_SAFE_INTEGER}
              change={setInput}
            />
            {!shared && (
              <>
                <NumberField
                  label="총 출력 한도"
                  value={cfg.maxTokens}
                  min={128}
                  max={maxOutput ?? Number.MAX_SAFE_INTEGER}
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
              model={selected}
              cachedOptions={info.routerOptions}
              change={(routerReasoning) => change({ routerReasoning })}
            />
          )}
          {!shared && supportsEffort(cfg) && (
            <div className="ai-interval" style={{ marginTop: 12 }}>
              <label className="field">
                추론 강도
                <select
                  value={cfg.reasoningEffort ?? ''}
                  onChange={(e) =>
                    change({ reasoningEffort: (e.target.value || undefined) as ReasoningEffort | undefined })
                  }
                >
                  <option value="">제공자 기본값</option>
                  {effortLevels.map((value) => (
                    <option key={value} value={value}>
                      {reasoningLabels[value]}
                    </option>
                  ))}
                </select>
              </label>
              <small>강도를 낮추면 답변에 더 많은 토큰을 쓸 수 있습니다.</small>
            </div>
          )}
          {!shared && (
            <small>추론 모델은 총 출력 한도 안에서 추론과 본문에 토큰을 나눠 쓸 수 있습니다.</small>
          )}
          {!recording && (
            <small>총 출력 한도와 온도는 새 방에 적용됩니다. 추론 설정은 기존 방에도 적용됩니다.</small>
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
            <small>
              기본 주기입니다. 0은 수동, 1은 매 턴, 2~100은 지정한 턴마다 갱신합니다. 채팅방에서 따로 정한
              주기가 우선합니다. 갱신마다 모델에 한 번 더 요청합니다.
            </small>
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="stack pick-workspace">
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
      <div className="stack pick-notices">
        {status('memory')?.structured === false && (
          <div className="ai-caution">
            기억·관계 모델에 구조화 출력 지원 표시가 없습니다. 갱신이 실패할 수 있습니다.
          </div>
        )}
        {roles.some((r) => {
          const m = activeModel(draft, r)
          const cap = limits(modelInfo(draft, m, status(r)), m.maxTokens)
          return (
            m.maxTokens > (cap.maxOutput ?? Infinity) ||
            (r === 'chat' ? draft.contextSize : draft.memorySize) > (cap.maxInput ?? Infinity)
          )
        }) && (
          <div className="ai-caution">모델 한도를 초과합니다. 세부 설정에서 입력과 출력을 조정하세요.</div>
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
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    edit(shareMemory({ ...draft, modelCatalog: cacheModels(draft, registry.catalogs) }, true))
                  }
                >
                  <Layers size={14} />
                  대화 모델 하나로 처리
                </button>
              )}
              {draft.interval > 0 && (
                <button type="button" className="secondary" onClick={() => edit({ interval: 0 })}>
                  기본 주기를 수동으로 전환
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
                    : '기본 ' + intervalLabel(draft.interval) + ' · 채팅방별 자동 갱신 또는 직접 갱신 시'}
                </small>
                <p>
                  {role === 'chat'
                    ? '플랫폼·작품 지침, 선택된 로어북, 페르소나, 활성 노트, 최근 원문과 새 입력, 고정한 대화의 입력·답변 원문 전체, 이전 청크 전문과 검색·직접 선택한 청크, 공통 메모와 선택된 사실·관계'
                    : '기록 지침, 사용자와 참여자 이름, 미처리 대화와 공통 메모, 관련 사실·관계'}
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
      </div>
    </div>
  )
}
