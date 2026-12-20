import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  BrainCircuit,
  Check,
  ChevronDown,
  Cloud,
  LayoutGrid,
  MessageSquareText,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Star,
} from 'lucide-react'
import {
  activeModel,
  assign,
  runsLocally,
  type ConnectedSettings,
  type Role,
} from '../../../shared/models/modelRoutes.ts'
import { intervalLabel } from '../../chat/memory/memorySchedule.ts'
import {
  modelRef,
  sameModel,
  selectModel,
  uniqueChoices,
  keyRequired,
  shareMemory,
  switchAssignment,
} from '../../../shared/models/modelChoices.ts'
import type { ModelConnection, ModelOption, ModelRef } from '../../../shared/types.ts'
import type { Catalogs } from './ModelConnections.tsx'
import { ProviderMark } from './ProviderMark.tsx'
import { cacheModels, modelInfo, publicModels, priceLabel } from '../../../shared/models/modelCatalog.ts'
import { flexQuote } from '../../../shared/models/serviceTier.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'
import { FlexRate } from '../../shared/ui/FlexRate.tsx'

type Props = {
  saved: ConnectedSettings
  draft: ConnectedSettings
  edit: (patch: Partial<ConnectedSettings>) => void
  connect: (id?: string) => void
  registry: Catalogs
  children: ReactNode
}
const norm = (value: string) => value.toLowerCase().replace(/[\s/_.-]+/g, '')
function status(c: ModelConnection, o?: ModelOption) {
  if (keyRequired(c)) return '인증 필요'
  if (runsLocally(c)) return o?.loaded === true ? '로드됨' : o?.loaded === false ? '설치됨' : '로컬'
  if (o?.price === 'free') return '무료'
  if (o?.price === 'paid') return '유료'
  return '외부 API'
}
const count = (size: number) => (size % 1024 === 0 ? size / 1024 + 'K' : size.toLocaleString('ko-KR'))

export function ModelPicker({ saved, draft, edit, connect, registry, children }: Props) {
  const { money } = useCostDisplay()
  const available = (c: ModelConnection) =>
    registry.canInspect(c) && !keyRequired(c) && (!['custom', 'vertex'].includes(c.provider) || !!c.baseUrl)
  const [role, setRole] = useState<Role>('chat')
  const [filter, filterBy] = useState('')
  const [term, search] = useState('')
  const [stars, starOnly] = useState(false)
  const [expanded, expand] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  function reveal(manual: boolean) {
    expand(true)
    if (manual) {
      const target = draft.connections.find((c) => c.id === filter)
      const current = activeModel(draft, role)
      if (target && target.id !== current.connectionId) {
        edit(
          switchAssignment(draft, {
            [role]: assign(current, target),
            separate: role === 'memory' || draft.separate,
          }),
        )
      } else if (role === 'memory' && !draft.separate)
        edit(switchAssignment(draft, { separate: true, memory: { ...draft.chat } }))
    }
    requestAnimationFrame(() => {
      panel.current?.scrollIntoView({ block: 'nearest' })
      if (manual) {
        const field = document.getElementById('ai-' + role + '-model')
        field?.focus()
        field?.scrollIntoView({ block: 'center' })
      } else
        panel.current?.querySelectorAll('details').forEach((d) => {
          d.open = true
        })
    })
  }
  const [limit, setLimit] = useState(60)
  const { connections, modelFavorites = [] } = draft
  const selected = activeModel(draft, role)
  const applied = activeModel(saved, role)
  const selectedInfo = modelInfo(
    draft,
    selected,
    registry.catalogs[selected.connectionId!]?.options.find((o) => o.id === selected.model),
  )
  const selectedFlex = flexQuote(selected, selectedInfo)
  const shown = connections.filter((c) => !filter || filter === c.id)
  const { catalogs, inspect } = registry
  useEffect(() => {
    for (const c of connections) {
      if (!catalogs[c.id] && runsLocally(c) && available(c)) void inspect(c)
    }
  }, [connections, catalogs, inspect])
  const isStar = (ref: ModelRef) => modelFavorites.some((f) => sameModel(f, ref))
  const adjust = (id = '') => {
    filterBy(id)
    search('')
    starOnly(false)
    setLimit(60)
  }
  function toggleStar(ref: ModelRef) {
    edit({
      modelFavorites: isStar(ref)
        ? modelFavorites.filter((f) => !sameModel(f, ref))
        : [...modelFavorites, ref],
    })
  }
  const rows = shown
    .flatMap((c) => {
      const catalog = catalogs[c.id]
      const options = new Map(catalog?.options.map((o) => [o.id, o]))
      const includeApplied = applied.provider === c.provider && applied.baseUrl === c.baseUrl
      const refs = uniqueChoices(
        [c],
        modelRef(selected),
        includeApplied ? modelRef(applied) : [],
        modelFavorites,
        draft.recentModels ?? [],
        [...options.keys()].map((model) => ({ connectionId: c.id, model })),
        (draft.modelCatalog ?? [])
          .filter((x) => x.connectionId === c.id)
          .map(({ model, connectionId }) => ({ model, connectionId })),
        ...(!catalog?.options.length && filter === c.id
          ? [publicModels(c).map((model) => ({ connectionId: c.id, model }))]
          : []),
      )
      return refs.map((ref) => ({ ref, c, option: options.get(ref.model) }))
    })
    .filter(
      ({ ref, c, option }) =>
        (!stars || isStar(ref)) &&
        [ref.model, c.name, option?.name ?? ''].some((s) => norm(s).includes(norm(term))),
    )
  const busy = shown.some((c) => catalogs[c.id]?.loading)
  const ready = connections.filter((c) => catalogs[c.id]?.options.length).length
  function railItem(c: ModelConnection) {
    const problem = !!catalogs[c.id]?.problem || !available(c)
    return (
      <button
        type="button"
        key={c.id}
        aria-pressed={filter === c.id}
        title={c.name}
        onClick={() => adjust(c.id)}
      >
        <ProviderMark provider={c.provider} />
        <span>{c.name === 'LM Studio / Bionic' ? 'LM Studio' : c.name}</span>
        <i
          className={problem ? 'warn' : catalogs[c.id] && !catalogs[c.id]?.loading ? 'ok' : ''}
          aria-label={problem ? '확인 필요' : catalogs[c.id]?.loading ? '조회 중' : '연결 상태'}
        />
      </button>
    )
  }
  function card(r: Role) {
    const mem = r === 'memory'
    const m = activeModel(draft, r)
    const c = connections.find((v) => v.id === m.connectionId)!
    const opt = catalogs[c.id]?.options.find((v) => v.id === m.model)
    const Icon = runsLocally(c) ? Monitor : Cloud
    return (
      <div className={'pick-slot' + (r === role ? ' selected' : '')}>
        <button
          type="button"
          aria-pressed={r === role}
          onClick={() => {
            setRole(r)
            adjust()
          }}
        >
          <span>
            {mem ? <BrainCircuit size={16} /> : <MessageSquareText size={16} />}{' '}
            {mem ? '기억·관계' : '대화 모델'} {!mem && <ChevronDown size={14} />}
          </span>
          <strong title={m.model}>{opt?.name || m.model || '모델 선택'}</strong>
          <small>
            <Icon size={14} />
            {c.name} · {status(c, opt)}
            {mem && ' · 기본 ' + intervalLabel(draft.interval)}
          </small>
        </button>
        {mem && (
          <label className="pick-link">
            대화와 동일
            <input
              type="checkbox"
              role="switch"
              checked={!draft.separate}
              onChange={(e) => {
                const linked = e.target.checked
                setRole(linked ? 'chat' : 'memory')
                adjust()
                edit(shareMemory({ ...draft, modelCatalog: cacheModels(draft, catalogs) }, linked))
              }}
            />
          </label>
        )}
      </div>
    )
  }
  return (
    <section className="pick-root">
      <div className="pick-layout">
        <div className="pick-side">
          <div className="row">
            <b>내 연결</b>
            <span className="spacer" />
            <button
              className="icon"
              type="button"
              title="연결 관리"
              onClick={() => connect(filter || undefined)}
            >
              <Settings2 size={16} />
            </button>
          </div>
          <button type="button" aria-pressed={!filter} onClick={() => adjust()}>
            <LayoutGrid size={16} />
            전체 모델
          </button>
          {[true, false].map((pc) => {
            const group = connections.filter((c) => runsLocally(c) === pc)
            return group.length ? (
              <div className="pick-group" key={String(pc)}>
                <small>{pc ? '로컬' : '외부 API'}</small>
                {group.map(railItem)}
              </div>
            ) : null
          })}
          <button type="button" className="secondary" onClick={() => connect()}>
            <Plus size={15} />
            연결 추가
          </button>
          <small className="pick-ready">{ready}개 연결에서 모델 확인</small>
        </div>
        <div className="pick-compact row">
          <select value={filter} onChange={(e) => adjust(e.target.value)} aria-label="연결별 모델 보기">
            <option value="">전체 모델</option>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button className="secondary" type="button" onClick={() => connect()}>
            <Plus size={14} />
            연결 추가
          </button>
        </div>
        <div className="pick-body">
          <div className="pick-roles">
            {card('chat')}
            {card('memory')}
          </div>
          <div className="pick-current-budget">
            <strong>{role === 'chat' ? '대화' : '기억'}</strong>
            <span>
              입력 {count(role === 'chat' ? draft.contextSize : draft.memorySize)} · 출력{' '}
              {count(selected.maxTokens)}
            </span>
            {selected.model && !runsLocally(selected) && (
              <span>
                {selectedFlex && '일반 '}
                {priceLabel(selectedInfo.rates, money)}
              </span>
            )}
            <button type="button" onClick={() => reveal(false)}>
              한도·단가 보기
            </button>
            {(selectedFlex || selectedInfo.flex) && (
              <FlexRate quote={selectedFlex} checkedAt={selectedInfo.flex?.checkedAt} />
            )}
          </div>
          {role === 'memory' && !draft.separate && (
            <p className="hint">아래에서 모델을 선택하면 기억·관계에 따로 사용합니다.</p>
          )}
          <div className="pick-tools row">
            <label>
              <Search size={16} />
              <input
                type="search"
                value={term}
                onChange={(e) => {
                  search(e.target.value)
                  setLimit(60)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault()
                }}
                aria-label="모델 검색"
                placeholder="모델명, ID, 연결 검색"
              />
            </label>
            <button
              type="button"
              className="secondary"
              aria-label="즐겨찾기만 보기"
              aria-pressed={stars}
              onClick={() => {
                starOnly(!stars)
                setLimit(60)
              }}
            >
              <Star size={15} />
              <span>즐겨찾기</span>
            </button>
            <button
              type="button"
              className="secondary"
              title="모델 목록 새로고침"
              aria-label="모델 목록 새로고침"
              disabled={busy || !shown.some(available)}
              onClick={() => shown.filter(available).forEach((c) => void inspect(c))}
            >
              <RefreshCw size={15} />
            </button>
          </div>
          {shown.some((c) => !runsLocally(c) && available(c) && !catalogs[c.id]) && (
            <p className="hint">
              연결을 선택하면 저장된 정보와 기본 목록을 볼 수 있습니다. 새로고침하면 사용 가능한 모델과 단가,
              Flex 지원 여부를 조회합니다.
            </p>
          )}
          {shown.map((c) => {
            const result = catalogs[c.id]
            const issue = keyRequired(c)
              ? '인증 필요'
              : !available(c)
                ? '연결 정보 필요'
                : result?.problem ||
                  (result && !result.loading && !result.options.length
                    ? c.provider === 'strata'
                      ? 'Strata에서 모델을 먼저 실행하세요.'
                      : '조회된 대화 모델 없음'
                    : '')
            return issue ? (
              <button type="button" key={c.id} className="pick-issue" onClick={() => connect(c.id)}>
                {c.name} · {issue} <b>연결 설정</b>
              </button>
            ) : null
          })}
          <div className="pick-table">
            <div className="pick-labels">
              <span>
                {role === 'chat' ? '대화' : '기억·관계'} 모델 선택 · {rows.length}
              </span>
              <span>연결</span>
              <span>컨텍스트</span>
              <span>상태</span>
            </div>
            {rows.slice(0, limit).map(({ c, ref, option }) => {
              const chosen = sameModel(selected, ref)
              const route = { ...c, ...ref }
              const info = modelInfo(draft, route, option)
              const flex = flexQuote(route, info)
              const size = info.contextWindow ?? info.maxInput
              const star = isStar(ref)
              const label = ref.model + ' · ' + c.name
              const offline = catalogs[c.id]?.problem
              const unlisted = !option && !offline && !catalogs[c.id]?.loading
              return (
                <div key={JSON.stringify(ref)} className={'pick-item' + (chosen ? ' selected' : '')}>
                  <button
                    type="button"
                    className="pick-row"
                    title={label}
                    aria-pressed={chosen}
                    disabled={!!keyRequired(c)}
                    onClick={() =>
                      edit(selectModel({ ...draft, modelCatalog: cacheModels(draft, catalogs) }, role, ref))
                    }
                  >
                    <span className="pick-title">
                      <i>{chosen && <Check size={13} />}</i>
                      <span>
                        <b>{option?.name || ref.model}</b>
                        {option?.name && option.name !== ref.model && <small>{ref.model}</small>}
                        {!runsLocally(c) && (
                          <small className="pick-rate">
                            {flex && '일반 '}
                            {priceLabel(info.rates, money)}
                          </small>
                        )}
                        {flex ? (
                          <FlexRate quote={flex} compact />
                        ) : info.flex?.supported === false ? (
                          <small>Flex 미지원</small>
                        ) : c.provider === 'openrouter' &&
                          option &&
                          !catalogs[c.id]?.reviewed?.includes(ref.model) ? (
                          <small>선택 시 Flex 지원 확인</small>
                        ) : null}
                        {info.maxOutput !== undefined && <small>최대 출력 {count(info.maxOutput)}</small>}
                        {!chosen && sameModel(applied, ref) && <small>현재 적용 중</small>}
                      </span>
                    </span>
                    <span className="pick-provider">
                      <ProviderMark provider={c.provider} />
                      {c.name}
                    </span>
                    <span>{size ? count(size) : '—'}</span>
                    <span className={runsLocally(c) ? 'pick-local' : ''}>
                      {offline
                        ? '확인 필요'
                        : unlisted
                          ? '미확인'
                          : !option && !runsLocally(c)
                            ? '참고용'
                            : status(c, option)}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={label + ' 즐겨찾기'}
                    aria-pressed={star}
                    className="icon"
                    onClick={() => toggleStar(ref)}
                  >
                    <Star size={16} fill={star ? 'currentColor' : 'none'} />
                  </button>
                </div>
              )
            })}
            {!rows.length && (
              <p className="hint pick-empty" role="status">
                {busy
                  ? '모델 목록을 불러오는 중…'
                  : stars
                    ? '즐겨찾기한 모델이 없습니다.'
                    : term
                      ? '일치하는 모델이 없습니다.'
                      : '모델을 불러오지 못하면 서버를 확인하거나 모델 ID를 직접 입력하세요.'}
              </p>
            )}
            {rows.length > limit && (
              <button type="button" className="secondary" onClick={() => setLimit(limit + 60)}>
                더 보기 · {rows.length - limit}개 남음
              </button>
            )}
          </div>
          <div className="pick-links row">
            <button type="button" onClick={() => reveal(true)}>
              <Plus size={14} />
              모델 ID 직접 입력
            </button>
            <span className="spacer" />
            <button
              type="button"
              onClick={() => (expanded ? expand(false) : reveal(false))}
              aria-expanded={expanded}
            >
              <SlidersHorizontal size={14} />
              세부 설정 {expanded ? '접기' : ''}
            </button>
          </div>
        </div>
      </div>
      <div ref={panel} hidden={!expanded} className="pick-advanced" onInvalidCapture={() => expand(true)}>
        {children}
      </div>
    </section>
  )
}
