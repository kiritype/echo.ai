import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Cable, Check, Coins, RotateCcw } from 'lucide-react'
import {
  defaultPrompts,
  type Library,
  type ModelConnection,
  type Provider,
  type Settings,
} from '../../shared/types.ts'
import {
  assign,
  connectedSettings,
  consentScope,
  mobileKeylessConnection,
  needsStudioReset,
  type ConnectedSettings,
} from '../../shared/models/modelRoutes.ts'
import { routerBudgetIssue } from '../../shared/models/openRouterReasoning.ts'
import { costDisplayError } from '../../shared/models/costDisplay.ts'
import { CostDisplayProvider } from '../shared/ui/CostDisplay.tsx'
import { CostSettings } from './models/CostSettings.tsx'
import { ModelAssignments } from './models/ModelAssignments.tsx'
import { vertexTarget } from '../../shared/models/vertexTarget.ts'
import { needKey } from '../../shared/models/modelChoices.ts'
import { cacheModels, requestBudget } from '../../shared/models/modelCatalog.ts'
import { Connections, newConnection, useCatalogs } from './models/ModelConnections.tsx'
import type { QuickProvider } from './models/ProviderMark.tsx'
import { errorText } from '../shared/api/api.ts'
import { SecurityPanel } from './security/SecurityPanel.tsx'
import { LabsPanel } from './labs/LabsPanel.tsx'
import { resolveSceneModel, sceneConsentScope } from '../../labs/illustrations/model.ts'
import { ProgramSettings } from '../app/Program.tsx'
import { useSecurity } from './security/Security.tsx'
import { SettingsNavigation, tabs, type SettingsTab } from './SettingsNavigation.tsx'
import { SettingsTransfer } from './SettingsTransfer.tsx'

type Notice = { error?: string; message?: string }

type Props = {
  library: Pick<Library, 'settings' | 'defaults' | 'settingsRevision'>
  onSave: (settings: Settings, baseRevision?: string) => Promise<void>
  onTabChange: (tab: SettingsTab) => void
  onDirty?: (dirty: boolean) => void
  onSaving?: (saving: boolean) => void
  tab: SettingsTab
  initialProvider?: QuickProvider
  pending?: boolean
}

const promptFields = [
  {
    key: 'platformPrompt',
    label: '플랫폼 프롬프트',
    hint: '모든 방에서 작품의 메인 프롬프트보다 먼저 전달됩니다. 기본 문체와 장면 분량을 정하세요.',
  },
  {
    key: 'memoryPrompt',
    label: '기억 작성·요약 프롬프트',
    hint: '각 턴의 요약과 검색 키워드, 오래 기억할 사실의 기록 기준을 정합니다.',
  },
  {
    key: 'relationPrompt',
    label: '관계 프롬프트',
    hint: '인물 사이의 관계와 변화를 어떤 근거로 기록할지 정합니다.',
  },
] as const

function PromptFields({ draft, edit }: { draft: Settings; edit: (patch: Partial<Settings>) => void }) {
  const [index, choose] = useState(0)
  const { key, label, hint } = promptFields[index]
  return (
    <>
      <div className="ai-presets">
        {promptFields.map((entry, i) => (
          <button key={entry.key} type="button" aria-pressed={index === i} onClick={() => choose(i)}>
            {['플랫폼', '기억 작성·요약', '관계 기록'][i]}
          </button>
        ))}
      </div>
      <div className="stack ai-prompt">
        <div className="row">
          <h2>{label}</h2>
          <span className="spacer" />
          <button
            className="secondary"
            type="button"
            disabled={draft[key] === defaultPrompts[key]}
            onClick={() => edit({ [key]: defaultPrompts[key] })}
          >
            <RotateCcw size={14} />
            기본값 복원
          </button>
        </div>
        <p className="hint">
          {hint} {index !== 0 && '채팅방에서 대체하면 해당 지침만 사용합니다. 다음 기록부터 적용됩니다.'}
        </p>
        <textarea
          key={key}
          aria-label={label}
          value={draft[key]}
          rows={15}
          maxLength={30000}
          onChange={(event) => edit({ [key]: event.target.value })}
        />
        <div className="ai-line">
          <small>
            {'{{user}} 방의 페르소나 이름 · {{char}} 작품 제목'}
            {index !== 0 && ' · {{length}} 요약 글자 수'}
          </small>
          <span className="spacer" />
          <small>{draft[key].length.toLocaleString('ko-KR')} / 30,000자</small>
        </div>
        <p className="hint">
          빈 지침은 생략합니다.{' '}
          {index !== 0 && '기억과 관계는 한 번의 JSON 요청으로 기록하며 추가 요약 지침은 별도로 덧붙입니다.'}
        </p>
      </div>
    </>
  )
}

export function SettingsPanel({
  library,
  onSave,
  onTabChange,
  onDirty,
  onSaving,
  tab: requestedTab,
  initialProvider,
  pending = false,
}: Props) {
  const security = useSecurity()
  const remote = !!security.status.remote
  const tab = remote && requestedTab === 'security' ? 'models' : requestedTab
  const saved = { ...connectedSettings(library.settings), baseRevision: library.settingsRevision }
  const canAdd = (provider: Provider) => !remote || ['lmstudio', 'strata', 'custom'].includes(provider)
  // A draft must not be able to change the credentials of a saved connection.
  function canEdit(id: string) {
    const previous = saved.connections.find((item) => item.id === id)
    return !remote || !previous || mobileKeylessConnection(previous)
  }
  const canInspect = (item: ModelConnection) => !remote || !canEdit(item.id) || mobileKeylessConnection(item)
  const [landing] = useState(() => {
    if (!initialProvider || tab !== 'connections') return
    const item = saved.connections.find((item) => item.provider === initialProvider)
    if (item) return { id: item.id }
    if (!canAdd(initialProvider)) return { id: '', error: '이 연결은 PC에서 먼저 등록하세요.' }
    if (saved.connections.length >= 100)
      return {
        id: '',
        error: '기존 연결을 정리한 후 새 연결을 추가하세요. 최대 100개까지 등록할 수 있습니다.',
      }
    const extra = newConnection(initialProvider, saved.connections, library.defaults)
    return { id: extra.id, extra }
  })
  const [edits, setEdits] = useState<typeof saved | undefined>(
    landing?.extra ? { ...saved, connections: [...saved.connections, landing.extra] } : undefined,
  )
  const [saving, setSaving] = useState(false)
  // Navigation can come from browser history as well as the rail. Keep a validation
  // message with its destination while sharing the editable draft across sections.
  const [notice, report] = useState<(Notice & { tab: SettingsTab }) | undefined>(
    landing?.error ? { tab, error: landing.error } : undefined,
  )
  const { error, message } = notice?.tab === tab ? notice : {}
  const [connection, open] = useState(landing?.id ?? '')
  const viewport = useRef<HTMLDivElement>(null)
  const draft = edits ?? saved
  const stale = draft.baseRevision !== library.settingsRevision
  const registry = useCatalogs(canInspect, draft, () => {
    setEdits((previous) => previous ?? saved)
    report(undefined)
  })
  const loadingPrices = draft.connections.some(
    (c) => ['google', 'openrouter', 'openai'].includes(c.provider) && registry.catalogs[c.id]?.loading,
  )
  const partialPrices = Object.values(registry.catalogs).some((c) => c.partial)
  const costChanged = draft.costDisplay !== saved.costDisplay
  const costIssue = costDisplayError(draft.costDisplay)
  const scope = consentScope(draft)
  const needsConsent = !!scope && scope !== draft.externalConsent
  const dirty = !!edits
  useLayoutEffect(() => onDirty?.(dirty), [onDirty, dirty])
  useLayoutEffect(() => onSaving?.(saving), [onSaving, saving])
  useEffect(() => {
    viewport.current?.scrollTo(0, 0)
    viewport.current?.parentElement
      ?.querySelector('.ai-rail [aria-current]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [tab])
  useEffect(() => {
    if (connection && tab === 'connections')
      document.getElementById('connection-' + connection)?.scrollIntoView({ block: 'nearest' })
  }, [connection, tab])
  useEffect(() => {
    if (tab === 'models' && error && error === costIssue)
      viewport.current?.querySelector('.ai-cost')?.scrollIntoView({ block: 'center' })
  }, [tab, error, costIssue])

  function go(next: SettingsTab, feedback?: Notice) {
    if (saving || security.busy || (next === tab && !feedback)) return
    report(feedback ? { tab: next, ...feedback } : undefined)
    if (next !== tab) onTabChange(next)
  }

  function edit(patch: Partial<ConnectedSettings>) {
    report(undefined)
    const next = { ...draft, ...patch }
    if (consentScope(next) !== scope) delete next.externalConsent
    const scene = next.illustration?.promptModel
    if (!remote && next.illustration && scene?.consent && scene.consent !== sceneConsentScope(next)) {
      next.illustration = { ...next.illustration, promptModel: { ...scene, consent: undefined } }
    }
    setEdits(next)
  }
  function add(provider: Provider) {
    if (!canAdd(provider)) return
    const item = newConnection(provider, draft.connections, library.defaults)
    edit({ connections: [...draft.connections, item] })
    open(item.id)
  }
  function update(item: ModelConnection) {
    if (!canEdit(item.id) || !canAdd(item.provider)) return
    const previous = draft.connections.find((entry) => entry.id === item.id)!
    if (
      previous.apiKey !== item.apiKey ||
      previous.baseUrl !== item.baseUrl ||
      previous.provider !== item.provider
    )
      registry.reset(item.id)
    edit({
      connections: draft.connections.map((entry) => (entry.id === item.id ? item : entry)),
      ...((item.provider !== previous.provider || item.baseUrl !== previous.baseUrl) && {
        modelFavorites: draft.modelFavorites?.filter((ref) => ref.connectionId !== item.id),
        modelCatalog: draft.modelCatalog?.filter((ref) => ref.connectionId !== item.id),
        modelBudgets: draft.modelBudgets?.filter((ref) => ref.connectionId !== item.id),
        recentModels: draft.recentModels?.filter((ref) => ref.connectionId !== item.id),
      }),
      ...(draft.chat.connectionId === item.id && { chat: assign(draft.chat, item) }),
      ...(draft.memory.connectionId === item.id && { memory: assign(draft.memory, item) }),
    })
  }
  function remove(item: ModelConnection) {
    if (!canEdit(item.id)) return
    const warning = remote ? '' : ' 저장하면 이 연결의 API 키도 지워집니다.'
    if (!confirm('“' + item.name + '” 연결을 삭제할까요?' + warning)) return
    registry.reset(item.id)
    const connections = draft.connections.filter((entry) => entry.id !== item.id)
    edit({
      connections,
      ...(draft.memory.connectionId === item.id && { memory: assign(draft.memory, connections[0]) }),
    })
    open('')
  }

  async function save() {
    if (saving || loadingPrices || stale) return
    if (costIssue) {
      go('models', { error: costIssue })
      return
    }
    const budgetIssue = routerBudgetIssue(draft)
    if (budgetIssue) {
      go('models', { error: budgetIssue.message })
      return
    }
    const names = new Set<string>()
    for (const item of draft.connections) {
      const name = item.name.trim()
      if (!canInspect(item)) {
        go('connections', { error: '인증이 필요한 연결은 PC에서 등록하세요.' })
        open(item.id)
        return
      }
      if (needsStudioReset(item)) {
        go('connections', {
          error: 'Google AI Studio 연결을 공식 주소로 변경한 뒤 API 키를 다시 입력하세요.',
        })
        open(item.id)
        return
      }
      if (item.provider === 'vertex' && !vertexTarget(item.baseUrl)) {
        go('connections', { error: 'Vertex AI 프로젝트 ID와 위치를 확인하세요.' })
        open(item.id)
        return
      }
      if (!name || names.has(name) || (item.provider === 'custom' && !item.baseUrl.trim())) {
        go('connections', {
          error: !name
            ? '연결 이름을 입력하세요.'
            : names.has(name)
              ? '연결마다 다른 이름을 입력하세요.'
              : '호환 API 주소를 입력하세요.',
        })
        open(item.id)
        return
      }
      names.add(name)
    }
    const needsSetup = needKey(draft)
    if (
      needsSetup &&
      (draft.chat.model !== saved.chat.model ||
        draft.memory.model !== saved.memory.model ||
        scope !== consentScope(saved))
    ) {
      go('connections', {
        error: (remote ? 'PC에서 ' : '') + needsSetup.name + ' 연결의 인증 정보를 확인하세요.',
      })
      open(needsSetup.id)
      return
    }
    if (needsConsent && (tab === 'models' || scope !== consentScope(saved))) {
      go('models', { error: '외부로 보내는 내용과 요금 안내를 확인하고 전송에 동의해 주세요.' })
      return
    }
    if (
      !remote &&
      draft.labs?.illustrations &&
      (tab === 'labs' ||
        draft.illustration !== saved.illustration ||
        sceneConsentScope(draft) !== sceneConsentScope(saved))
    ) {
      try {
        resolveSceneModel(draft)
      } catch (e) {
        go('labs', { error: errorText(e) })
        return
      }
    }
    report(undefined)
    setSaving(true)
    try {
      // A vault edit in another tab may have changed the primary persona.
      // Managed model slots never need their own copy of a new key on the wire.
      const modelCatalog = cacheModels(draft, registry.catalogs)
      for (const role of ['chat', 'memory'] as const) {
        const budget = requestBudget({ ...draft, modelCatalog }, role)
        if (budget.input < (role === 'chat' ? draft.contextSize : draft.memorySize))
          throw Error(
            (role === 'chat' ? '대화' : '기억') +
              ' 입력 한도를 ' +
              budget.input.toLocaleString('ko-KR') +
              '토큰 이하로 조정하세요.',
          )
      }
      const { baseRevision, ...values } = draft
      await onSave(
        {
          ...values,
          modelCatalog,
          userName: library.settings.userName,
          persona: library.settings.persona,
          chat: { ...draft.chat, apiKey: '' },
          memory: { ...draft.memory, apiKey: '' },
        },
        baseRevision,
      )
      setEdits(undefined)
      report({
        tab,
        message: costChanged
          ? '설정을 저장했습니다. 이전 영수증에도 새 표시 기준을 적용했습니다.'
          : '설정을 저장했습니다. 다음 요청부터 적용합니다.',
      })
    } catch (e) {
      report({ tab, error: errorText(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="ai-settings">
      <SettingsNavigation
        tab={tab}
        go={go}
        busy={saving || security.busy}
        demo={!!security.status.demo}
        remote={remote}
      />
      <div className="ai-content" ref={viewport}>
        {tab === 'program' ? (
          <ProgramSettings />
        ) : tab === 'security' ? (
          <SecurityPanel dirty={dirty} pending={pending} connections={() => go('connections')} />
        ) : (
          <form
            className="ai-page"
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <fieldset disabled={saving} className="stack ai-layout">
              <div className="ai-line ai-title">
                <h1>{tabs[tab][0]}</h1>
                <span className="spacer" />
                {tab === 'models' && (
                  <>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        const panel = viewport.current?.querySelector('.ai-cost')
                        panel?.scrollIntoView({ block: 'center' })
                        panel?.querySelector('select')?.focus({ preventScroll: true })
                      }}
                    >
                      <Coins size={16} />
                      비용 표시
                    </button>
                    <button type="button" className="secondary" onClick={() => go('connections')}>
                      <Cable size={16} />
                      연결 관리
                    </button>
                  </>
                )}
                {tab === 'connections' && (
                  <button type="button" className="secondary" onClick={() => go('models')}>
                    모델 배정
                    <ArrowRight size={16} />
                  </button>
                )}
              </div>
              {tab === 'models' ? (
                <CostDisplayProvider value={draft.costDisplay}>
                  <SettingsTransfer
                    scope="global"
                    settings={draft}
                    catalogs={registry.catalogs}
                    edit={edit}
                    disabled={saving || loadingPrices}
                  />
                  <ModelAssignments
                    {...{ saved, draft, edit, registry }}
                    connect={(id) => {
                      go(
                        'connections',
                        id
                          ? undefined
                          : { message: '원하는 위치의 연결을 먼저 추가한 뒤 모델을 배정하세요.' },
                      )
                      open(id ?? '')
                    }}
                  />
                  <CostSettings value={draft.costDisplay} change={(costDisplay) => edit({ costDisplay })} />
                </CostDisplayProvider>
              ) : tab === 'connections' ? (
                <Connections
                  draft={draft}
                  active={connection}
                  defaults={library.defaults}
                  {...{ open, add, update, remove, registry, canAdd, canEdit }}
                />
              ) : tab === 'labs' ? (
                <LabsPanel draft={draft} edit={edit} remote={remote} registry={registry} />
              ) : (
                <PromptFields draft={draft} edit={edit} />
              )}
            </fieldset>
            <div className="ai-footer">
              {stale ? (
                <p className="error" role="alert">
                  다른 창에서 설정을 변경했습니다. 이 화면에 초안을 유지했습니다.{' '}
                  <a href={'#settings/' + tab} target="_blank" rel="noopener noreferrer">
                    새 탭에서 최신 설정 보기
                  </a>
                </p>
              ) : error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : tab === 'models' && needsConsent ? (
                <button
                  type="button"
                  className="pick-consent"
                  onClick={() => {
                    const panel = viewport.current?.querySelector('.ai-exposure')
                    panel?.scrollIntoView({ block: 'center' })
                    panel?.querySelector('input')?.focus({ preventScroll: true })
                  }}
                >
                  외부 전송 범위 확인 후 동의하기 <ArrowRight size={15} />
                </button>
              ) : message ? (
                <span className="hint" role="status">
                  {message}
                </span>
              ) : (
                <small>
                  {loadingPrices
                    ? '모델과 Flex 단가를 조회하고 있습니다.'
                    : partialPrices
                      ? '일부 Flex 정보를 확인하지 못해 이전 조회값이나 내장 정보를 사용합니다.'
                      : costChanged
                        ? '저장하면 이전 영수증에도 새 표시 기준을 적용합니다.'
                        : edits
                          ? '모든 채팅방의 다음 요청부터 적용합니다.'
                          : '진행 중인 작업은 원래 설정으로 마칩니다.'}
                </small>
              )}
              <span className="spacer" />
              <button
                className="secondary"
                type="button"
                disabled={!edits || saving}
                onClick={() => {
                  if (stale && !confirm('이 화면의 초안을 버리고 최신 설정을 불러올까요?')) return
                  report(undefined)
                  for (const item of draft.connections) registry.reset(item.id)
                  setEdits(undefined)
                  open('')
                }}
              >
                {stale ? '최신 설정 불러오기' : '되돌리기'}
              </button>
              <button
                className="primary"
                type="submit"
                disabled={saving || stale || loadingPrices || !edits || (tab === 'models' && needsConsent)}
              >
                <Check size={16} />
                {saving ? '저장 중…' : tab === 'models' ? '설정 적용' : '저장'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
