import { useEffect, useRef, useState, useCallback } from 'react'
import {
  Menu,
  Search,
  Moon,
  Sun,
  Settings as SettingsIcon,
  X,
  ArrowLeft,
  Activity,
  Check,
  LoaderCircle,
  LockKeyhole,
  FolderOpen,
} from 'lucide-react'
import type { Bot, Library as State, Room, Settings, RoomSelection } from '../../shared/types.ts'
import { Library, Recent, Details } from '../library/Library.tsx'
import type { LibraryTab } from '../library/libraryView.ts'
import { WorkTransfer } from '../library/WorkTransfer.tsx'
import { quickProviders } from '../settings/models/ProviderMark.tsx'
import { request, errorText } from '../shared/api/api.ts'
import { CostDisplayProvider } from '../shared/ui/CostDisplay.tsx'
import { Navigation, isResource, resolveHash } from './Navigation.tsx'
import { isSettingsTab, type SettingsTab } from '../settings/SettingsNavigation.tsx'
import { SettingsPanel } from '../settings/SettingsPanel.tsx'
import { LabProvider } from '../settings/labs/LabContext.tsx'
import { AppMenu } from './Program.tsx'
import { StartRoom, type NewChat } from '../library/StartRoom.tsx'
import { VaultPanel } from '../vault/VaultPanel.tsx'
import { ActorLibraryPanel } from '../vault/characters/ActorLibrary.tsx'
import { GalleryPage } from '../vault/gallery/Gallery.tsx'
import { BotEditor, type EditorHandle, type EditorState } from '../editor/BotEditor.tsx'
import { Chat } from '../chat/Chat.tsx'
import { JobList, readChatRoom, useJobFeed } from './jobs.tsx'
import { RouterBalance, RouterBalanceProvider } from './RouterBalance.tsx'
import { running, jobLabel } from '../../shared/jobs.ts'
import { Modal } from '../shared/ui/Modal.tsx'
import { useSecurity } from '../settings/security/Security.tsx'

const isRoom = (path: string) => /^chat\/[\w-]+$/.test(path)
function fromHash(remote?: boolean) {
  const route = resolveHash(location.hash)
  if (remote && /^settings\/security(?:\/|$)/.test(route.path)) return { path: 'settings/models' }
  return route
}

// A phone keyboard may cover part of the layout viewport even with 100dvh.
// Follow the visible area while keeping pinch-to-zoom under browser control.
function usePhoneViewport(remote?: boolean) {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!remote || !viewport) return
    // The character picker opens in a portal outside the shell.
    const el = document.body
    const resize = () => {
      if (viewport.scale !== 1) return
      el.style.setProperty('--visible-height', viewport.height + 'px')
      el.style.setProperty('--visible-top', viewport.offsetTop + 'px')
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
      el.style.removeProperty('--visible-height')
      el.style.removeProperty('--visible-top')
    }
  }, [remote])
}

const emptyEditor = { dirty: false, busy: false, title: '' }
export function App() {
  const security = useSecurity()
  const { remote } = security.status
  const [library, setLibrary] = useState<State>()
  usePhoneViewport(remote && !!library)
  const [room, setRoom] = useState<Room>()
  const [route, setRoute] = useState(() => fromHash(remote).path)
  const path = useRef(route)
  const [drawer, toggle] = useState(false)
  const [dark, theme] = useState(() => localStorage.getItem('echo-theme') === 'dark')
  const [detail, show] = useState<string>()
  const [transfer, setTransfer] = useState<Bot | 'import'>()
  const [choosing, choose] = useState<NewChat>()
  const [viewingJobs, showJobs] = useState(false)
  const [query, setQuery] = useState('')
  const [group, select] = useState('')
  const [libraryTab, setLibraryTab] = useState<LibraryTab>(route === 'rooms' ? 'rooms' : 'works')
  const listPosition = useRef({ works: 0, rooms: 0 })
  const [stars, filter] = useState(route === 'favorites')
  const [error, report] = useState('')
  const [editorState, onEditor] = useState<EditorState>(emptyEditor)
  const [settingsDirty, setSettingsDirty] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const editorRef = useRef<EditorHandle>(null)
  const guard = useRef('')
  const opened = useRef<Bot | undefined>(undefined)
  const returnTo = useRef('home')
  const conversation = useRef('home')
  const requestSeq = useRef(0)
  const { jobs, connected, router } = useJobFeed()
  const pending = jobs.filter(running)
  const [page, id, mode] = route.split('/')
  const configuring = page === 'settings'
  const editing = page === 'edit'
  const chatMode = isRoom(route)
  const resources = isResource(page)
  const home = !chatMode && !configuring && !editing && !resources
  const tab = isSettingsTab(id) ? id : 'models'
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
      showJobs(false)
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
      const { path: next, dialog } = fromHash(remote)
      const previous = path.current
      if (location.hash && location.hash !== '#' + next) history.replaceState(null, '', '#' + next)
      if (next === previous && !dialog) return
      const withinSettings = previous.startsWith('settings/') && next.startsWith('settings/')
      if (!withinSettings && guard.current) {
        if (guard.current.startsWith('저장하는 중') || !confirm(guard.current)) {
          history.replaceState(null, '', '#' + path.current)
          return
        }
      }
      if (withinSettings) {
        // Keep the settings component and its draft mounted across tabs, including browser back/forward.
        path.current = next
        setRoute(next)
        showJobs(false)
        return
      }
      guard.current = ''
      if (!/^(edit|settings)\//.test(previous)) {
        returnTo.current = previous
        if (!isResource(previous)) conversation.current = previous
      }
      path.current = next
      setSettingsDirty(false)
      onEditor(emptyEditor)
      show(undefined)
      setTransfer(undefined)
      choose(dialog === 'preview' ? {} : undefined)
      showJobs(dialog === 'jobs')
      toggle(false)
      report('')
      setRoom(undefined)
      if (next === 'rooms' || next === 'studio' || next === 'favorites') {
        setLibraryTab(next === 'rooms' ? 'rooms' : 'works')
        filter(next === 'favorites')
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
    move()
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
  }, [refresh, remote])
  useEffect(() => {
    if (!isRoom(route)) return
    let live = true
    readChatRoom(id)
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
  if (!library)
    return (
      <div className="empty">
        <p>{error || 'Echo를 여는 중…'}</p>
        {remote && error && (
          <button
            className="secondary"
            onClick={() => {
              report('')
              run(refresh)
            }}
          >
            다시 불러오기
          </button>
        )}
      </div>
    )
  const { bots, rooms, settings } = library
  function chat(roomId: string) {
    navigate('chat/' + roomId)
  }
  function homePage() {
    navigate('home')
  }
  function openSettings(section: SettingsTab = 'models') {
    navigate('settings/' + section)
  }
  function start(b?: Bot) {
    show(undefined)
    toggle(false)
    choose({ initial: b?.id })
  }
  async function createRoom(b: Bot, selection: RoomSelection) {
    if (settingsDirty) throw new Error('변경한 내용을 저장하거나 되돌린 뒤 새 채팅을 시작하세요.')
    const created = await request<Room>('bots/' + b.id + '/rooms', selection)
    choose(undefined)
    if (group !== b.id) select('')
    setLibraryTab('rooms')
    listPosition.current.rooms = 0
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
    select('')
    setLibraryTab('works')
    listPosition.current.works = 0
    filter(false)
    show(botId)
  }
  async function update(next: Settings) {
    apply(await request<State>('settings', next))
    window.dispatchEvent(new Event('echo-session-check'))
  }
  function favorite(b: Bot) {
    run(async () => {
      const data = await request<State>('bots/' + b.id + '/favorite', {})
      apply(data)
      if (stars && group === b.id && !data.bots.find((item) => item.id === b.id)?.favorite) select('')
    })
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
  const returning = resources && isRoom(conversation.current)
  const lock = !remote && security.status.mode === 'password' && !security.status.demo && (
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
  const compactChat = chatMode && !!room && !!bot
  const shell = (
    <div
      className={
        'shell workspace ' +
        (remote ? 'remote-session ' : '') +
        (drawer ? '' : 'collapsed ') +
        (chatMode ? 'chat-mode ' : '') +
        (editing ? 'editing ' : '') +
        (configuring ? 'configuring' : '')
      }
    >
      <header
        id="echo-navigation"
        className="top"
        popover={compactChat ? 'auto' : undefined}
        onClick={(e) => {
          if (compactChat && (e.target as Element).closest('button.menu,button.job-pill'))
            e.currentTarget.hidePopover()
        }}
      >
        {editing ? (
          <>
            <button className="secondary back-link" onClick={back} title="돌아가기">
              <ArrowLeft size={17} />
              <span>{isRoom(returnTo.current) ? '채팅으로' : '대화 목록'}</span>
            </button>
            <strong className="editor-title">{editorState.title || editorBot?.title || '새 작품'}</strong>
            <small className="wide">작품 편집</small>
            <span className="spacer" />
            <RouterBalance />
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
            {remote && chatMode ? (
              <button className="icon" title="대화 목록" aria-label="대화 목록" onClick={homePage}>
                <ArrowLeft size={19} />
              </button>
            ) : configuring ? (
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
              <Navigation
                page={page}
                navigate={navigate}
                returning={returning}
                conversation={returning ? () => navigate(conversation.current) : homePage}
              />
            )}
            <span className="spacer" />
            {home && (
              <label className="search">
                <Search size={16} />
                <input
                  ref={search}
                  type="search"
                  aria-label="작품과 채팅 검색"
                  placeholder="작품, 인물, 태그, 세션 이름, 최근 메시지"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    select('')
                  }}
                />
                <kbd>Ctrl K</kbd>
              </label>
            )}
            {!compactChat && <RouterBalance />}
            <button
              className={'job-pill ' + (pending.length ? 'running' : '')}
              title={jobStatus === '처리 현황' ? jobStatus : '처리 현황 · ' + jobStatus}
              aria-label="처리 현황"
              aria-haspopup="dialog"
              onClick={() => showJobs(true)}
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
        <AppMenu
          openSettings={() => openSettings('program')}
          logout={
            remote
              ? () => {
                  if (
                    !security.busy &&
                    confirm('이 기기에서 로그아웃할까요? 다시 접속하려면 PC에서 연결해야 합니다.')
                  )
                    run(() => security.change('logout'))
                }
              : undefined
          }
        />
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
      <main
        key={configuring ? 'settings' : route}
        className={home ? 'desk-main' : resources ? 'resource-main ' + page + '-main' : ''}
      >
        {page === 'actors' ? (
          <ActorLibraryPanel onDirty={setSettingsDirty} />
        ) : page === 'gallery' ? (
          <GalleryPage onDirty={setSettingsDirty} />
        ) : page === 'personas' || page === 'notes' ? (
          <VaultPanel
            kind={page === 'personas' ? 'persona' : 'note'}
            onDirty={setSettingsDirty}
            onChange={refresh}
            onStart={(source) => choose({ initial: group, source })}
          />
        ) : editing ? (
          editorBot ? (
            <BotEditor
              ref={editorRef}
              bot={editorBot}
              settings={settings}
              initialCast={mode === 'cast'}
              onState={onEditor}
              onSave={async (b) => {
                const result = await request<State>('bots', b)
                apply(result)
                if (!bot) {
                  select('')
                  setLibraryTab('works')
                  listPosition.current.works = 0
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
            tab={tab}
            onDirty={setSettingsDirty}
            pending={pending.length > 0}
            initialProvider={quickProviders.find((p) => p.id === mode)?.id}
            onTabChange={openSettings}
          />
        ) : chatMode ? (
          room && bot ? (
            <Chat
              key={room.id}
              pendingJobs={pending.length}
              remote={remote}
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
            refresh={remote ? () => run(refresh) : undefined}
            library={library}
            group={group}
            select={select}
            tab={libraryTab}
            switchTab={setLibraryTab}
            position={listPosition}
            query={query}
            stars={stars}
            toggleStars={() => {
              filter(!stars)
              select('')
            }}
            studio={page === 'studio'}
            jobs={jobs}
            edit={edit}
            show={(b) => show(b.id)}
            start={start}
            chat={(roomId) => {
              setLibraryTab('rooms')
              chat(roomId)
            }}
            favorite={favorite}
            remove={remove}
            importWork={() => setTransfer('import')}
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
          <Details
            bot={work}
            library={library}
            edit={edit}
            chat={chat}
            start={start}
            favorite={favorite}
            remove={remove}
            exportWork={() => {
              show(undefined)
              setTransfer(work)
            }}
          />
        </Modal>
      )}
      {transfer && (
        <WorkTransfer
          work={transfer}
          close={() => setTransfer(undefined)}
          imported={async (id) => {
            await imported(id)
            setTransfer(undefined)
          }}
        />
      )}
      {viewingJobs && (
        <Modal title="처리 현황" width={720} close={() => showJobs(false)}>
          <JobList library={library} jobs={jobs} connected={connected} chat={chat} />
        </Modal>
      )}
      {choosing && (
        <Modal title="새 채팅" width={1140} close={() => choose(undefined)}>
          <StartRoom library={library} {...choosing} create={createRoom} />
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
  return (
    <LabProvider settings={settings} prefs={chatMode ? room?.prefs : undefined}>
      <CostDisplayProvider value={settings.costDisplay}>
        <RouterBalanceProvider settings={settings} revision={router}>
          {shell}
        </RouterBalanceProvider>
      </CostDisplayProvider>
    </LabProvider>
  )
}
