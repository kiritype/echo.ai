import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  FilePenLine,
  FlaskConical,
  History,
  ImagePlus,
  NotebookText,
  Palette,
  Pin,
  PinOff,
  Plus,
  Settings2,
  Trash2,
  User,
  Users,
  Network,
  X,
} from 'lucide-react'
import { characterNameKey, providers, type Bot, type Prefs, type Room, type Settings } from '../shared.ts'
import { CopySize, nameConflict, VaultImport } from './VaultCopies.tsx'
import { localFetch } from './api.ts'
import './session.css'

type Panel = 'settings' | 'memory' | 'rooms' | 'context' | 'relations'
export type SessionTab = (typeof tabs)[number][0]
export type SessionState = 'clean' | 'dirty' | 'busy'
type Props = {
  room: Room
  locked?: boolean
  bot: Bot
  settings: Settings
  active: SessionTab
  setActive: (tab: SessionTab) => void
  cast: ReactNode
  canPin: boolean
  pinned: boolean
  onPin: (value: boolean) => void
  onState: (state: SessionState) => void
  onSave: (prefs: Prefs, title: string, baseUpdated: number) => Promise<void>
  onSaved: () => void
  onClose: () => void
  open: (panel: Panel) => void
}
const tabs = [
  ['cast', '등장인물', Users],
  ['output', '출력', Cpu],
  ['persona', '페르소나', User],
  ['memory', '기억·관계', BookOpen],
  ['notes', '노트', NotebookText],
  ['general', '일반', Settings2],
] as const
const imageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']
const presets = [
  { historyTurns: 4, factLimit: 8, summaryLength: 200 },
  { historyTurns: 8, factLimit: 20, summaryLength: 500 },
  { historyTurns: 20, factLimit: 40, summaryLength: 1000 },
]

function Slider({
  label,
  value,
  min = 0,
  max,
  step = 1,
  unit = '',
  change,
}: {
  label: string
  value: number
  min?: number
  max: number
  step?: number
  unit?: string
  change: (value: number) => void
}) {
  const percent = (100 * (value - min)) / (max - min)
  return (
    <label className="sp-slider">
      <span>
        {label}
        <output>
          {value.toLocaleString('ko-KR')} {unit}
        </output>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{
          background: `linear-gradient(to right, var(--accent) ${percent}%, var(--line) ${percent}%)`,
        }}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  )
}

function Toggle({
  label,
  hint,
  checked,
  change,
}: {
  label: string
  hint?: string
  checked: boolean
  change: (value: boolean) => void
}) {
  return (
    <label className="sp-toggle">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        onChange={(e) => change(e.target.checked)}
      />
      <span aria-hidden="true" />
    </label>
  )
}

function PromptOverride({
  label,
  shared,
  value,
  change,
}: {
  label: string
  shared: string
  value: string | null
  change: (value: string | null) => void
}) {
  const local = value !== null
  const source = local ? '이 채팅방의 지침으로 대체' : '전체 설정 사용'
  return (
    <div className="sp-prompt">
      <Toggle
        label={label}
        checked={local}
        change={(enabled) => change(enabled ? shared : null)}
        hint={(value ?? shared).trim() ? source : local ? '이 채팅방에서 생략' : '전체 설정이 비어 있어 생략'}
      />
      {local && (
        <TextBox
          label={label}
          value={value}
          max={30000}
          rows={6}
          placeholder="비워 두면 이 지침을 보내지 않습니다."
          change={change}
        />
      )}
    </div>
  )
}

function TextBox({
  label,
  value,
  placeholder,
  rows,
  max = 100000,
  change,
}: {
  label: string
  value: string
  placeholder: string
  rows: number
  max?: number
  change: (value: string) => void
}) {
  return (
    <label className="sp-textbox">
      <textarea
        aria-label={label}
        rows={rows}
        maxLength={max}
        placeholder={placeholder}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      <small>
        {value.length.toLocaleString('ko-KR')} / {max.toLocaleString('ko-KR')}
      </small>
    </label>
  )
}

function Disclosure({
  title,
  children,
  icon,
  expanded = false,
}: {
  title: string
  children: ReactNode
  icon?: ReactNode
  expanded?: boolean
}) {
  return (
    <details open={expanded} className="sp-section">
      <summary>
        {icon}
        <strong>{title}</strong>
        <ChevronDown size={14} />
      </summary>
      <div className="sp-stack">{children}</div>
    </details>
  )
}

function download(room: Room, type: 'json' | 'txt') {
  const {
    title,
    messages,
    prefs: { userName },
  } = room
  const data =
    type === 'json'
      ? JSON.stringify({ title, userName, messages }, null, 2)
      : [
          title,
          ...messages.map(
            (turn) => '[' + (turn.role === 'user' ? userName : '캐릭터') + ']\n' + turn.content,
          ),
        ].join('\n\n')
  const link = document.createElement('a')
  const mime = type === 'json' ? 'application/json' : 'text/plain'
  link.href = URL.createObjectURL(new Blob([data], { type: mime + ';charset=utf-8' }))
  link.download = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '.' + type
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function Notes({ notes, change }: { notes: Prefs['notes']; change: (notes: Prefs['notes']) => void }) {
  const [editing, setEditing] = useState('')
  return (
    <>
      {notes.map((note) => {
        const update = (patch: Partial<typeof note>) =>
          change(notes.map((n) => (n.id === note.id ? { ...n, ...patch } : n)))
        return (
          <div className="sp-note" key={note.id}>
            <div className="sp-row">
              <input
                type="checkbox"
                checked={note.enabled}
                aria-label={note.title + ' 사용'}
                onChange={(e) => update({ enabled: e.target.checked })}
              />
              <button
                type="button"
                className="sp-link"
                aria-expanded={editing === note.id}
                onClick={() => setEditing(editing === note.id ? '' : note.id)}
              >
                <strong>{note.title || '제목 없음'}</strong>
                <small>{note.content}</small>
                <ChevronDown size={14} />
              </button>
            </div>
            {editing === note.id && (
              <div className="sp-stack">
                <div className="sp-row">
                  <input
                    aria-label="노트 제목"
                    placeholder="노트 제목"
                    maxLength={100}
                    value={note.title}
                    onChange={(e) => update({ title: e.target.value })}
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label="노트 삭제"
                    onClick={() => change(notes.filter((n) => n.id !== note.id))}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                <TextBox
                  label="추가 노트"
                  placeholder="이 노트를 켰을 때만 전달할 내용을 입력하세요."
                  rows={6}
                  value={note.content}
                  change={(content) => update({ content })}
                />
              </div>
            )}
          </div>
        )
      })}
      <button
        type="button"
        className="secondary"
        onClick={() => {
          const id = crypto.randomUUID()
          setEditing(id)
          change([...notes, { id, title: '노트 ' + (notes.length + 1), enabled: true, content: '' }])
        }}
      >
        <Plus size={14} />
        노트 추가하기
      </button>
    </>
  )
}

export function SessionPanel({
  room,
  bot,
  settings,
  active,
  setActive,
  cast,
  canPin,
  pinned,
  onPin,
  locked,
  onState,
  onSave,
  onSaved,
  onClose,
  open,
}: Props) {
  const [draft, setDraft] = useState<Pick<Room, 'prefs' | 'title' | 'updated'>>()
  const { prefs, title, updated: baseUpdated } = draft ?? room
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const nav = useRef<HTMLElement>(null)
  const dirty = !!draft
  const stale = baseUpdated !== room.updated
  const nameChanged = prefs.userName.trim() !== room.prefs.userName
  const conflict = nameConflict(bot, prefs.userName)
  const blockedName =
    nameChanged &&
    conflict &&
    bot.characters.some(
      (person) => person.portable && characterNameKey(person.name) === characterNameKey(prefs.userName),
    )
  const model = settings.chat.model.trim()
  const fixedTemperature =
    settings.chat.provider === 'anthropic' ||
    (settings.chat.provider === 'openai' && /^(?:o\d|gpt-(?:[5-9]|sol))/i.test(model))
  useLayoutEffect(() => {
    onState(busy ? 'busy' : dirty ? 'dirty' : 'clean')
  }, [busy, dirty, onState])
  useLayoutEffect(() => {
    if (!pinned) nav.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
  }, [pinned])

  function edit(patch: Partial<Prefs>, nextTitle?: string) {
    setError('')
    setDraft((old) => ({
      updated: old?.updated ?? room.updated,
      title: nextTitle ?? old?.title ?? room.title,
      prefs: { ...(old?.prefs ?? room.prefs), ...patch },
    }))
  }

  async function upload(image: File) {
    if (!imageTypes.includes(image.type) || !image.size || image.size > 10 * 1024 * 1024) {
      setError('10MB 이하의 JPG, PNG, WebP, GIF 또는 AVIF 이미지를 선택하세요.')
      return
    }
    setBusy('이미지 처리 중…')
    setError('')
    try {
      const response = await localFetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': image.type },
        body: image,
      })
      const data = await response.json()
      if (!response.ok || !data.url) throw new Error(data.error || '이미지를 저장할 수 없습니다.')
      edit({ avatar: data.url })
    } catch (err) {
      setError(err instanceof Error ? err.message : '이미지를 불러오지 못했습니다.')
    } finally {
      setBusy('')
    }
  }

  async function save(next?: Panel) {
    if (busy) return
    if (next && !dirty) return open(next)
    if (locked || stale) return
    if (blockedName) {
      setActive('persona')
      setError('보관함에서 추가한 등장인물과 다른 페르소나 이름을 입력하세요.')
      return
    }
    if (!title.trim() || !prefs.userName.trim() || prefs.notes.some((n) => !n.title.trim())) {
      setActive(!title.trim() ? 'general' : !prefs.userName.trim() ? 'persona' : 'notes')
      setError(
        !title.trim()
          ? '채팅방 이름을 입력하세요.'
          : !prefs.userName.trim()
            ? '페르소나 이름을 입력하세요.'
            : '빈 노트 제목을 입력하세요.',
      )
      return
    }
    if (
      nameChanged &&
      (room.count > 0 || room.memory.relations.length > 0 || conflict) &&
      !confirm(
        (conflict ? '등장인물과 이름이 같아 관계가 섞일 수 있습니다. ' : '') +
          '이름을 바꾸면 과거 발화자 표시와 미요약 대화 해석도 바뀝니다. 저장된 본문과 기억, 관계는 그대로입니다. 이 방의 극중 이름을 변경할까요?',
      )
    )
      return
    setBusy('저장 중…')
    try {
      await onSave({ ...prefs, userName: prefs.userName.trim() }, title.trim(), baseUpdated)
      setDraft(undefined)
      onSaved()
      if (next) open(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : '설정을 저장하지 못했습니다.')
    } finally {
      setBusy('')
    }
  }

  function link(panel: Panel, label: string, icon: ReactNode, hint?: string) {
    return (
      <button
        type="button"
        className="sp-link"
        disabled={(dirty && (locked || stale)) || (locked && (panel === 'memory' || panel === 'relations'))}
        onClick={() => save(panel)}
      >
        {icon}
        <span>
          <strong>{label}</strong>
          {hint && <small>{hint}</small>}
        </span>
        {dirty && <small>저장 후 이동</small>}
        <ChevronRight size={15} />
      </button>
    )
  }

  return (
    <section className="session-panel" id="session-settings" aria-label="채팅방 설정">
      <div className="sp-heading">
        <h2>채팅방 설정</h2>
        <small title={bot.title}>{bot.title}</small>
        {canPin && (
          <button
            type="button"
            className="icon"
            title={pinned ? '고정 해제' : '패널 고정'}
            aria-pressed={pinned}
            onClick={() => onPin(!pinned)}
          >
            {pinned ? <PinOff size={16} /> : <Pin size={16} />}
          </button>
        )}
        <button type="button" className="icon" title="채팅방 설정 닫기" disabled={!!busy} onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <nav ref={nav} aria-label="채팅방 설정 항목">
        {tabs.map(([key, label, Icon]) => (
          <button
            type="button"
            key={key}
            disabled={!!busy}
            aria-pressed={active === key}
            onClick={() => setActive(key)}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      <fieldset
        className="sp-body sp-stack"
        key={active}
        disabled={!!busy || (locked && !dirty && active !== 'cast')}
      >
        {locked && !dirty && active !== 'cast' && (
          <small role="status">진행 중인 작업이나 메시지 편집이 끝나면 설정을 바꿀 수 있어요.</small>
        )}
        {active === 'cast' && cast}
        {active === 'output' && (
          <>
            <div className="sp-label">공통 모델 연결</div>
            <div className="sp-card sp-connection">
              {link(
                'settings',
                '전체 설정',
                <Cpu size={19} />,
                providers[settings.chat.provider] + ' · ' + (model || '모델 선택하기'),
              )}
            </div>
            <div className="sp-label">출력 설정</div>
            <div className="sp-card sp-stack">
              <Slider
                label="출력 길이"
                value={prefs.maxTokens}
                min={128}
                max={32768}
                unit="토큰"
                change={(maxTokens) => edit({ maxTokens })}
              />
              {settings.chat.provider === 'openrouter' && (
                <div className="sp-stack">
                  <small>
                    추론에 쓴 토큰도 출력 길이에 포함될 수 있습니다. 유료 모델은 출력이 길어지면 비용이 늘어날
                    수 있습니다.
                  </small>
                  {prefs.maxTokens < 8000 && (
                    <button type="button" className="secondary" onClick={() => edit({ maxTokens: 8000 })}>
                      8,000토큰으로 늘리기
                    </button>
                  )}
                </div>
              )}
              {fixedTemperature ? (
                <small>온도는 모델 기본값을 사용합니다.</small>
              ) : (
                <Slider
                  label="온도"
                  value={prefs.temperature}
                  max={2}
                  step={0.01}
                  change={(temperature) => edit({ temperature })}
                />
              )}
              <Slider
                label="로어북 예산"
                value={prefs.loreBudget}
                max={32000}
                unit="자"
                change={(loreBudget) => edit({ loreBudget })}
              />
              <Disclosure title="답변 작성 지침" icon={<FilePenLine size={15} />}>
                <TextBox
                  label="답변 작성 지침"
                  rows={6}
                  placeholder="문체나 대화의 진행 방식을 지정하세요."
                  value={prefs.guidance}
                  change={(guidance) => edit({ guidance })}
                />
              </Disclosure>
            </div>
            <div className="sp-label">답변 설정</div>
            <div className="sp-card">
              <Toggle
                label="사칭 방지"
                hint="내 대사와 행동을 대신 쓰지 않도록 모델에 요청합니다."
                checked={prefs.noImpersonation}
                change={(noImpersonation) => edit({ noImpersonation })}
              />
            </div>
          </>
        )}
        {active === 'persona' && (
          <>
            <VaultImport prefs={prefs} edit={edit} persona />
            <div className="sp-label">이 방의 페르소나</div>
            <button
              type="button"
              className="sp-avatar"
              aria-label="프로필 이미지 선택"
              onClick={() => file.current?.click()}
            >
              {prefs.avatar ? <img src={prefs.avatar} alt="" /> : <ImagePlus size={22} />}
            </button>
            <input
              ref={file}
              type="file"
              hidden
              accept={imageTypes.join(',')}
              onChange={(e) => {
                const image = e.target.files?.[0]
                if (image) upload(image)
                e.target.value = ''
              }}
            />
            {prefs.avatar && (
              <button type="button" className="sp-plain" onClick={() => edit({ avatar: '' })}>
                <Trash2 size={13} />
                이미지 삭제
              </button>
            )}
            <input
              aria-label="페르소나 이름"
              maxLength={100}
              value={prefs.userName}
              placeholder="캐릭터가 나를 부를 이름"
              onChange={(e) => edit({ userName: e.target.value })}
            />
            <TextBox
              label="페르소나 설명"
              placeholder="나의 성격, 외모, 배경, 말투를 적어 주세요."
              rows={10}
              max={10000}
              value={prefs.persona}
              change={(persona) => edit({ persona })}
            />
            {conflict && (
              <p className="error" role="alert">
                {blockedName
                  ? '보관함에서 추가한 인물과 같은 이름은 사용할 수 없습니다.'
                  : '등장인물과 이름이 같아 관계 기록에서 구분하기 어렵습니다.'}
              </p>
            )}
            <small>
              이름과 사진은 이전 메시지에도 표시됩니다. 새 역할로 대화하려면 새 채팅을 권장합니다.
            </small>
          </>
        )}
        {active === 'memory' && (
          <>
            <div className="sp-card">
              {link(
                'memory',
                '요약과 장기 기억',
                <BookOpen size={16} />,
                '기억 ' + room.memory.facts.length + '개',
              )}
              {link(
                'relations',
                '인물 관계도',
                <Network size={16} />,
                '관계 ' + room.memory.relations.length + '개 · 변화 이력',
              )}
            </div>
            <Disclosure title="최근 요약" icon={<History size={15} />}>
              <div className="sp-summary">{room.memory.summary || '아직 작성된 요약이 없습니다.'}</div>
            </Disclosure>
            <div className="sp-label">기억 범위</div>
            <div className="sp-options">
              {presets.map((preset, i) => (
                <button
                  type="button"
                  key={i}
                  aria-pressed={
                    prefs.historyTurns === preset.historyTurns &&
                    prefs.factLimit === preset.factLimit &&
                    prefs.summaryLength === preset.summaryLength
                  }
                  onClick={() => edit(preset)}
                >
                  {['간결하게', '기본', '넉넉하게'][i]}
                </button>
              ))}
            </div>
            <Disclosure title="대화 턴과 장기 기억 수 조정">
              <Slider
                label="입력 채팅 턴"
                value={prefs.historyTurns}
                max={100}
                unit="턴"
                change={(historyTurns) => edit({ historyTurns })}
              />
              <Slider
                label="장기 기억 개수"
                value={prefs.factLimit}
                max={100}
                unit="개"
                change={(factLimit) => edit({ factLimit })}
              />
            </Disclosure>
            <div className="sp-label">요약 길이</div>
            <div className="sp-options">
              {[200, 500, 1000].map((length) => (
                <button
                  key={length}
                  type="button"
                  aria-pressed={prefs.summaryLength === length}
                  onClick={() => edit({ summaryLength: length })}
                >
                  {length.toLocaleString('ko-KR')}자
                </button>
              ))}
            </div>
            <div className="sp-label">기본 프롬프트 대체</div>
            <small>
              켠 항목은 현재 기본값을 복사해 편집하고, 저장하면 이 방의 지침만 보냅니다. 비우면 해당 지침을
              생략하고, 끄면 최신 전체 설정을 따릅니다.
            </small>
            <div className="sp-card sp-prompts">
              <PromptOverride
                label="기억 작성·요약 프롬프트"
                shared={settings.memoryPrompt}
                value={prefs.memoryPromptOverride}
                change={(memoryPromptOverride) => edit({ memoryPromptOverride })}
              />
              <PromptOverride
                label="관계 프롬프트"
                shared={settings.relationPrompt}
                value={prefs.relationPromptOverride}
                change={(relationPromptOverride) => edit({ relationPromptOverride })}
              />
            </div>
            <Disclosure
              title="추가 요약 지침"
              icon={<FilePenLine size={15} />}
              expanded={!!room.prefs.summaryGuide}
            >
              <small>이 칸에 쓴 내용만 선택한 기억·관계 지침 뒤에 덧붙입니다.</small>
              <TextBox
                label="추가 요약 지침"
                placeholder="예) 감정 변화와 중요한 약속을 중심으로 요약해 주세요."
                max={2000}
                rows={4}
                value={prefs.summaryGuide}
                change={(summaryGuide) => edit({ summaryGuide })}
              />
            </Disclosure>
          </>
        )}
        {active === 'notes' && (
          <>
            <div className="sp-label">채팅방 노트 · {prefs.notes.length + Number(!!prefs.note)}개</div>
            <TextBox
              label="채팅방 노트"
              rows={13}
              placeholder="이 채팅방에서 계속 참고할 설정이나 이야기를 적어 주세요."
              value={prefs.note}
              change={(note) => edit({ note })}
            />
            <VaultImport prefs={prefs} edit={edit} />
            <div className="sp-label">추가 노트</div>
            <Notes notes={prefs.notes} change={(notes) => edit({ notes })} />
          </>
        )}
        {(active === 'persona' || active === 'notes') && (
          <CopySize
            profile={prefs}
            notes={prefs.notes.filter((n) => n.enabled)}
            note={prefs.note}
            limit={settings.contextSize}
          />
        )}
        {active === 'general' && (
          <>
            <div className="sp-label">채팅방 이름</div>
            <input
              aria-label="채팅방 이름"
              maxLength={100}
              value={title}
              onChange={(e) => edit({}, e.target.value)}
            />
            {link('rooms', '채팅방 목록', <History size={16} />)}
            <Disclosure title="채팅방 설정" icon={<Palette size={16} />}>
              <Slider
                label="글자 크기"
                min={12}
                max={24}
                unit="px"
                value={prefs.fontSize}
                change={(fontSize) => edit({ fontSize })}
              />
              <Slider
                label="줄 간격"
                min={1.4}
                max={2.6}
                step={0.05}
                value={prefs.lineHeight}
                change={(lineHeight) => edit({ lineHeight })}
              />
              <Toggle label="대사 강조" checked={prefs.dialogue} change={(dialogue) => edit({ dialogue })} />
              <div className="sp-card" style={{ fontSize: prefs.fontSize, lineHeight: prefs.lineHeight }}>
                창밖의 빗소리가 잠시 멎었다.
                <br />
                <span style={{ color: prefs.dialogue ? 'var(--accent)' : 'inherit' }}>
                  “지금 내 목소리가 들려?”
                </span>
              </div>
            </Disclosure>
            {link('context', '입력 컨텍스트 미리보기', <FlaskConical size={16} />)}
            <Disclosure title="대화 내보내기" icon={<Download size={16} />}>
              <div className="sp-options">
                {(['json', 'txt'] as const).map((type) => (
                  <button key={type} type="button" onClick={() => download({ ...room, title, prefs }, type)}>
                    {type.toUpperCase()}
                  </button>
                ))}
              </div>
            </Disclosure>
          </>
        )}
      </fieldset>
      {(dirty || busy || error) && (
        <div className="sp-footer">
          {stale ? (
            <div className="error" role="alert">
              편집 중 대화가 변경되었습니다. 필요한 내용을 복사한 뒤 변경을 취소하고 다시 수정하세요.
            </div>
          ) : locked && !busy ? (
            <small role="status">최신 대화를 확인한 뒤 저장할 수 있습니다.</small>
          ) : error ? (
            <div className="error" role="alert">
              {error}
            </div>
          ) : (
            !busy && (
              <small role="status">설정을 저장하거나 취소하면 대화와 인물 변경을 계속할 수 있어요.</small>
            )
          )}
          <button
            type="button"
            className="secondary"
            disabled={!!busy}
            onClick={() => {
              setDraft(undefined)
              setError('')
            }}
          >
            변경 취소
          </button>
          <button
            type="button"
            className="primary"
            disabled={!!busy || locked || stale || !dirty}
            onClick={() => save()}
          >
            {!busy && <Check size={15} />}
            {busy || '저장'}
          </button>
        </div>
      )}
    </section>
  )
}
