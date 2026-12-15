import { useEffect, useRef, useState, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Bookmark,
  Menu,
  Search,
  Moon,
  Sun,
  Settings as SettingsIcon,
  X,
  ArrowLeft,
  Activity,
  PanelRight,
  Check,
  MessagesSquare,
  UsersRound,
  Images,
  LoaderCircle,
  LockKeyhole,
  FolderOpen,
} from 'lucide-react'
import type { Bot, Card, Library as State, Room, Settings, RoomSelection } from '../shared.ts'
import { Library, Recent, Details } from './Library.tsx'
import { request, blank, errorText } from './api.ts'
import { SettingsPanel, type SettingsTab } from './SettingsPanel.tsx'
import { RoomSetup } from './Vault.tsx'
import { ActorLibraryPanel } from './ActorLibrary.tsx'
import { GalleryPage } from './Gallery.tsx'
import { BotEditor, type EditorHandle, type EditorState } from './BotEditor.tsx'
import { Chat } from './Chat.tsx'
import { JobList, useJobFeed } from './jobs.tsx'
import { running, jobLabel } from '../jobs.ts'
import 'pretendard/dist/web/variable/pretendardvariable.css'
import './style.css'
import './chat.css'
import './workspace.css'
import { Modal } from './Modal.tsx'
import { SecurityBoundary, startSession, useSecurity } from './Security.tsx'

function StartRoom({
  library,
  initial,
  create,
}: {
  library: State
  initial?: string
  create: (bot: Bot, selection: RoomSelection) => Promise<void>
}) {
  const [selected, choose] = useState(initial ?? '')
  const work = library.bots.find((b) => b.id === selected) ?? library.bots[0]
  if (!work) return <div className="empty">먼저 대화 목록에서 작품을 만들거나 가져오세요.</div>
  return (
    <div className="stack start-room">
      <label className="field">
        작품
        <select value={work.id} onChange={(e) => choose(e.target.value)}>
          {library.bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>
      </label>
      <RoomSetup
        key={work.id}
        bot={work}
        contextSize={library.settings.contextSize}
        create={(selection) => create(work, selection)}
      />
    </div>
  )
}
const fromHash = () => (location.hash === '#settings/actors' ? 'actors' : location.hash.slice(1) || 'home')
const isRoom = (path: string) => /^chat\/[\w-]+$/.test(path)
const emptyEditor = { dirty: false, busy: false, title: '' }
function App() {
  const security = useSecurity()
  const [library, setLibrary] = useState<State>()
  const [room, setRoom] = useState<Room>()
  const [route, setRoute] = useState(fromHash)
  const path = useRef(route)
  const [drawer, toggle] = useState(false)
  const [dark, theme] = useState(() => localStorage.getItem('echo-theme') === 'dark')
  const [detail, show] = useState<string>()
  const [choosing, choose] = useState<string>()
  const [query, setQuery] = useState('')
  const [group, select] = useState('')
  const [stars, filter] = useState(route === 'favorites')
  const [error, report] = useState('')
  const [editorState, onEditor] = useState<EditorState>(emptyEditor)
  const [settingsDirty, setSettingsDirty] = useState(false)
  const [previewOpen, setPreview] = useState(true)
  const search = useRef<HTMLInputElement>(null)
  const editorRef = useRef<EditorHandle>(null)
  const guard = useRef('')
  const opened = useRef<Bot | undefined>(undefined)
  const returnTo = useRef('home')
  const requestSeq = useRef(0)
  const { jobs, connected } = useJobFeed()
  const pending = jobs.filter(running)
  const [page, id, mode] = route.split('/')
  const configuring = page === 'settings'
  const editing = page === 'edit'
  const chatMode = isRoom(route)
  const resources = page === 'actors' || page === 'gallery'
  const home = !chatMode && !configuring && !editing && !resources
  const tab: SettingsTab = (
    ['connections', 'prompts', 'personas', 'notes', 'jobs', 'preview', 'security'] as string[]
  ).includes(id)
    ? (id as SettingsTab)
    : 'models'
  const bot = library?.bots.find((b) => b.id === (editing ? id : room?.botId))
  const editorBot = editing ? (bot ?? (opened.current?.id === id ? opened.current : undefined)) : undefined
  const work = library?.bots.find((b) => b.id === detail)
  const dirty = (editing && editorState.dirty) || ((configuring || chatMode || resources) && settingsDirty)
  guard.current =
    editing && editorState.busy
      ? '저장하는 중입니다. 잠시 후 이동해 주세요.'
      : dirty
        ? '저장하지 않은 변경 사항을 버리고 이동할까요?'
        : ''
  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current
    const data = await request<State>('library')
    if (requestSeq.current === seq) setLibrary(data)
  }, [])
  function apply(data: State) {
    ++requestSeq.current
    setLibrary(data)
  }
  function run(fn: () => Promise<void>) {
    fn().catch((e) => report(errorText(e)))
  }
  function navigate(next: string) {
    toggle(false)
    if (next === path.current) {
      show(undefined)
      choose(undefined)
      return
    }
    location.hash = next
  }
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    localStorage.setItem('echo-theme', dark ? 'dark' : 'light')
  }, [dark])
  useEffect(() => {
    run(refresh)
    const refreshSettings = () => run(refresh)
    const move = () => {
      const next = fromHash()
      if (next === path.current) return
      if (guard.current) {
        if (guard.current.startsWith('저장하는 중') || !confirm(guard.current)) {
          history.replaceState(null, '', '#' + path.current)
          return
        }
      }
      guard.current = ''
      if (
        !/^(edit|settings)\//.test(path.current) &&
        !(['actors', 'gallery'].includes(path.current) && ['actors', 'gallery'].includes(next))
      ) {
        returnTo.current = path.current
      }
      if (next.startsWith('edit/') && !path.current.startsWith('edit/')) setPreview(true)
      path.current = next
      setSettingsDirty(false)
      onEditor(emptyEditor)
      show(undefined)
      choose(undefined)
      toggle(false)
      report('')
      setRoom(undefined)
      if (next === 'favorites') filter(true)
      if (next === 'studio') {
        filter(false)
        select('')
      }
      setRoute(next)
    }
    const leave = (event: BeforeUnloadEvent) => {
      if (guard.current) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggle(false)
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k' &&
        search.current &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault()
        search.current.focus()
      }
    }
    window.addEventListener('hashchange', move)
    window.addEventListener('beforeunload', leave)
    window.addEventListener('keydown', keys)
    window.addEventListener('echo-refresh-library', refreshSettings)
    return () => {
      window.removeEventListener('hashchange', move)
      window.removeEventListener('beforeunload', leave)
      window.removeEventListener('keydown', keys)
      window.removeEventListener('echo-refresh-library', refreshSettings)
    }
  }, [refresh])
  useEffect(() => {
    if (!isRoom(route)) return
    let live = true
    request<Room>('rooms/' + id)
      .then((data) => {
        if (live) setRoom(data)
      })
      .catch((e) => {
        if (live) report(errorText(e))
      })
    return () => {
      live = false
    }
  }, [route, id])
  const completed = jobs
    .filter((j) => !running(j))
    .map((j) => j.id)
    .join(',')
  const lastFinished = useRef('')
  useEffect(() => {
    if (lastFinished.current === completed) return
    lastFinished.current = completed
    run(refresh)
  }, [completed, refresh])
  if (!library) return <div className="empty">{error || 'Echo를 여는 중…'}</div>
  const { bots, rooms, settings } = library
  function chat(roomId: string) {
    navigate('chat/' + roomId)
  }
  function homePage() {
    navigate('home')
  }
  function openSettings(section: SettingsTab = 'models') {
    if (configuring) window.dispatchEvent(new CustomEvent('echo-settings-tab', { detail: section }))
    else navigate('settings/' + section)
  }
  function start(b?: Bot) {
    show(undefined)
    toggle(false)
    choose(b?.id ?? '')
  }
  async function createRoom(b: Bot, selection: RoomSelection) {
    if (configuring && settingsDirty)
      throw new Error('전체 설정에서 변경한 내용을 저장하거나 되돌린 뒤 새 채팅을 시작하세요.')
    const created = await request<Room>('bots/' + b.id + '/rooms', selection)
    choose(undefined)
    select(b.id)
    filter(false)
    setQuery('')
    chat(created.id)
    run(refresh)
  }
  async function imported(botId: string) {
    const data = await request<State>('library')
    if (!data.bots.some((b) => b.id === botId)) throw new Error('가져온 작품을 찾을 수 없습니다.')
    apply(data)
    setQuery('')
    select(botId)
    filter(false)
    show(botId)
  }
  async function update(next: Settings) {
    apply(await request<State>('settings', next))
    window.dispatchEvent(new Event('echo-session-check'))
  }
  function favorite(b: Bot) {
    run(async () => apply(await request<State>('bots/' + b.id + '/favorite', {})))
  }
  function remove(what: 'rooms' | 'bots', key: string) {
    const msg = what === 'rooms' ? '채팅방과 기억·관계 이력을 삭제할까요?' : '작품과 편집 이력을 삭제할까요?'
    if (confirm(msg + ' 삭제 후 복구할 수 없습니다.'))
      run(async () => {
        apply(await request<State>(what + '/' + key + '/delete', {}))
        if (what === 'bots' && group === key) select('')
      })
  }
  function edit(b: Bot, cast = false) {
    show(undefined)
    opened.current = b
    navigate('edit/' + b.id + (cast ? '/cast' : ''))
  }
  const roomPreview = (
    <div className="stack">
      <h2>새 방 미리보기</h2>
      <small>첫 장면과 사용할 자료를 확인하세요. 시작을 누르면 실제 채팅방이 만들어집니다.</small>
      <StartRoom library={library} initial={group} create={createRoom} />
    </div>
  )
  const tasks = <JobList library={library} jobs={jobs} connected={connected} chat={chat} />
  const lock = security.status.mode === 'password' && !security.status.demo && (
    <button
      type="button"
      className="icon secure-lock"
      title="지금 잠금"
      aria-label="지금 잠금"
      disabled={security.busy || editorState.busy}
      onClick={() => {
        if (
          (dirty || chatMode) &&
          !confirm('잠그면 저장하지 않은 변경과 입력 중인 글이 지워집니다. 지금 잠글까요?')
        )
          return
        run(() => security.change('lock'))
      }}
    >
      <LockKeyhole size={17} />
    </button>
  )
  const back = () => navigate(returnTo.current)
  const jobStatus = pending.length
    ? pending.length > 1
      ? '진행 중 ' + pending.length
      : jobLabel(pending[0])
    : !connected
      ? '연결 중'
      : '처리 현황'
  return (
    <div
      className={
        'shell workspace ' +
        (drawer ? '' : 'collapsed ') +
        (chatMode ? 'chat-mode ' : '') +
        (editing ? 'editing ' : '') +
        (configuring ? 'configuring' : '')
      }
    >
      <header className="top">
        {editing ? (
          <>
            <button className="secondary back-link" onClick={back} title="돌아가기">
              <ArrowLeft size={17} />
              <span>{isRoom(returnTo.current) ? '채팅으로' : '대화 목록'}</span>
            </button>
            <strong className="editor-title">{editorState.title || editorBot?.title || '새 작품'}</strong>
            <small className="wide">작품 편집</small>
            <span className="spacer" />
            {!!pending.length && (
              <span className="job-pill running wide" role="status" title={jobStatus}>
                <Activity size={16} />
                <span>{jobStatus}</span>
              </span>
            )}
            <small className="edit-signal" role="status">
              {editorState.busy ? '저장 중…' : editorState.dirty ? '수정 중' : bot ? '저장됨' : ''}
            </small>
            {lock}
            <button
              className="secondary wide"
              onClick={() => setPreview(!previewOpen)}
              aria-pressed={previewOpen}
            >
              <PanelRight size={16} />
              미리보기 {previewOpen ? '접기' : '열기'}
            </button>
            <button
              className="primary save-work"
              disabled={editorState.busy || !editorBot}
              onClick={() => void editorRef.current?.save()}
            >
              <Check size={16} />
              저장
            </button>
          </>
        ) : (
          <>
            {configuring ? (
              <button className="icon" onClick={back} title="돌아가기">
                <ArrowLeft size={19} />
              </button>
            ) : chatMode ? (
              <button className="icon menu" title="최근 채팅" onClick={() => toggle(!drawer)}>
                <Menu size={21} />
              </button>
            ) : null}
            <button className="brand" onClick={homePage} title="대화 목록">
              <img src="/echo.svg" alt="" />
              <span>
                echo<span>.ai</span>
              </span>
            </button>
            {configuring ? (
              <b className="top-title">전체 설정</b>
            ) : (
              <nav className="resource-nav" aria-label="주요 메뉴">
                <button
                  aria-current={home || chatMode ? 'page' : undefined}
                  onClick={resources && isRoom(returnTo.current) ? back : homePage}
                  title={
                    chatMode
                      ? '대화 목록'
                      : resources && isRoom(returnTo.current)
                        ? '채팅으로 돌아가기'
                        : '대화'
                  }
                >
                  <MessagesSquare size={16} />
                  대화
                </button>
                <button
                  aria-current={page === 'actors' ? 'page' : undefined}
                  onClick={() => navigate('actors')}
                >
                  <UsersRound size={16} />
                  캐릭터
                </button>
                <button
                  aria-current={page === 'gallery' ? 'page' : undefined}
                  onClick={() => navigate('gallery')}
                >
                  <Images size={16} />
                  이미지
                </button>
              </nav>
            )}
            <span className="spacer" />
            {home && (
              <>
                <label className="search">
                  <Search size={16} />
                  <input
                    ref={search}
                    type="search"
                    aria-label="작품과 채팅 검색"
                    placeholder="작품, 인물, 방 이름, 최근 메시지"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <kbd>Ctrl K</kbd>
                </label>
                <button
                  title="즐겨찾기"
                  className={'favorite-switch ' + (stars ? 'enabled' : '')}
                  aria-pressed={stars}
                  onClick={() => {
                    filter(!stars)
                    select('')
                  }}
                >
                  <Bookmark size={16} fill={stars ? 'currentColor' : 'none'} />
                  <span>즐겨찾기</span>
                </button>
              </>
            )}
            <button
              className={'job-pill ' + (pending.length ? 'running' : '')}
              title={jobStatus}
              aria-label={jobStatus}
              onClick={() => openSettings('jobs')}
            >
              <Activity size={17} />
              {(!!pending.length || !connected) && <span>{jobStatus}</span>}
            </button>
            {lock}
            <button
              className="icon theme"
              title={dark ? '라이트 모드' : '다크 모드'}
              onClick={() => theme(!dark)}
            >
              {dark ? <Sun size={19} /> : <Moon size={17} />}
            </button>
            {!configuring && (
              <button className="icon" title="전체 설정" onClick={() => openSettings()}>
                <SettingsIcon size={19} />
              </button>
            )}
          </>
        )}
      </header>
      {chatMode && drawer && (
        <>
          <button className="mobile-shade" aria-label="사이드바 닫기" onClick={() => toggle(false)} />
          <aside aria-label="바로가기">
            <nav>
              <button onClick={homePage}>
                <FolderOpen size={18} />
                대화 목록
              </button>
            </nav>
            <div className="section-label">최근 채팅</div>
            <div className="recent-list">
              {rooms.map((r) => (
                <Recent
                  key={r.id}
                  room={r}
                  bot={bots.find((b) => b.id === r.botId)!}
                  select={() => chat(r.id)}
                />
              ))}
            </div>
          </aside>
        </>
      )}
      <main key={route} className={home ? 'desk-main' : resources ? 'resource-main ' + page + '-main' : ''}>
        {page === 'actors' ? (
          <ActorLibraryPanel onDirty={setSettingsDirty} />
        ) : page === 'gallery' ? (
          <GalleryPage onDirty={setSettingsDirty} />
        ) : editing ? (
          editorBot ? (
            <BotEditor
              ref={editorRef}
              bot={editorBot}
              settings={settings}
              initialCast={mode === 'cast'}
              previewOpen={previewOpen}
              onState={onEditor}
              onSave={async (b) => {
                const result = await request<State>('bots', b)
                apply(result)
                select(b.id)
                if (!bot) {
                  setQuery('')
                  filter(false)
                }
              }}
            />
          ) : (
            <div className="empty">
              편집할 작품을 찾을 수 없습니다. <button onClick={homePage}>대화 목록으로</button>
            </div>
          )
        ) : configuring ? (
          <SettingsPanel
            library={library}
            onSave={update}
            onClose={back}
            initialTab={tab}
            onDirty={setSettingsDirty}
            pending={pending.length > 0}
            initialProvider={
              mode === 'openrouter' || mode === 'lmstudio' || mode === 'strata' || mode === 'vertex'
                ? mode
                : undefined
            }
            onVaultChange={refresh}
            jobs={tasks}
            preview={roomPreview}
          />
        ) : chatMode ? (
          room && bot ? (
            <Chat
              key={room.id}
              onDirty={setSettingsDirty}
              room={room}
              bot={bot}
              library={library}
              change={(r, castOnly) => {
                setRoom((old) => (old?.id === r.id ? r : old))
                if (castOnly) {
                  // A cast toggle only changes the room timestamp in the library.
                  setLibrary(
                    (old) =>
                      old && {
                        ...old,
                        rooms: old.rooms
                          .map((item) => (item.id === r.id ? { ...item, updated: r.updated } : item))
                          .sort((a, b) => b.updated - a.updated),
                      },
                  )
                } else run(refresh)
              }}
              showSettings={() => openSettings()}
              saveSettings={update}
              edit={() => edit(bot)}
              editCast={() => edit(bot, true)}
              list={homePage}
              branch={(r) => {
                run(refresh)
                chat(r.id)
              }}
            />
          ) : (
            <div className="empty">
              {error ? <button onClick={homePage}>대화 목록으로</button> : <LoaderCircle size={22} />}
            </div>
          )
        ) : (
          <Library
            library={library}
            group={group}
            select={select}
            query={query}
            stars={stars}
            studio={page === 'studio'}
            jobs={jobs}
            edit={edit}
            show={(b) => show(b.id)}
            start={start}
            create={start}
            chat={chat}
            favorite={favorite}
            remove={remove}
            imported={imported}
            connect={(provider) => navigate('settings/connections/' + provider)}
            example={() =>
              run(async () => {
                const { id } = await request<{ id: string }>('example', {})
                await imported(id)
              })
            }
          />
        )}
      </main>
      {work && (
        <Modal title={work.title} width={720} close={() => show(undefined)}>
          <Details bot={work} library={library} edit={edit} chat={chat} start={start} favorite={favorite} />
        </Modal>
      )}
      {choosing !== undefined && (
        <Modal title="새 채팅" width={740} close={() => choose(undefined)}>
          <StartRoom library={library} initial={choosing} create={createRoom} />
        </Modal>
      )}
      {error && (
        <button className="toast" onClick={() => report('')}>
          {error}
          <X size={16} />
        </button>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <SecurityBoundary initial={startSession()}>
    <App />
  </SecurityBoundary>,
)
