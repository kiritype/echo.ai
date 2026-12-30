import { readDevicePreference, saveDevicePreference } from '../shared/devicePreferences.ts'
import { t, locale } from '../i18n/index.ts'
import { useEffect, useRef, useState, useCallback } from 'react'
import {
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
} from 'lucide-react'
import type { Bot, CardSummary, Catalog as State, Room, Settings, RoomSelection } from '../../shared/types.ts'
import { useWork } from '../library/useWork.tsx'
import { lastPreview } from '../../shared/chat/preview.ts'
import { Library, Details } from '../library/Library.tsx'
import { RecentSessions } from './RecentSessions.tsx'
import { TranscriptSearch } from '../library/TranscriptSearch.tsx'
import { searchLimit } from '../../shared/chat/transcriptSearch.ts'
import { RouteLink } from '../shared/ui/RouteLink.tsx'
import { isRoom, readTarget } from '../chat/messages/messageLink.ts'
import { readChannel } from '../chat/messages/useReadAnswer.ts'
import type { LibraryTab } from '../library/libraryView.ts'
import { WorkTransfer } from '../library/WorkTransfer.tsx'
import { quickProviders } from '../settings/models/ProviderMark.tsx'
import { ConflictError, request, errorText } from '../shared/api/api.ts'
import { CostDisplayProvider } from '../shared/ui/CostDisplay.tsx'
import { Navigation, isResource, resolveHash } from './Navigation.tsx'
import { isSettingsTab, type SettingsLocation } from '../settings/SettingsNavigation.tsx'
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
import { latestRoom } from '../chat/roomDraft.ts'
import { RouterBalance, RouterBalanceProvider } from './RouterBalance.tsx'
import { roomSettings } from '../../shared/models/roomModels.ts'
import { running, jobLabel } from '../../shared/jobs.ts'
import { Modal } from '../shared/ui/Modal.tsx'
import { useSecurity } from '../settings/security/Security.tsx'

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
  const [resumeSettings, setResumeSettings] = useState(() => location.hash === '#settings')
  const path = useRef(route)
  const [drawer, toggle] = useState(false)
  const [dark, theme] = useState(() => readDevicePreference('echo-theme') === 'dark')
  const [detail, show] = useState<string>()
  const [transfer, setTransfer] = useState<Bot | 'import'>()
  const [choosing, choose] = useState<NewChat>()
  const [viewingJobs, showJobs] = useState(false)
  const [query, setQuery] = useState('')
  const [fullSearch, setFullSearch] = useState(false)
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
  const guard = useRef<'saving' | 'dirty' | ''>('')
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
  const tab = id === 'list' || isSettingsTab(id) ? id : 'models'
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
      ? 'saving'
      : dirty
        ? 'dirty'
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
    document.querySelector<HTMLElement>('#echo-navigation:popover-open')?.hidePopover()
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
    saveDevicePreference('echo-theme', dark ? 'dark' : 'light')
  }, [dark])
  useEffect(() => {
    run(refresh)
    const refreshSettings = () => run(refresh)
    const move = () => {
      const resume = location.hash === '#settings'
      const { path: next, dialog } = fromHash(remote)
      const previous = path.current
      if (location.hash && location.hash !== '#' + next) history.replaceState(null, '', '#' + next)
      if (next === previous && !dialog) return
      const withinSettings = previous.startsWith('settings/') && next.startsWith('settings/')
      if (!withinSettings && guard.current) {
        if (guard.current === 'saving' || !confirm(t('navigation.confirmDiscard'))) {
          history.replaceState(null, '', '#' + path.current)
          return
        }
      }
      if (next.startsWith('settings/')) setResumeSettings(resume)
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
    const channel = typeof BroadcastChannel !== 'undefined' && new BroadcastChannel(readChannel)
    if (channel) channel.onmessage = refreshSettings
    return () => {
      if (channel) channel.close()
      window.removeEventListener('hashchange', move)
      window.removeEventListener('beforeunload', leave)
      window.removeEventListener('keydown', keys)
      window.removeEventListener('echo-refresh-library', refreshSettings)
    }
  }, [refresh, remote])
  useEffect(() => {
    if (!isRoom(route)) return
    const controller = new AbortController()
    setRoomError('')
    readChatRoom(id)
      .then((data) => readTarget(data, route, controller.signal))
      .then((data) => {
        if (!controller.signal.aborted) {
          setRoom((old) => latestRoom(old, data))
          if (route.includes('/message/') && location.hash === '#' + route) {
            // A search hit is a one-time destination. Refresh and return links should open the room normally.
            path.current = 'chat/' + id
            history.replaceState(null, '', '#' + path.current)
          }
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setRoomError(errorText(e))
      })
    return () => {
      controller.abort()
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
        <p>{error || t('app.opening')}</p>
        {remote && error && (
          <button
            className="secondary"
            onClick={() => {
              report('')
              run(refresh)
            }}
          >
            {t('common.reload')}
          </button>
        )}
      </div>
    )
  const { bots, rooms, settings, settingsRevision } = library
  function chat(roomId: string) {
    navigate(chatMode && room?.id === roomId ? path.current : 'chat/' + roomId)
  }
  function homePage() {
    navigate('home')
  }
  function openSettings(section?: SettingsLocation) {
    navigate(section ? 'settings/' + section : 'settings')
  }
  function start(b?: Pick<Bot, 'id'>) {
    show(undefined)
    toggle(false)
    choose({ initial: b?.id, fixed: !!b })
  }
  async function createRoom(b: Bot, selection: RoomSelection) {
    if (settingsDirty) throw new Error(t('chat.saveBeforeStarting'))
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
    setFullSearch(false)
    chat(created.id)
    run(refresh)
  }
  async function imported(botId: string) {
    const data = await request<State>('library?view=cards')
    if (!data.bots.some((b) => b.id === botId)) throw new Error(t('library.missingImportedStory'))
    apply(data)
    setQuery('')
    setFullSearch(false)
    select('')
    setLibraryTab('works')
    listPosition.current.works = 0
    filter(false)
    show(botId)
  }
  async function update(next: Settings, baseRevision = settingsRevision) {
    if (!baseRevision) throw Error(t('app.settingsRevisionMissing'))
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
        ? t('library.confirmDeleteRoom', target.title, Math.floor(target.count / 2))
        : t('library.confirmDeleteStory', target.title, new Date(target.updated).toLocaleString(locale()))
    if (!confirm(msg + t('common.irreversibleDeleteSuffix'))) return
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
      title={t('app.lockNow')}
      aria-label={t('app.lockNow')}
      disabled={security.busy || editorState.busy || savingSettings || savingChat}
      onClick={() => {
        if ((dirty || chatMode) && !confirm(t('app.confirmLock'))) return
        run(() => security.change('lock'))
      }}
    >
      <LockKeyhole size={17} />
    </button>
  )
  const back = () => navigate(returnTo.current)
  const jobStatus = pending.length
    ? pending.length > 1
      ? t('app.inProgressPrefix') + pending.length
      : t(jobLabel(pending[0]))
    : !connected
      ? t('app.connecting')
      : t('app.activity')
  const compactChat = chatMode && !!room && !!bot
  const shell = (
    <div
      className={
        'shell workspace ' +
        (remote ? 'remote-session ' : '') +
        'collapsed ' +
        (chatMode ? 'chat-mode ' : '') +
        (editing ? 'editing ' : '') +
        (configuring ? 'configuring' : '')
      }
    >
      <header
        id="echo-navigation"
        className="top"
        popover={compactChat ? 'auto' : undefined}
        onToggle={(e) => toggle(e.currentTarget.matches(':popover-open'))}
        onClick={(e) => {
          if (compactChat && (e.target as Element).closest('button.job-pill')) e.currentTarget.hidePopover()
        }}
      >
        {editing ? (
          <>
            <RouteLink
              to={returnTo.current}
              className="secondary back-link"
              activate={back}
              title={t('navigation.return')}
            >
              <ArrowLeft size={17} />
              <span>{isRoom(returnTo.current) ? t('navigation.goToChat') : t('navigation.chatList')}</span>
            </RouteLink>
            <strong className="editor-title">
              {editorState.title || editorBot?.title || t('library.newStory')}
            </strong>
            <small className="wide">{t('library.editStory')}</small>
            <span className="spacer" />
            <RouterBalance />
            {!!pending.length && (
              <span className="job-pill running wide" role="status" title={jobStatus}>
                <Activity size={16} />
                <span>{jobStatus}</span>
              </span>
            )}
            <small className="edit-signal" role="status">
              {editorState.busy
                ? t('common.saving')
                : editorState.dirty
                  ? t('common.editing')
                  : bot
                    ? t('common.saved')
                    : ''}
            </small>
            {lock}
            <button
              className="primary save-work"
              disabled={editorState.busy || !editorBot || deletedWork}
              onClick={() => void editorRef.current?.save()}
            >
              <Check size={16} />
              {t('common.save')}
            </button>
          </>
        ) : (
          <>
            {configuring || usage ? (
              <RouteLink
                to={returnTo.current}
                className="icon"
                activate={back}
                title={t('navigation.return')}
              >
                <ArrowLeft size={19} />
              </RouteLink>
            ) : compactChat ? (
              <button
                className="icon"
                popoverTarget="echo-navigation"
                popoverTargetAction="hide"
                aria-label={t('navigation.closeSidebar')}
              >
                <X size={19} />
              </button>
            ) : null}
            <RouteLink to="home" className="brand" activate={homePage} title={t('navigation.chatList')}>
              <img src="/echo.svg" alt="" />
              <span>
                echo<span>.ai</span>
              </span>
            </RouteLink>
            {configuring || usage ? (
              <b className="top-title">{usage ? t('usage.title') : t('navigation.settings')}</b>
            ) : (
              <Navigation
                page={page}
                navigate={navigate}
                returning={returning}
                conversation={returning ? conversation.current : 'home'}
              />
            )}
            <span className="spacer" />
            {home && (
              <div className="search">
                <Search size={16} />
                <select
                  aria-label={t('nav.scope')}
                  value={fullSearch ? 'full' : 'quick'}
                  onChange={(e) => {
                    const full = e.target.value === 'full'
                    setFullSearch(full)
                    if (full) setQuery(query.slice(0, searchLimit))
                    search.current?.focus()
                  }}
                >
                  <option value="quick">{t('nav.quick')}</option>
                  <option value="full">{t('nav.full')}</option>
                </select>
                <input
                  ref={search}
                  type="search"
                  maxLength={fullSearch ? searchLimit : undefined}
                  autoComplete="off"
                  aria-label={fullSearch ? t('nav.full') : t('navigation.searchLibrary')}
                  placeholder={fullSearch ? t('nav.searchText') : t('navigation.searchPlaceholder')}
                  title={fullSearch ? t('nav.searchHint') : t('navigation.searchScope')}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    select('')
                  }}
                />
                <kbd>Ctrl K</kbd>
              </div>
            )}
            {!compactChat && <RouterBalance />}
            <button
              className={'job-pill ' + (pending.length ? 'running' : '')}
              title={pending.length || !connected ? t('app.activityPrefix') + jobStatus : jobStatus}
              aria-label={t('app.activity')}
              aria-haspopup="dialog"
              onClick={() => showJobs(true)}
            >
              <Activity size={17} />
              {(!!pending.length || !connected) && <span>{jobStatus}</span>}
            </button>
            {lock}
            <button
              className="icon theme"
              title={dark ? t('program.lightMode') : t('program.darkMode')}
              onClick={() => theme(!dark)}
            >
              {dark ? <Sun size={19} /> : <Moon size={17} />}
            </button>
            {!configuring && (
              <RouteLink
                to="settings"
                className="icon"
                title={t('navigation.settings')}
                activate={() => openSettings()}
              >
                <SettingsIcon size={19} />
              </RouteLink>
            )}
          </>
        )}
        <AppMenu
          openUsage={() => navigate('usage')}
          openSettings={() => openSettings('program')}
          logout={
            remote
              ? () => {
                  if (!security.busy && confirm(t('app.confirmLogout'))) run(() => security.change('logout'))
                }
              : undefined
          }
        />
        {compactChat && drawer && (
          <RecentSessions library={library} current={id} jobs={pending} chat={chat} />
        )}
      </header>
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
            paused={!!choosing}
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
                if (!saved || !('prompt' in saved)) throw Error(t('library.savedStoryMissing'))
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
              {t('library.editStoryMissing')}{' '}
              <RouteLink to="home" activate={homePage}>
                {t('navigation.backToChats')}
              </RouteLink>
            </div>
          ))
        ) : configuring ? (
          <SettingsPanel
            library={library}
            onSave={update}
            tab={tab}
            resume={resumeSettings}
            onDirty={setSettingsDirty}
            onSaving={setSavingSettings}
            pending={pending.length > 0}
            initialProvider={quickProviders.find((p) => p.id === mode)?.id}
            focusMemoryOutput={mode === 'memory-output'}
            onTabChange={openSettings}
          />
        ) : chatMode ? (
          loadingWork ||
          (room && bot ? (
            <Chat
              key={room.id}
              initialMessage={mode === 'message' ? Number(route.split('/')[3]) : undefined}
              memoryOutput={mode === 'memory-output'}
              pendingJobs={pending.length}
              remote={remote}
              onDirty={setSettingsDirty}
              onSaving={setSavingChat}
              room={room}
              bot={bot}
              library={library}
              change={(r, localUpdate) => {
                setRoom((old) => (old?.id === r.id ? latestRoom(old, r) : old))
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
              showSettings={openSettings}
              saveGlobalSettings={update}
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
                  <strong>{t('chat.loadFailed')}</strong>
                  <span>{roomError}</span>
                  <div className="row">
                    <button className="primary" onClick={() => retryRoom((value) => value + 1)}>
                      {t('common.retry')}
                    </button>
                    <RouteLink to="home" className="secondary" activate={homePage}>
                      {t('navigation.backToChats')}
                    </RouteLink>
                  </div>
                </div>
              ) : room && !card ? (
                <RouteLink to="home" activate={homePage}>
                  {t('navigation.backToChats')}
                </RouteLink>
              ) : (
                <LoaderCircle size={22} />
              )}
            </div>
          ))
        ) : fullSearch ? (
          <TranscriptSearch key={query.trim()} query={query.trim()} library={library} navigate={navigate} />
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
        <Modal title={t('app.activity')} width={720} close={() => showJobs(false)}>
          <JobList library={library} jobs={jobs} connected={connected} chat={chat} />
        </Modal>
      )}
      {choosing && (
        <Modal
          title={
            choosing.fixed
              ? t('chat.newChat') +
                ' · ' +
                (bots.find((b) => b.id === choosing.initial)?.title ?? t('library.storyUnavailable'))
              : t('chat.newChat')
          }
          width={1140}
          close={() => choose(undefined)}
        >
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
        <RouterBalanceProvider
          settings={chatMode && room ? roomSettings(settings, room.prefs) : settings}
          roomId={chatMode ? room?.id : undefined}
          revision={router}
        >
          {shell}
        </RouterBalanceProvider>
      </CostDisplayProvider>
    </LabProvider>
  )
}
