import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  ArrowRight,
  Cable,
  Check,
  MessagesSquare,
  NotebookPen,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  TextQuote,
  UserRound,
} from 'lucide-react'
import {
  defaultPrompts,
  providers,
  type Library,
  type ModelConnection,
  type Provider,
  type Settings,
} from '../shared.ts'
import { assign, connectedSettings, consentScope, type ConnectedSettings } from '../modelRoutes.ts'
import { ModelAssignments } from './ModelAssignments.tsx'
import { vertexTarget } from '../vertexTarget.ts'
import { needKey } from '../modelChoices.ts'
import { Connections, useCatalogs } from './ModelConnections.tsx'
import { VaultPanel } from './Vault.tsx'
import { errorText } from './api.ts'
import { SecurityPanel } from './SecurityPanel.tsx'
import { useSecurity } from './Security.tsx'
import './settings.css'

const tabs = {
  personas: ['페르소나', UserRound],
  notes: ['유저노트', NotebookPen],
  models: ['모델 배정', SlidersHorizontal],
  connections: ['연결 관리', Cable],
  prompts: ['기본 프롬프트', TextQuote],
  preview: ['새 방 미리보기', MessagesSquare],
  jobs: ['처리 현황', Activity],
  security: ['보안 및 개인정보', ShieldCheck],
} as const
const sections = [
  ['내 보관함', ['personas', 'notes']],
  ['AI 설정', ['models', 'connections', 'prompts']],
  ['적용 확인', ['preview', 'jobs']],
  ['앱 설정', ['security']],
] as const

export type SettingsTab = keyof typeof tabs
type Props = {
  library: Library
  onSave: (settings: Settings) => Promise<void>
  onClose: () => void
  onVaultChange: () => Promise<void>
  onDirty?: (dirty: boolean) => void
  initialTab?: SettingsTab
  initialProvider?: 'openrouter' | 'lmstudio' | 'strata' | 'vertex'
  jobs?: ReactNode
  preview?: ReactNode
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
    hint: '줄거리에 남길 사건과 장기 기억에 저장할 사실의 기준을 정합니다.',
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
            {'{{user}} 내 이름 · {{char}} 대표 인물'}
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

function newConnection(
  provider: Provider,
  connections: ModelConnection[],
  defaults: Library['defaults'],
): ModelConnection {
  const base = providers[provider]
  const names = new Set(connections.map((item) => item.name))
  let name = base
  for (let i = 2; names.has(name); i++) name = base + ' ' + i
  return { id: crypto.randomUUID(), provider, baseUrl: defaults[provider], name, apiKey: '' }
}

export function SettingsPanel({
  library,
  onSave,
  onVaultChange,
  onDirty,
  initialTab = 'models',
  initialProvider,
  jobs,
  preview,
  pending = false,
}: Props) {
  const security = useSecurity()
  const saved = connectedSettings(library.settings)
  const [landing] = useState(() => {
    if (!initialProvider || initialTab !== 'connections') return
    const item = saved.connections.find((item) => item.provider === initialProvider)
    if (item) return { id: item.id }
    if (saved.connections.length >= 100)
      return {
        id: '',
        error: '기존 연결을 정리한 후 새 연결을 추가하세요. 최대 100개까지 등록할 수 있습니다.',
      }
    const extra = newConnection(initialProvider, saved.connections, library.defaults)
    return { id: extra.id, extra }
  })
  const [tab, choose] = useState<SettingsTab>(initialTab)
  const [edits, setEdits] = useState<ConnectedSettings | undefined>(
    landing?.extra ? { ...saved, connections: [...saved.connections, landing.extra] } : undefined,
  )
  const [vaultDirty, setVaultDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(landing?.error ?? '')
  const [message, notify] = useState('')
  const [connection, open] = useState(landing?.id ?? '')
  const viewport = useRef<HTMLDivElement>(null)
  const registry = useCatalogs()
  const draft = edits ?? saved
  const scope = consentScope(draft)
  const vault = tab === 'personas' || tab === 'notes'
  const needsConsent = !!scope && scope !== draft.externalConsent
  const dirty = !!edits || vaultDirty
  useEffect(() => onDirty?.(dirty), [onDirty, dirty])
  useEffect(() => {
    if (connection && tab === 'connections')
      document
        .getElementById('key-' + connection)
        ?.closest('.ai-entry')
        ?.scrollIntoView({ block: 'nearest' })
  }, [connection, tab])

  function clear() {
    setError('')
    notify('')
  }
  function go(next: SettingsTab) {
    if (saving || security.busy || next === tab) return
    if (vaultDirty && !confirm('보관함의 저장하지 않은 변경을 버리고 이동할까요?')) return
    setVaultDirty(false)
    clear()
    choose(next)
    viewport.current?.scrollTo(0, 0)
  }
  useEffect(() => {
    function switchTab(event: Event) {
      const next = (event as CustomEvent<SettingsTab>).detail
      if (Object.hasOwn(tabs, next)) go(next)
    }
    window.addEventListener('echo-settings-tab', switchTab)
    return () => window.removeEventListener('echo-settings-tab', switchTab)
  })

  function edit(patch: Partial<ConnectedSettings>) {
    clear()
    const next = { ...draft, ...patch }
    if (consentScope(next) !== scope) delete next.externalConsent
    setEdits(next)
  }
  function add(provider: Provider) {
    const item = newConnection(provider, draft.connections, library.defaults)
    edit({ connections: [...draft.connections, item] })
    open(item.id)
  }
  function update(item: ModelConnection) {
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
        recentModels: draft.recentModels?.filter((ref) => ref.connectionId !== item.id),
      }),
      ...(draft.chat.connectionId === item.id && { chat: assign(draft.chat, item) }),
      ...(draft.memory.connectionId === item.id && { memory: assign(draft.memory, item) }),
    })
  }
  function remove(item: ModelConnection) {
    if (!confirm('“' + item.name + '” 연결을 삭제할까요? 저장하면 이 연결의 API 키도 지워집니다.')) return
    registry.reset(item.id)
    const connections = draft.connections.filter((entry) => entry.id !== item.id)
    edit({
      connections,
      ...(draft.memory.connectionId === item.id && { memory: assign(draft.memory, connections[0]) }),
    })
    open('')
  }

  async function save() {
    if (saving) return
    const names = new Set<string>()
    for (const item of draft.connections) {
      const name = item.name.trim()
      if (item.provider === 'vertex' && !vertexTarget(item.baseUrl)) {
        go('connections')
        open(item.id)
        setError('Vertex AI 프로젝트 ID와 위치를 확인하세요.')
        return
      }
      if (!name || names.has(name) || (item.provider === 'custom' && !item.baseUrl.trim())) {
        go('connections')
        open(item.id)
        setError(
          !name
            ? '연결 이름을 입력하세요.'
            : names.has(name)
              ? '연결마다 다른 이름을 입력하세요.'
              : '호환 API 주소를 입력하세요.',
        )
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
      go('connections')
      open(needsSetup.id)
      setError(needsSetup.name + ' 연결의 인증 정보를 확인하세요.')
      return
    }
    if (needsConsent && (tab === 'models' || scope !== consentScope(saved))) {
      go('models')
      setError('외부로 보내는 내용과 요금 안내를 확인하고 전송에 동의해 주세요.')
      return
    }
    clear()
    setSaving(true)
    try {
      // The vault may have changed while the AI settings were being edited.
      // Managed model slots never need their own copy of a new key on the wire.
      await onSave({
        ...draft,
        userName: library.settings.userName,
        persona: library.settings.persona,
        chat: { ...draft.chat, apiKey: '' },
        memory: { ...draft.memory, apiKey: '' },
      })
      setEdits(undefined)
      notify('설정을 저장했습니다. 다음 요청부터 적용합니다.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="ai-settings">
      <nav className="ai-rail" aria-label="전체 설정">
        {sections.map(([group, items]) => (
          <div key={group}>
            <small>{group}</small>
            {items.map((id) => {
              const [label, Icon] = tabs[id]
              return (
                <button
                  key={id}
                  type="button"
                  disabled={saving || security.busy || (id === 'security' && security.status.demo)}
                  aria-current={id === tab ? 'page' : undefined}
                  onClick={() => go(id)}
                >
                  <Icon size={17} />
                  {label}
                </button>
              )
            })}
          </div>
        ))}
      </nav>
      <div className="ai-content" ref={viewport}>
        {tab === 'security' ? (
          <SecurityPanel dirty={dirty} pending={pending} connections={() => go('connections')} />
        ) : vault ? (
          <VaultPanel
            key={tab}
            kind={tab === 'personas' ? 'persona' : 'note'}
            onChange={onVaultChange}
            onDirty={setVaultDirty}
          />
        ) : tab === 'jobs' || tab === 'preview' ? (
          <div className="ai-page">{tab === 'jobs' ? jobs : preview}</div>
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
                  <button type="button" className="secondary" onClick={() => go('connections')}>
                    <Cable size={16} />
                    연결 관리
                  </button>
                )}
                {tab === 'connections' && (
                  <button type="button" className="secondary" onClick={() => go('models')}>
                    모델 배정
                    <ArrowRight size={16} />
                  </button>
                )}
              </div>
              {tab === 'models' ? (
                <ModelAssignments
                  {...{ saved, draft, edit, registry }}
                  connect={(id) => {
                    go('connections')
                    open(id ?? '')
                    if (!id) notify('원하는 위치의 연결을 먼저 추가한 뒤 모델을 배정하세요.')
                  }}
                />
              ) : tab === 'connections' ? (
                <Connections
                  draft={draft}
                  active={connection}
                  defaults={library.defaults}
                  {...{ open, add, update, remove, registry }}
                />
              ) : (
                <PromptFields draft={draft} edit={edit} />
              )}
            </fieldset>
            <div className="ai-footer">
              {error ? (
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
                  {edits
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
                  clear()
                  for (const item of draft.connections) registry.reset(item.id)
                  setEdits(undefined)
                  open('')
                }}
              >
                되돌리기
              </button>
              <button
                className="primary"
                type="submit"
                disabled={saving || !edits || (tab === 'models' && needsConsent)}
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
