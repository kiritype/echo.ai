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
import type { Bot, CardSummary, Catalog as State, Room, Settings, RoomSelection } from '../../shared/types.ts'
import { useWork } from '../library/useWork.tsx'
import { lastPreview } from '../../shared/chat/preview.ts'
import { Library, Recent, Details } from '../library/Library.tsx'
import type { LibraryTab } from '../library/libraryView.ts'
import { WorkTransfer } from '../library/WorkTransfer.tsx'
import { quickProviders } from '../settings/models/ProviderMark.tsx'
import { ConflictError, request, errorText } from '../shared/api/api.ts'
import { CostDisplayProvider } from '../shared/ui/CostDisplay.tsx'
import { Navigation, isResource, resolveHash } from './Navigation.tsx'
import { isSettingsTab, type SettingsTab } from '../settings/SettingsNavigation.tsx'
import { SettingsPanel } from '../settings/SettingsPanel.tsx'
import { LabProvider } from '../settings/labs/LabContext.tsx'
import { AppMenu } from './Program.tsx'
import { UsagePage } from '../usage/UsagePage.tsx'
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
// A preferences save can overtake an earlier library refresh for another room.
function mergeLibrary(current: State | undefined, incoming: State): State {
  if (!current) return incoming
  const known = new Map(current.rooms.map((r) => [r.id, r]))
  const rooms = incoming.rooms.map((r) => {
    const old = known.get(r.id)
    return old && old.updated > r.updated ? old : r
  })
  return { ...incoming, rooms: rooms.sort((a, b) => b.updated - a.updated) }
}
export function App() {
  const security = useSecurity()
  const { remote } = security.status
  const [library, setLibrary] = useState<State>()
  usePhoneViewport(remote && !!library)
  const [room, setRoom] = useState<Room>()
  const [roomError, setRoomError] = useState('')
  const [roomAttempt, retryRoom] = useState(0)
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
  const [savingSettings, setSavingSettings] = useState(false)
  const [savingChat, setSavingChat] = useState(false)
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
  const usage = page === 'usage'
  const editing = page === 'edit'
  const chatMode = isRoom(route)
  const resources = isResource(page)
  const home = !chatMode && !configuring && !usage && !editing && !resources
  const tab = isSettingsTab(id) ? id : 'models'
  const card = library?.bots.find((b) => b.id === (editing ? id : room?.botId))
  const { work: bot, pending: loadingWork, refreshError } = useWork(card, editing ? 'edit' : 'chat')
  const editorBot = editing
    ? (bot ?? (!card && opened.current?.id === id ? opened.current : undefined))
    : undefined
  // A background refresh can drop a deleted card. Keep the draft's editor mounted until the user leaves.
  useEffect(() => {
    if (editing && bot) opened.current = bot
  }, [editing, bot])
  const deletedWork = !!editorBot && !card && 'updated' in editorBot
  const detailCard = library?.bots.find((b) => b.id === detail)
  const { work, pending: loadingDetail } = useWork(detailCard)
  const dirty = (editing && editorState.dirty) || ((configuring || chatMode || resources) && settingsDirty)
  guard.current =
    (editing && editorState.busy) || (chatMode && savingChat) || (configuring && savingSettings)
      ? '저장하는 중입니다. 잠시 후 이동해 주세요.'
      : dirty
        ? '저장하지 않은 변경 사항을 버리고 이동할까요?'
        : ''
  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current
    const data = await request<State>('library?view=cards')
    if (requestSeq.current === seq) setLibrary((old) => mergeLibrary(old, data))
  }, [])
  function apply(data: State) {
    ++requestSeq.current
    setLibrary((old) => mergeLibrary(old, data))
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
      if (previous.startsWith('edit/') && !next.startsWith('edit/')) opened.current = undefined
      if (!/^(edit|settings|usage)(?:\/|$)/.test(previous)) {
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
      setRoomError('')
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
    setRoomError('')
    readChatRoom(id)
      .then((data) => {
        if (live) setRoom(data)
      })
      .catch((e) => {
        if (live) setRoomError(errorText(e))
      })
    return () => {
      live = false
    }
  }, [route, id, roomAttempt])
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
  const { bots, rooms, settings, settingsRevision } = library
  function chat(roomId: string) {
    navigate('chat/' + roomId)
  }
  function homePage() {
    navigate('home')
  }
  function openSettings(section: SettingsTab = 'models') {
    navigate('settings/' + section)
  }
  function start(b?: Pick<Bot, 'id'>) {
    show(undefined)
    toggle(false)
    choose({ initial: b?.id })
  }
  async function createRoom(b: Bot, selection: RoomSelection) {
    if (settingsDirty) throw new Error('변경한 내용을 저장하거나 되돌린 뒤 새 채팅을 시작하세요.')
    const created = await request<Room>('bots/' + b.id + '/rooms', selection).catch((error) => {
      if (error instanceof ConflictError) run(refresh)
      throw error
    })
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
    const data = await request<State>('library?view=cards')
    if (!data.bots.some((b) => b.id === botId)) throw new Error('가져온 작품을 찾을 수 없습니다.')
    apply(data)
    setQuery('')
    select('')
    setLibraryTab('works')
    listPosition.current.works = 0
    filter(false)
    show(botId)
  }
  async function update(next: Settings, baseRevision = settingsRevision) {
    if (!baseRevision) throw Error('전체 설정의 저장 버전을 확인할 수 없습니다. 화면을 새로고침하세요.')
    try {
      apply(await request<State>('settings?view=cards', { ...next, baseRevision }))
    } catch (err) {
      // Refresh the saved copy only. The settings panel still owns its original draft.
      run(refresh)
      throw err
    }
    window.dispatchEvent(new Event('echo-session-check'))
  }
  function favorite(b: Pick<Bot, 'id'>) {
    run(async () => {
      const data = await request<State>('bots/' + b.id + '/favorite?view=cards', {})
      apply(data)
      if (stars && group === b.id && !data.bots.find((item) => item.id === b.id)?.favorite) select('')
    })
  }
  function remove(what: 'rooms' | 'bots', key: string) {
    const target = what === 'rooms' ? rooms.find((r) => r.id === key) : work
    if (!target || target.id !== key) return
    const msg =
      'count' in target
        ? '채팅방 「' +
          target.title +
          '」의 문답 ' +
          Math.floor(target.count / 2) +
          '쌍과 기억·관계, 영수증을 삭제할까요?'
        : '작품 「' +
          target.title +
          '」과 편집 이력을 삭제할까요?\n마지막 수정 ' +
          new Date(target.updated).toLocaleString('ko-KR')
    if (!confirm(msg + '\n삭제 후 복구할 수 없습니다.')) return
    run(async () => {
      try {
        apply(await request<State>(what + '/' + key + '/delete?view=cards', { baseUpdated: target.updated }))
        if (what === 'bots' && group === key) select('')
      } catch (err) {
        if (err instanceof ConflictError) {
          show(undefined)
          run(refresh)
        }
        throw err
      }
    })
  }
  function edit(b: Bot | CardSummary, cast = false) {
    show(undefined)
    opened.current = 'prompt' in b ? b : undefined
    navigate('edit/' + b.id + (cast ? '/cast' : ''))
  }
  const returning = resources && isRoom(conversation.current)
  const lock = !remote && security.status.mode === 'password' && !security.status.demo && (
    <button
      type="button"
      className="icon secure-lock"
      title="지금 잠금"
      aria-label="지금 잠금"
      disabled={security.busy || editorState.busy || savingSettings || savingChat}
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
              disabled={editorState.busy || !editorBot || deletedWork}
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
            ) : configuring || usage ? (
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
            {configuring || usage ? (
              <b className="top-title">{usage ? '사용 통계' : '전체 설정'}</b>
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
                  placeholder="작품, 인물, 태그, 방 이름, 최근 메시지 일부"
                  title="최근 메시지는 미리보기 첫 160자까지 검색합니다. 전체 기록은 방 안의 돋보기에서 찾아보세요."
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
          openUsage={() => navigate('usage')}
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
        {usage ? (
          <UsagePage initialBot={id} revision={completed} library={library} />
        ) : page === 'actors' ? (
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
          loadingWork ||
          (editorBot ? (
            <BotEditor
              key={editorBot.id}
              ref={editorRef}
              bot={editorBot}
              deleted={deletedWork}
              settings={settings}
              initialCast={mode === 'cast'}
              onState={onEditor}
              onSave={async (b, baseUpdated) => {
                const result = await request<State>('bots?view=cards', { ...b, baseUpdated }).catch((err) => {
                  run(refresh)
                  throw err
                })
                const saved = result.bots.find((item) => item.id === b.id)
                if (!saved || !('prompt' in saved)) throw Error('저장한 작품을 확인할 수 없습니다.')
                apply(result)
                if (!bot) {
                  select('')
                  setLibraryTab('works')
                  listPosition.current.works = 0
                  setQuery('')
                  filter(false)
                }
                return saved
              }}
            />
          ) : (
            <div className="empty">
              편집할 작품을 찾을 수 없습니다. <button onClick={homePage}>대화 목록으로</button>
            </div>
          ))
        ) : configuring ? (
          <SettingsPanel
            library={library}
            onSave={update}
            tab={tab}
            onDirty={setSettingsDirty}
            onSaving={setSavingSettings}
            pending={pending.length > 0}
            initialProvider={quickProviders.find((p) => p.id === mode)?.id}
            onTabChange={openSettings}
          />
        ) : chatMode ? (
          loadingWork ||
          (room && bot ? (
            <Chat
              key={room.id}
              pendingJobs={pending.length}
              remote={remote}
              onDirty={setSettingsDirty}
              onSaving={setSavingChat}
              room={room}
              bot={bot}
              library={library}
              change={(r, localUpdate) => {
                setRoom((old) => (old?.id === r.id && old.updated <= r.updated ? r : old))
                // The completed job feed already refreshes the library once.
                if (localUpdate === 'job') return
                if (localUpdate === 'prefs') {
                  const last = lastPreview(
                    r.messages.at(-1)?.content ?? '',
                    { title: bot.title, userName: r.prefs.userName },
                    r.count === 1 ? r.openingNames : undefined,
                  )
                  setLibrary(
                    (old) =>
                      old && {
                        ...old,
                        rooms: old.rooms
                          .map((item) =>
                            item.id === r.id && item.updated <= r.updated
                              ? { ...item, title: r.title, updated: r.updated, last }
                              : item,
                          )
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
              {roomError ? (
                <div className="stack room-load-error" role="alert">
                  <strong>대화를 불러오지 못했습니다.</strong>
                  <span>{roomError}</span>
                  <div className="row">
                    <button className="primary" onClick={() => retryRoom((value) => value + 1)}>
                      다시 시도
                    </button>
                    <button className="secondary" onClick={homePage}>
                      대화 목록으로
                    </button>
                  </div>
                </div>
              ) : room && !card ? (
                <button onClick={homePage}>대화 목록으로</button>
              ) : (
                <LoaderCircle size={22} />
              )}
            </div>
          ))
        ) : (
          <Library
            saveSettings={update}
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
      {detailCard && (
        <Modal title={detailCard.title} width={720} close={() => show(undefined)}>
          {loadingDetail ||
            (work && (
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
            ))}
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
      {!error && refreshError}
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
