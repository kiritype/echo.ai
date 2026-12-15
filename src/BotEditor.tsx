import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import {
  Eye,
  Pencil,
  Download,
  History,
  ImagePlus,
  Plus,
  Trash2,
  BookOpen,
  Users,
  ListStart,
  IdCard,
  ScrollText,
  CodeXml,
  Images,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import { Picker, upload, downloadJSON } from './EditorFiles.tsx'
import { localFetch } from './api.ts'
import { retireExpression } from '../actors.ts'
import { scopedWorkAssets } from '../workAssets.ts'
import { WorkAssets } from './WorkAssets.tsx'
import { CharacterEditor } from './CharacterEditor.tsx'
import { EditorPreview } from './EditorPreview.tsx'
import { changes, jsxName, sections, type Section } from './editorState.ts'
import { characterNameKey, defaultCode, type Bot, type Revision, type Settings } from '../shared.ts'
import './editor.css'

export type EditorState = { dirty: boolean; busy: boolean; title: string }
export type EditorHandle = { save: () => Promise<boolean> }
type Props = {
  ref: Ref<EditorHandle>
  onState: (state: EditorState) => void
  previewOpen?: boolean
  initialCast?: boolean
  bot: Bot
  settings: Settings
  onSave: (bot: Bot) => Promise<void>
}
const icons = [IdCard, Users, ScrollText, ListStart, Images, BookOpen, CodeXml, History]
type Selection = { id: string; query: string; page: number; gallery: boolean }
const emptySelection: Selection = {
  id: '',
  query: '',
  page: 0,
  gallery: false,
}
const assetName = /^[가-힣a-zA-Z0-9_-]+$/
const clean = (values: string[]) => [...new Set(values.map((v) => v.trim()).filter(Boolean))]

function loreIssue(title: string, keywords: string[]) {
  if (!title.trim() || title.trim().length > 100) return '항목 제목을 1~100자로 입력하세요.'
  if (keywords.some((k) => k.trim().length > 100)) return '키워드는 각각 100자 이내로 입력하세요.'
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseLore(text: string): Bot['lore'] {
  let data: unknown
  try {
    data = JSON.parse(text.trim())
  } catch {
    throw new Error('로어북 JSON 파일의 문법을 확인하세요.')
  }
  const external = isObject(data) && !('lore' in data) && 'entries' in data
  if (isObject(data)) {
    data = external ? (isObject(data.entries) ? Object.values(data.entries) : data.entries) : data.lore
  }
  if (!Array.isArray(data) || !data.length)
    throw new Error('항목 배열 또는 lore, entries 목록이 있는 JSON 파일을 선택하세요.')
  return data.map((entry: unknown, index) => {
    const prefix = `로어북 ${index + 1}번째 항목 · `
    if (!isObject(entry)) throw new Error(prefix + '항목 형식을 확인하세요.')
    const keys = 'keywords' in entry ? entry.keywords : external ? (entry.keys ?? entry.key ?? []) : []
    if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) {
      throw new Error(prefix + 'keywords는 문자열 배열이어야 합니다.')
    }
    const keywords = clean(keys)
    const title = external ? entry.title || entry.name || entry.comment || keywords[0] : entry.title
    if (typeof title !== 'string') throw new Error(prefix + '제목이 필요합니다.')
    const issue = loreIssue(title, keywords)
    if (issue) throw new Error(prefix + issue)
    if (typeof entry.content !== 'string' || entry.content.length > 100000) {
      throw new Error(prefix + 'content에 100,000자 이내의 텍스트를 넣어 주세요.')
    }
    const always = 'always' in entry ? entry.always : external && 'constant' in entry ? entry.constant : false
    const enabled =
      'enabled' in entry
        ? entry.enabled
        : external && typeof entry.disable === 'boolean'
          ? !entry.disable
          : true
    if (typeof always !== 'boolean' || typeof enabled !== 'boolean') {
      throw new Error(prefix + 'enabled와 always에는 true 또는 false를 사용하세요.')
    }
    return {
      id: crypto.randomUUID(),
      title: title.trim(),
      keywords,
      content: entry.content,
      always,
      enabled,
    }
  })
}

function uniqueName(base: string, items: { name: string }[]) {
  let name = base
  for (let n = 2; items.some((item) => item.name.trim() === name); n++) name = base + n
  return name
}

type Item = {
  id: string
  title?: string
  name?: string
  url?: string
  avatar?: string
}

function Collection<T extends Item>({
  items,
  selected,
  select,
  query,
  search,
  page,
  setPage,
  hint,
  add,
  change,
  children,
}: {
  items: T[]
  selected: string
  select: (id: string) => void
  query: string
  search: (query: string) => void
  page: number
  setPage: (page: number) => void
  hint: string
  add: ReactNode
  change: (items: T[]) => void
  children: (item: T, update: (patch: Partial<T>) => void) => ReactNode
}) {
  const current = items.find((i) => i.id === selected) ?? items[0]
  function move(step: number) {
    const order = items.slice()
    const i = items.indexOf(current)
    order.splice(i, 1)
    order.splice(i + step, 0, current)
    select(current.id)
    change(order)
  }
  const title = (item: Item) => item.title || item.name || '이름 없음'
  const pageSize = 60
  const filtered = query
    ? items.filter((item) => title(item).toLowerCase().includes(query.trim().toLowerCase()))
    : items
  const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1)
  const position = Math.min(page, last)
  const visible = filtered.slice(position * pageSize, (position + 1) * pageSize)
  const active = useRef<HTMLButtonElement>(null)
  const index = items.indexOf(current)
  const previous = useRef({ id: current?.id, index })
  function reveal() {
    search('')
    setPage(Math.floor(index / pageSize))
  }
  useEffect(() => {
    const button = active.current
    if (button) button.parentElement!.scrollLeft = button.offsetLeft - 8
  }, [current?.id, index, position, query])
  useEffect(() => {
    if (!current || (previous.current.id === current.id && previous.current.index === index)) return
    previous.current = { id: current.id, index }
    const found = filtered.indexOf(current)
    if (found === -1) reveal()
    else setPage(Math.floor(found / pageSize))
  }, [current?.id, index])
  return (
    <>
      <div className="row editor-between">
        <div className="hint">{hint}</div>
        {add}
      </div>
      {(items.length > 1 || query) && (
        <div className="row editor-filter">
          <input
            type="search"
            placeholder="항목 이름 검색"
            aria-label="항목 이름 검색"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              setPage(0)
            }}
          />
          <small style={{ whiteSpace: 'nowrap' }}>{filtered.length.toLocaleString()}개</small>
          {last > 0 && (
            <>
              <button
                type="button"
                className="secondary"
                disabled={!position}
                onClick={() => setPage(position - 1)}
              >
                이전
              </button>
              <span>
                {position + 1}/{last + 1}
              </span>
              <button
                type="button"
                className="secondary"
                disabled={position === last}
                onClick={() => setPage(position + 1)}
              >
                다음
              </button>
            </>
          )}
        </div>
      )}
      {current && (
        <div className="editor-split">
          <div className="editor-items">
            {!visible.length && <small>검색 결과가 없습니다.</small>}
            {visible.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={current === item}
                onClick={() => select(item.id)}
                title={title(item)}
                ref={current === item ? active : undefined}
              >
                {(item.url || item.avatar) && <img src={item.url || item.avatar} alt="" loading="lazy" />}
                <span>{title(item)}</span>
              </button>
            ))}
          </div>
          {!visible.includes(current) && (
            <div className="row editor-between">
              <small>현재 편집 중인 항목이 이 목록에 없습니다.</small>
              <button type="button" className="secondary" onClick={reveal}>
                선택 항목 보기
              </button>
            </div>
          )}
          <div className="panel stack">
            {children(current, (patch) => change(items.map((i) => (i === current ? { ...i, ...patch } : i))))}
            <div className="row">
              {items.length > 1 && (
                <>
                  <button
                    type="button"
                    className="icon"
                    title="위로 이동"
                    disabled={!filtered.includes(current) || current === items[0]}
                    onClick={() => move(-1)}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon"
                    title="아래로 이동"
                    disabled={!filtered.includes(current) || current === items.at(-1)}
                    onClick={() => move(1)}
                  >
                    <ArrowDown size={16} />
                  </button>
                </>
              )}
              <div className="spacer" />
              <button
                type="button"
                className="editor-delete"
                aria-label={title(current) + ' 삭제'}
                onClick={() => {
                  const remaining = items.filter((i) => i !== current)
                  change(remaining)
                  select(remaining[Math.min(index, remaining.length - 1)]?.id ?? '')
                  if (!remaining.length) search('')
                }}
              >
                <Trash2 size={15} />
                항목 삭제
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

function Versions({
  id,
  restore,
  compared,
  compare,
}: {
  id: string
  restore: (value: Bot) => void
  compared?: Revision<Bot>
  compare: (revision?: Revision<Bot>) => void
}) {
  const [history, setHistory] = useState<Revision<Bot>[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await localFetch('/api/bots/' + encodeURIComponent(id) + '/history', {
          signal: controller.signal,
        })
        if (response.status === 404) return setHistory([])
        const data = await response.json()
        if (!response.ok || !Array.isArray(data))
          throw new Error(data.error || '저장 이력을 불러오지 못했습니다.')
        if (controller.signal.aborted) return
        setHistory(data)
        compare(data.find((item) => item.id === compared?.id) ?? data[0])
      } catch (err) {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : '저장 이력을 불러오지 못했습니다.')
      }
    }
    void load()
    return () => controller.abort()
  }, [id])

  if (error)
    return (
      <div role="alert" className="error">
        {error}
      </div>
    )
  if (!history)
    return (
      <div role="status" className="hint">
        이력을 불러오는 중…
      </div>
    )
  if (!history.length)
    return <div className="hint">변경 사항을 저장하면 이곳에서 이전 버전을 불러올 수 있습니다.</div>
  return (
    <>
      <div className="hint">
        이전 버전을 불러오면 편집 중인 내용을 덮어씁니다. 저장을 눌러야 변경 사항이 적용됩니다.
      </div>
      {history.map((revision) => {
        const { id, date, note, value } = revision
        return (
          <div className="panel editor-version" key={id}>
            <button type="button" aria-pressed={id === compared?.id} onClick={() => compare(revision)}>
              <History size={16} />
              {new Date(date).toLocaleString('ko-KR')} · {note || value.title}
            </button>
            {id === compared?.id && (
              <div className="stack">
                <div className="row">
                  {value.cover && <img src={value.cover} alt="" loading="lazy" />}
                  <div>
                    <strong>{value.title}</strong>
                    <div className="hint">
                      등장인물 {value.characters.length} · 로어북 {value.lore.length} · 이미지{' '}
                      {value.images.filter((image) => !image.retired).length} · JSX {value.components.length}
                    </div>
                  </div>
                </div>
                {value.description && <div>{value.description}</div>}
                {value.prompt && <div className="editor-history-text">{value.prompt}</div>}
                <button type="button" className="secondary" onClick={() => restore(value)}>
                  <History size={16} />이 버전 불러오기
                </button>
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}

export function BotEditor({ ref, bot, initialCast, settings, onSave, onState, previewOpen = true }: Props) {
  const [saved, setSaved] = useState(bot)
  const [draft, setDraft] = useState(bot)
  const dirty = useMemo(() => changes(draft, saved).length > 0, [draft, saved])
  const [tab, setTab] = useState<Section>(initialCast ? '등장인물' : '기본 정보')
  const [selections, setSelections] = useState<Partial<Record<Section, Selection>>>({})
  const [compared, compare] = useState<Revision<Bot>>()
  const [saveCount, advance] = useState(0)
  const [mobilePreview, showPreview] = useState(false)
  const content = useRef<HTMLDivElement>(null)
  const scroll = useRef<Partial<Record<Section, number>>>({})
  const selection = selections[tab] ?? emptySelection
  const selected = selection.id
  function updateSelection(patch: Partial<Selection>) {
    setSelections((previous) => ({
      ...previous,
      [tab]: { ...emptySelection, ...previous[tab], ...patch },
    }))
  }
  const setSelected = (id: string) => updateSelection({ id })
  const [castValidation, resetCast] = useState(0)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sceneId, setSceneId] = useState('')
  const openings = draft.openings ?? []
  const scene = openings.find((o) => o.id === sceneId)
  const greeting = scene?.content ?? draft.greeting
  function updateScene(patch: { title?: string; content?: string }) {
    if (scene)
      edit({
        openings: openings.map((s) => (s === scene ? { ...s, ...patch } : s)),
      })
    else if (patch.content !== undefined) edit({ greeting: patch.content })
  }
  const feedback = useRef<HTMLDivElement>(null)
  const { characters, lore, images, components } = draft
  const activeImages = useMemo(() => images.filter((image) => !image.retired), [images])
  const defaults = draft.roomDefaults ?? { loreBudget: 4000, summaryGuide: '' }
  const stateWidget = draft.stateWidget
  useImperativeHandle(ref, () => ({ save }))
  useLayoutEffect(() => {
    onState({ dirty, busy: !!busy, title: draft.title })
  }, [dirty, busy, draft.title, onState])
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = scroll.current[tab] ?? 0
  }, [tab, mobilePreview])
  function switchTab(next: Section) {
    setError('')
    setNotice('')
    showPreview(false)
    setTab(next)
  }
  useEffect(() => {
    if (error || notice) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [error, notice])

  function edit(patch: Partial<Bot>) {
    setDraft((previous) => ({ ...previous, ...patch }))
    setNotice('')
    setError('')
  }

  function changeImageList(next: Bot['images']) {
    // The visible collection excludes old expression keys that existing messages can still reference.
    const keep = new Set(next.map((image) => image.id))
    const archived = images.filter((image) => image.retired)
    for (const image of activeImages) {
      if (image.expressionId && !keep.has(image.id)) {
        archived.push(retireExpression(image))
      }
    }
    edit({ images: [...next, ...archived] })
  }

  async function run(label: string, work: () => Promise<void>) {
    setError('')
    setNotice('')
    setBusy(label)
    try {
      await work()
    } catch (err) {
      setError(err instanceof Error ? err.message : '변경 사항을 처리하지 못했습니다.')
    } finally {
      setBusy('')
    }
  }

  async function save(): Promise<boolean> {
    if (busy) return false
    function invalid(section: Section, message: string, id = '') {
      switchTab(section)
      scroll.current[section] = 0
      if (content.current) content.current.scrollTop = 0
      if (section === '등장인물') resetCast((n) => n + 1)
      const items = section === '내부 이미지' ? activeImages : section === '로어북' ? lore : components
      const page = Math.max(0, Math.floor(items.findIndex((item) => item.id === id) / 60))
      setSelections((previous) => ({
        ...previous,
        [section]: { ...emptySelection, id, page },
      }))
      setError(message)
      return false
    }
    if (!draft.title.trim()) return invalid('기본 정보', '제목을 입력하세요.')
    if (clean(draft.tags).some((t) => t.length > 100))
      return invalid('기본 정보', '태그는 각각 100자 이내로 입력하세요.')
    for (const opening of openings) {
      if (!opening.title.trim() || !opening.content.trim()) {
        setSceneId(opening.id)
        return invalid('첫 장면', '추가 장면의 제목과 첫 메시지를 입력하세요.')
      }
    }
    const castNames = new Set<string>()
    for (const c of characters) {
      if (!c.name.trim()) return invalid('등장인물', '등장인물의 이름을 입력하세요.', c.id)
      const key = characterNameKey(c.name)
      if (castNames.has(key))
        return invalid(
          '등장인물',
          '‘' + c.name.trim() + '’ 이름이 중복됩니다. 인물마다 다른 이름을 입력하세요.',
          c.id,
        )
      castNames.add(key)
      if (c.keywords?.some((k) => k.trim().length > 100))
        return invalid('등장인물', '키워드는 각각 100자 이내로 입력하세요.', c.id)
    }
    for (const l of lore) {
      const issue = loreIssue(l.title, l.keywords)
      if (issue) return invalid('로어북', issue, l.id)
    }
    const assets = new Set(images.filter((i) => i.retired).map((i) => i.name.trim()))
    for (const i of activeImages) {
      const key = i.name.trim()
      if (!assetName.test(key))
        return invalid(
          '내부 이미지',
          '이미지 이름에는 한글, 영문, 숫자, 밑줄과 하이픈을 사용할 수 있습니다.',
          i.id,
        )
      if (assets.has(key))
        return invalid('내부 이미지', '이미 사용한 참조키입니다. 새 이름을 입력하세요.', i.id)
      assets.add(key)
    }
    const names = new Set<string>()
    for (const c of components) {
      const key = c.name.trim()
      if (!jsxName.test(key))
        return invalid('JSX', '영문 대문자로 시작하고 영문, 숫자, 밑줄로 구성된 이름을 입력하세요.', c.id)
      if (names.has(key)) return invalid('JSX', '컴포넌트 이름이 중복됩니다.', c.id)
      if (!c.code.trim() || c.code.length > 100000)
        return invalid('JSX', '컴포넌트 코드를 1~100,000자로 입력하세요.', c.id)
      names.add(key)
    }
    if (
      draft.roomDefaults &&
      (!Number.isInteger(defaults.loreBudget) || defaults.loreBudget < 0 || defaults.loreBudget > 32000)
    )
      return invalid('프롬프트', '새 채팅의 로어북 한도는 0~32,000자로 정해 주세요.')
    const props = clean(stateWidget?.keywordProps ?? [])
    if (props.length > 32 || props.some((prop) => !/^[A-Za-z_]\w{0,99}$/.test(prop)))
      return invalid(
        '프롬프트',
        '키워드를 읽을 속성 이름을 확인하세요. 영문, 숫자, 밑줄로 된 이름을 32개까지 지정할 수 있습니다.',
      )
    let success = false
    await run('저장 중…', async () => {
      const next = scopedWorkAssets({
        id: bot.id,
        sourceId: bot.sourceId,
        title: draft.title.trim(),
        tags: clean(draft.tags),
        description: draft.description,
        cover: draft.cover,
        prompt: draft.prompt,
        assets: draft.assets,
        roomDefaults: draft.roomDefaults,
        loreIncludeOpening: draft.loreIncludeOpening,
        preferLongerNames: draft.preferLongerNames,
        stateWidget: stateWidget && {
          name: stateWidget.name.trim(),
          keywordProps: props,
        },
        greeting: draft.greeting,
        openings: openings.map((opening) => ({
          ...opening,
          title: opening.title.trim(),
        })),
        initialRelations: draft.initialRelations?.filter(
          (r) => characters.some((c) => c.id === r.fromId) && characters.some((c) => c.id === r.toId),
        ),
        characters: characters.map((c) => ({
          ...c,
          name: c.name.trim(),
          keywords: c.keywords && clean(c.keywords),
        })),
        lore: lore.map((l) => ({
          ...l,
          title: l.title.trim(),
          keywords: clean(l.keywords),
        })),
        images: images.map((i) => ({ ...i, name: i.name.trim() })),
        components: components.map((c) => ({ ...c, name: c.name.trim() })),
      })
      await onSave(next)
      setSaved(next)
      setDraft(next)
      compare(undefined)
      advance((value) => value + 1)
      success = true
    })
    if (!success) showPreview(false)
    return success
  }

  function importLore(file: File) {
    return run('로어북 읽는 중…', async () => {
      if (file.size > 12 * 1024 * 1024) throw new Error('12MB 이하의 로어북 파일을 선택하세요.')
      const imported = parseLore(await file.text())
      const combined = [...lore, ...imported]
      if (new Blob([JSON.stringify({ ...draft, lore: combined })]).size > 6 * 1024 * 1024) {
        throw new Error('저장할 캐릭터 정보가 6MB를 넘습니다. 로어북 항목을 줄여 주세요.')
      }
      edit({ lore: combined })
      setSelected(imported[0].id)
      setNotice(`로어북 ${imported.length}개 항목을 추가했습니다. 저장하면 적용됩니다.`)
    })
  }

  function exportLore() {
    for (const entry of lore) {
      const issue = loreIssue(entry.title, entry.keywords)
      if (issue) {
        setSelected(entry.id)
        setError(issue)
        return
      }
    }
    const items = lore.map(({ title, keywords, content, enabled, always }) => ({
      title: title.trim(),
      keywords: clean(keywords),
      content,
      enabled,
      always,
    }))
    downloadJSON(draft.title, 'lore', JSON.stringify(items, null, 2))
  }

  async function uploadForCharacter(file: File) {
    setBusy('이미지 업로드 중…')
    setError('')
    setNotice('')
    try {
      return await upload(file)
    } catch (err) {
      setError(err instanceof Error ? err.message : '이미지를 업로드하지 못했습니다.')
      throw err
    } finally {
      setBusy('')
    }
  }

  function imagePicker(label: string, assign: (url: string, file: File) => void) {
    return (
      <Picker
        label={label}
        pick={(file) => run('이미지 업로드 중…', async () => assign(await upload(file), file))}
      />
    )
  }
  function portrait(url: string, label: string, assign: (url: string) => void) {
    return (
      <div className="editor-portrait">
        <div>{url ? <img src={url} alt={label} /> : <ImagePlus size={30} strokeWidth={1.5} />}</div>
        <div className="row">
          {imagePicker(url ? '교체' : label + ' 추가', assign)}
          {url && (
            <button className="icon" type="button" aria-label={label + ' 삭제'} onClick={() => assign('')}>
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>
    )
  }

  function textEditor(
    label: string,
    value: string,
    assign: (text: string) => void,
    rows: number,
    code = false,
  ) {
    const limit = 100000
    const accept = code ? '.jsx,.js,.txt' : '.txt,.md'
    const fieldId = 'editor-' + label.replaceAll(' ', '-')
    return (
      <div className="field">
        <div className="row editor-between">
          <label htmlFor={fieldId}>
            {label} <span className="hint">{value.length.toLocaleString('ko-KR')}자</span>
          </label>
          <Picker
            label="파일 불러오기"
            accept={accept}
            pick={(file) =>
              run('파일 읽는 중…', async () => {
                if (!accept.split(',').some((ext) => file.name.toLowerCase().endsWith(ext)))
                  throw new Error(accept + ' 파일을 선택하세요.')
                const text = file.size <= 4 * limit ? await file.text() : ''
                if (!text.trim() || text.length > limit)
                  throw new Error(`1~${limit.toLocaleString('ko-KR')}자의 파일을 선택하세요.`)
                assign(text)
              })
            }
          />
        </div>
        <textarea
          id={fieldId}
          rows={rows}
          spellCheck={false}
          maxLength={limit}
          className={code ? 'editor-code' : ''}
          value={value}
          onChange={(e) => assign(e.target.value)}
        />
        {!code && (
          <WorkAssets
            fieldId={fieldId}
            text={value}
            assets={draft.assets}
            change={(assets, next) => {
              if (next !== undefined) assign(next)
              edit({ assets })
            }}
          />
        )}
      </div>
    )
  }

  function insert(markup: string) {
    const next = [greeting, markup].filter(Boolean).join('\n\n')
    if (next.length > 100000) return setError('첫 메시지는 100,000자까지 입력할 수 있습니다.')
    updateScene({ content: next })
    switchTab('첫 장면')
    setNotice('첫 메시지 끝에 추가했습니다.')
  }

  const list = {
    selected,
    select: setSelected,
    query: selection.query,
    search: (query: string) => updateSelection({ query, page: 0 }),
    page: selection.page,
    setPage: (page: number) => updateSelection({ page }),
  }
  const counts: Partial<Record<Section, number>> = {
    '첫 장면': 1 + openings.length,
    등장인물: characters.length,
    로어북: lore.length,
    '내부 이미지': activeImages.length,
    JSX: components.length,
  }
  return (
    <fieldset
      className={
        'bot-editor' + (!previewOpen ? ' preview-folded' : '') + (mobilePreview ? ' mobile-preview' : '')
      }
      disabled={!!busy}
      aria-busy={!!busy}
    >
      <nav className="editor-nav" aria-label="편집 항목">
        <b>작품 설정</b>
        {sections.map((section, i) => {
          const Icon = icons[i]
          return (
            <button
              type="button"
              key={section}
              aria-pressed={tab === section}
              onClick={() => switchTab(section)}
            >
              <Icon size={16} />
              {section}
              {counts[section] !== undefined && <span>{counts[section]}</span>}
            </button>
          )
        })}
      </nav>
      <div className="editor-selector">
        <select aria-label="편집 항목" value={tab} onChange={(e) => switchTab(e.target.value as Section)}>
          {sections.map((section) => (
            <option key={section} value={section}>
              {section}
              {counts[section] === undefined ? '' : ' · ' + counts[section]}
            </option>
          ))}
        </select>
        <button type="button" className="secondary" onClick={() => showPreview(!mobilePreview)}>
          {mobilePreview ? <Pencil size={16} /> : <Eye size={16} />}
          {mobilePreview ? '편집하기' : '미리보기'}
        </button>
      </div>
      <div className="editor-workspace">
        <div
          className="editor-content"
          key={tab}
          ref={content}
          onScroll={(e) => {
            if (e.currentTarget.offsetParent) scroll.current[tab] = e.currentTarget.scrollTop
          }}
        >
          <div className="stack editor-form">
            <h2>{tab}</h2>
            {(error || notice) && (
              <div ref={feedback} className={error ? 'error' : 'hint'} role={error ? 'alert' : 'status'}>
                {error || notice}
              </div>
            )}
            {tab === '기본 정보' && (
              <div className="editor-basic">
                {portrait(draft.cover, '커버', (cover) => edit({ cover }))}
                <div className="stack">
                  <label className="field">
                    제목
                    <input
                      value={draft.title}
                      maxLength={100}
                      placeholder="이야기 또는 캐릭터 이름"
                      required
                      onChange={(e) => edit({ title: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    소개
                    <textarea
                      rows={4}
                      value={draft.description}
                      maxLength={100000}
                      placeholder="어떤 만남이 기다리고 있나요?"
                      onChange={(e) => edit({ description: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    태그
                    <input
                      value={draft.tags.join(',')}
                      placeholder="미스터리, SF, 도시"
                      onChange={(e) => edit({ tags: e.target.value.split(',') })}
                    />
                    <span className="hint">쉼표로 구분해 주세요.</span>
                  </label>
                </div>
              </div>
            )}
            {tab === '프롬프트' && (
              <>
                <div className="hint">
                  {'{{user}}는 내 프로필 이름, {{char}}는 사용 중인 첫 번째 인물의 이름으로 바뀝니다.'}
                </div>
                <details className="panel">
                  <summary>먼저 적용되는 플랫폼 프롬프트 · 전체 설정</summary>
                  <pre className="editor-history-text">{settings.platformPrompt || '지침 없음'}</pre>
                </details>
                {textEditor('메인 프롬프트', draft.prompt, (prompt) => edit({ prompt }), 15)}
                <details className="panel">
                  <summary>새 채팅 기본값과 로어북 연동</summary>
                  <div className="stack">
                    <p className="hint">
                      한도와 추가 지침은 새 방에만 복사합니다. 분기는 원래 방의 값을 유지합니다.
                    </p>
                    <label className="field">
                      로어북 한도 (자)
                      <input
                        type="number"
                        min={0}
                        max={32000}
                        value={defaults.loreBudget}
                        onChange={(e) =>
                          edit({
                            roomDefaults: {
                              ...defaults,
                              loreBudget: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </label>
                    <label className="field">
                      추가 요약 지침
                      <textarea
                        rows={4}
                        maxLength={2000}
                        value={defaults.summaryGuide}
                        onChange={(e) =>
                          edit({
                            roomDefaults: {
                              ...defaults,
                              summaryGuide: e.target.value,
                            },
                          })
                        }
                      />
                    </label>
                    {draft.roomDefaults && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => edit({ roomDefaults: undefined })}
                      >
                        한도와 추가 지침 초기화
                      </button>
                    )}
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={draft.loreIncludeOpening !== false}
                        onChange={(e) =>
                          edit({
                            loreIncludeOpening: e.target.checked ? undefined : false,
                          })
                        }
                      />
                      첫 장면에서도 로어북 키워드 검색
                    </label>
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={draft.preferLongerNames ?? false}
                        onChange={(e) => edit({ preferLongerNames: e.target.checked || undefined })}
                      />
                      인물 이름이나 키워드가 겹치면 더 긴 표현 우선
                    </label>
                    {components.length > 0 && (
                      <label className="field">
                        상태창으로 사용할 JSX
                        <select
                          value={stateWidget?.name ?? ''}
                          onChange={(e) =>
                            edit({
                              stateWidget: e.target.value
                                ? { name: e.target.value, keywordProps: [] }
                                : undefined,
                            })
                          }
                        >
                          <option value="">연동하지 않음</option>
                          {components.map((c) => (
                            <option key={c.id} value={c.name}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {stateWidget && (
                      <label className="field">
                        로어북 키워드를 읽을 속성
                        <input
                          value={stateWidget.keywordProps.join(',')}
                          placeholder="예) chapter, notice"
                          onChange={(e) =>
                            edit({
                              stateWidget: {
                                ...stateWidget,
                                keywordProps: e.target.value.split(','),
                              },
                            })
                          }
                        />
                        <span className="hint">
                          쉼표로 구분하세요. 모든 방에서 최근 답변의 상태창을 참고하고, 지정한 속성의
                          @키워드로 로어북을 찾습니다.
                        </span>
                      </label>
                    )}
                  </div>
                </details>
              </>
            )}
            {tab === '첫 장면' && (
              <>
                <div className="row editor-between">
                  <div className="hint">
                    여러 장면을 만들면 새 채팅을 시작할 때 첫 메시지를 고를 수 있습니다.
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      const id = crypto.randomUUID()
                      edit({
                        openings: [
                          ...openings,
                          {
                            id,
                            title: '장면 ' + (openings.length + 2),
                            content: '',
                          },
                        ],
                      })
                      setSceneId(id)
                    }}
                  >
                    <Plus size={16} />
                    장면 추가
                  </button>
                </div>
                <div className="row">
                  <select
                    aria-label="편집할 장면"
                    value={scene?.id ?? ''}
                    onChange={(e) => setSceneId(e.target.value)}
                  >
                    <option value="">기본 장면</option>
                    {openings.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title || '제목 없음'}
                      </option>
                    ))}
                  </select>
                  {scene && (
                    <button
                      type="button"
                      className="icon"
                      title="장면 삭제"
                      onClick={() => {
                        edit({ openings: openings.filter((s) => s !== scene) })
                        setSceneId('')
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
                {scene && (
                  <label className="field">
                    장면 이름
                    <input
                      maxLength={100}
                      value={scene.title}
                      onChange={(e) => updateScene({ title: e.target.value })}
                    />
                  </label>
                )}
                {textEditor('첫 메시지', greeting, (content) => updateScene({ content }), 7)}
                <div className="hint">Markdown, HTML과 등록한 JSX를 사용할 수 있어요.</div>
              </>
            )}
            {tab === '등장인물' && (
              <CharacterEditor
                key={castValidation}
                {...list}
                gallery={selection.gallery}
                showGallery={(gallery) => updateSelection({ gallery })}
                bot={draft}
                userName={settings.userName}
                change={edit}
                insert={insert}
                upload={uploadForCharacter}
                run={run}
                notify={setNotice}
              />
            )}
            {tab === '로어북' && (
              <Collection
                {...list}
                items={lore}
                change={(lore) => edit({ lore })}
                hint="최근 메시지 4개에 키워드가 나오면 해당 설정을 불러옵니다."
                add={
                  <div className="row editor-lore-actions">
                    <Picker label="JSON 가져오기" accept=".json" pick={importLore} />
                    <button type="button" className="secondary" disabled={!lore.length} onClick={exportLore}>
                      <Download size={16} />
                      JSON 내보내기
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        const id = crypto.randomUUID()
                        edit({
                          lore: [
                            ...lore,
                            {
                              id,
                              title: '',
                              keywords: [],
                              content: '',
                              enabled: true,
                              always: false,
                            },
                          ],
                        })
                        setSelected(id)
                      }}
                    >
                      <Plus size={16} />
                      항목 추가
                    </button>
                  </div>
                }
              >
                {(entry, update) => (
                  <>
                    <label className="field">
                      항목 제목
                      <input
                        maxLength={100}
                        value={entry.title}
                        placeholder="사라진 방송국"
                        onChange={(e) => update({ title: e.target.value })}
                      />
                    </label>
                    <div className="row">
                      <label className="row">
                        <input
                          type="checkbox"
                          checked={entry.enabled}
                          onChange={(e) => update({ enabled: e.target.checked })}
                        />
                        사용
                      </label>
                      <label className="row">
                        <input
                          type="checkbox"
                          checked={entry.always}
                          onChange={(e) => update({ always: e.target.checked })}
                        />
                        항상 포함
                      </label>
                    </div>
                    <label className="field">
                      키워드
                      <input
                        value={entry.keywords.join(',')}
                        placeholder="방송국, 주파수, 99.7"
                        disabled={entry.always}
                        onChange={(e) => update({ keywords: e.target.value.split(',') })}
                      />
                    </label>
                    {textEditor('설정 내용', entry.content, (content) => update({ content }), 6)}
                  </>
                )}
              </Collection>
            )}
            {tab === '내부 이미지' && (
              <Collection
                {...list}
                items={activeImages}
                change={changeImageList}
                hint="이름을 지정하면 대화 중에 해당 장면을 이미지로 보여 줄 수 있습니다."
                add={imagePicker('이미지 추가', (url, file) => {
                  const id = crypto.randomUUID()
                  const base = file.name
                    .normalize('NFC')
                    .replace(/\.[^.]+$/, '')
                    .replace(/[^가-힣a-zA-Z0-9_-]+/g, '_')
                    .slice(0, 90)
                  edit({
                    images: [...images, { id, url, name: uniqueName(base || '장면', images) }],
                  })
                  setSelected(id)
                })}
              >
                {(image, update) => (
                  <>
                    <img className="editor-scene" src={image.url} alt={image.name} />
                    <div className="row editor-between">
                      <label className="field">
                        이미지 이름
                        <input
                          maxLength={100}
                          value={image.name}
                          readOnly={!!image.expressionId}
                          onChange={(e) => update({ name: e.target.value })}
                        />
                      </label>
                      {!image.expressionId && imagePicker('이미지 교체', (url) => update({ url }))}
                    </div>
                    {image.expressionId && (
                      <small>
                        이전 대화의 표정을 보존하기 위해 이미지와 참조키, 연결 대상을 고정합니다. 삭제해도
                        이전 대화의 이미지는 남습니다.
                      </small>
                    )}
                    <label className="field">
                      연결 대상
                      <select
                        value={image.characterId ?? ''}
                        disabled={!!image.expressionId}
                        onChange={(e) => update({ characterId: e.target.value || undefined })}
                      >
                        <option value="">작품 공통</option>
                        {characters.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name || '이름 없음'}
                          </option>
                        ))}
                      </select>
                      <span className="hint">
                        인물에 연결하면 해당 인물의 설정을 보낼 때만 이미지 사용 지침을 포함합니다.
                      </span>
                    </label>
                    <label className="field">
                      이미지 사용 지침
                      <textarea
                        maxLength={2000}
                        rows={3}
                        value={image.description ?? ''}
                        placeholder="예) 자정이 되어 방송국의 불이 켜질 때만 보여 주세요."
                        onChange={(e) => update({ description: e.target.value })}
                      />
                    </label>
                    <div className="row editor-between">
                      <code>
                        {'{{img::' + image.name + '}}'} 또는 ![{image.name}
                        ](asset:{image.name})
                      </code>
                      <button
                        className="secondary"
                        type="button"
                        disabled={!assetName.test(image.name)}
                        onClick={() => insert(`![${image.name}](asset:${image.name})`)}
                      >
                        {scene?.title || '기본 장면'}에 삽입
                      </button>
                    </div>
                  </>
                )}
              </Collection>
            )}
            {tab === 'JSX' && (
              <Collection
                {...list}
                items={components}
                change={(next) => {
                  const prev = components.find((c) => c.name === stateWidget?.name)
                  const name = next.find((c) => c.id === prev?.id)?.name
                  edit({
                    components: next,
                    stateWidget: stateWidget && name ? { ...stateWidget, name } : undefined,
                  })
                }}
                hint="기본 JSX와 버튼은 바로 미리 볼 수 있습니다. 별도로 준비한 React 컴포넌트는 검토된 코드와 일치할 때 실행됩니다."
                add={
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      const id = crypto.randomUUID()
                      const name = uniqueName('Status', components)
                      edit({
                        components: [
                          ...components,
                          {
                            id,
                            name,
                            description: '',
                            code: defaultCode.replace('Status', name),
                          },
                        ],
                      })
                      setSelected(id)
                    }}
                  >
                    <Plus size={16} />
                    컴포넌트 추가
                  </button>
                }
              >
                {(component, update) => (
                  <>
                    <label className="field">
                      호출 이름
                      <input
                        maxLength={100}
                        value={component.name}
                        spellCheck={false}
                        onChange={(e) => update({ name: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      모델에 전달할 사용 방법
                      <textarea
                        rows={2}
                        maxLength={100000}
                        value={component.description}
                        placeholder="예시 · 매 답변 끝에 신뢰도를 표시합니다."
                        onChange={(e) => update({ description: e.target.value })}
                      />
                    </label>
                    {textEditor('JSX 코드', component.code, (code) => update({ code }), 8, true)}
                    <div className="row editor-between">
                      <code>{`<${component.name} />`}</code>
                      <button
                        type="button"
                        className="secondary"
                        disabled={!jsxName.test(component.name)}
                        onClick={() => insert('```jsx\n<' + component.name + ' />\n```')}
                      >
                        {scene?.title || '기본 장면'}에 삽입
                      </button>
                    </div>
                  </>
                )}
              </Collection>
            )}
            {tab === '이력' && (
              <Versions
                key={saveCount}
                id={bot.id}
                compare={compare}
                compared={compared}
                restore={(version) => {
                  if (dirty && !confirm('저장하지 않은 편집 내용을 이 버전으로 덮어쓸까요?')) return
                  setDraft({ ...version, id: bot.id, sourceId: bot.sourceId })
                  setSelections({})
                  scroll.current = {}
                  setSceneId('')
                  switchTab('기본 정보')
                  setNotice('이전 버전을 불러왔습니다. 저장하면 이 버전으로 복원됩니다.')
                }}
              />
            )}
          </div>
        </div>
        <EditorPreview
          draft={draft}
          tab={tab}
          selected={selected}
          sceneId={sceneId}
          user={settings.userName}
          revision={compared}
        />
      </div>
    </fieldset>
  )
}
