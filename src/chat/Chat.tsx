import { useState, useEffect, useRef, useLayoutEffect, useMemo } from 'react'
import { ArrowDown, ArrowUp, BookOpen, BookUser, Users, X } from 'lucide-react'
import {
  completedTurns,
  type Bot,
  type Card,
  type Catalog,
  type Prefs,
  type Room,
  type Settings,
  type Turn,
  type TurnRecallMode,
} from '../../shared/types.ts'
import { SceneStrip } from './session/SceneOverview.tsx'
import { readingStyle } from '../../shared/chat/reading.ts'
import { StreamImageContext, useStreamImages } from '../shared/ui/streamImages.ts'
import { runsLocally } from '../../shared/models/modelRoutes.ts'
import { TurnMenu } from './messages/TurnMenu.tsx'
import { TurnSearch } from './messages/TurnSearch.tsx'
import { Composer, useChatInput } from './Composer.tsx'
import { RoomCast } from './session/RoomCast.tsx'
import { RoomActorDialog } from '../vault/characters/ActorPicker.tsx'
import { combinedBot, forRoom, toggleCast } from '../../shared/characters/cast.ts'
import { ContextPreview } from './context/ContextPreview.tsx'
import { HistoryWarning, RetryPanel } from './messages/RetryPanel.tsx'
import { TokenReceipts } from './context/TokenReceipts.tsx'
import { DeletedNotice, DeletePair } from './messages/DeletePair.tsx'
import {
  request,
  errorText,
  ConflictError,
  HistoryShortfallError,
  PinShortfallError,
} from '../shared/api/api.ts'
import { RichText } from '../shared/ui/RichText.tsx'
import { WidgetChat } from '../widgets/ReactWidget.tsx'
import { MemoryPanel } from './memory/MemoryPanel.tsx'
import { SessionPanel } from './session/SessionPanel.tsx'
import { RoomNameEditor } from './session/RoomNameEditor.tsx'
import { SessionExport } from './export/SessionExport.tsx'
import { Modal } from '../shared/ui/Modal.tsx'
import { ChatHeader } from './ChatHeader.tsx'
import {
  setOnceRecall,
  stopJob,
  submitJob,
  useJobResult,
  useOnceRecall,
  useRetryDraft,
  useRoomJob,
} from '../app/jobs.tsx'
import { ChatStatus, chatProgress } from './ChatStatus.tsx'
import { DraftAnswer, MessageList, useMessageActions } from './messages/MessageList.tsx'
import { MessageEditor } from './messages/MessageEditor.tsx'
import { useIllustrations } from './messages/SceneImage.tsx'
import { PeopleManager, type PeopleEntry, type AppearanceState } from './messages/Appearances.tsx'
import { editPosition } from './messages/readingPosition.ts'
import { useFullTranscript, useTranscriptData } from './messages/useTranscriptData.ts'
import { useTranscriptScroll } from './messages/useTranscriptScroll.ts'
import { useSessionDrawer } from './session/useSessionDrawer.ts'
import type { Panel } from './session/sessionTypes.ts'

type Props = {
  pendingJobs?: number
  remote?: boolean
  room: Room
  bot: Card
  library: Catalog
  onDirty?: (dirty: boolean) => void
  onSaving?: (saving: boolean) => void
  change: (room: Room, localUpdate?: 'prefs' | 'job') => void
  showSettings: () => void
  saveSettings: (settings: Settings) => Promise<void>
  edit: () => void
  editCast: () => void
  list: () => void
  branch: (room: Room) => void
}

// Guidance belongs to the scene, but isn't a synthetic turn for the model.
// Keep its widget mounted when a user-first room goes from empty to streaming.
export function RoomIntro({ bot, first }: { bot: Bot; first?: Turn['role'] }) {
  if (first === 'assistant') return null
  if (bot.components.some((c) => c.name === 'Guidance'))
    return (
      <section aria-label="작품 시작 안내">
        <RichText content="<Guidance />" bot={bot} />
      </section>
    )
  if (first) return null
  return (
    <div className="chat-intro">
      <h2>{bot.title}</h2>
      <p>{bot.description}</p>
      <span className="hint">맡고 싶은 역할과 시작할 상황을 입력해 첫 장면을 열어 보세요.</span>
    </div>
  )
}

export function Chat({
  pendingJobs,
  remote,
  room: source,
  bot,
  library,
  onDirty,
  onSaving,
  change,
  showSettings,
  saveSettings,
  edit,
  editCast,
  list,
  branch,
}: Props) {
  const data = useTranscriptData(source)
  const { room } = data
  const { prefs, messages } = room
  const turns = useMemo(() => completedTurns(messages), [messages])
  const combined = useMemo(() => combinedBot(bot, prefs), [bot, prefs])
  const [pendingCast, setPendingCast] = useState<string[]>()
  const [savingGuest, setSavingGuest] = useState(false)
  const [castError, setCastError] = useState('')
  const visibleCast = combined.characters.filter((person) => person.enabled !== false)
  const off = new Set(pendingCast ?? prefs.disabledCharacterIds)
  const onCount = visibleCast.filter((person) => !off.has(person.id)).length
  const { settings } = library
  const sceneLab = !!settings.labs?.illustrations
  const [appearanceState, setAppearanceState] = useState<AppearanceState>('clean')
  const [people, showPeople] = useState<PeopleEntry>()
  const [actorDialog, showActor] = useState<{ guestId?: string }>()
  const illustrations = useIllustrations(
    room,
    sceneLab && !!prefs.illustrations,
    settings,
    remote,
    showPeople,
  )
  const [switching, switchingScene] = useState(false)
  const model = settings.chat.model
  const path = 'rooms/' + room.id
  const savingCast = !!pendingCast || savingGuest
  const [renaming, setRenaming] = useState(false)
  const [exportFormat, setExportFormat] = useState<'pdf' | 'epub'>()
  const renameButton = useRef<HTMLButtonElement>(null)
  const drawer = useSessionDrawer(savingCast, combined)
  const { full, panel, tab, docked, closeDrawer, toggleFocus } = drawer
  const [memory, manage] = useState<'memory' | 'relations'>()
  const [memoryState, setMemoryState] = useState<'clean' | 'dirty' | 'busy'>('clean')
  const [editDirty, setEditDirty] = useState(false)
  const [editSaving, setEditSaving] = useState(false)
  function closeMemory() {
    if (savingRule || memoryState === 'busy') return
    if (memoryState === 'dirty' && !confirm('저장하지 않은 기억이나 관계 변경을 버릴까요?')) return
    manage(undefined)
  }
  const [savingRule, setSavingRule] = useState(false)
  const once = useOnceRecall(room)
  const [context, inspect] = useState<boolean | 'retry'>(false)
  const actions = useMessageActions()
  const { receipt, more, menu, deleting, editing } = actions
  useLayoutEffect(() => {
    onDirty?.(
      drawer.hasDraft || renaming || editDirty || memoryState !== 'clean' || appearanceState !== 'clean',
    )
  }, [onDirty, drawer.hasDraft, renaming, editDirty, memoryState, appearanceState])
  useLayoutEffect(() => {
    onSaving?.(
      switching ||
        editSaving ||
        memoryState === 'busy' ||
        drawer.panelState === 'busy' ||
        appearanceState === 'busy',
    )
    return () => onSaving?.(false)
  }, [switching, editSaving, memoryState, drawer.panelState, onSaving, appearanceState])
  const job = useRoomJob(room.id)
  const streamImages = useStreamImages(room.id, prefs.externalImages !== false, job)
  const composer = useChatInput(room)
  const { input, recovery, set, area, popup, pop, error, warn } = composer
  const [sending, setSending] = useState(false)
  const retryInput = useRetryDraft(room)
  const [shortfall, confirmShortfall] = useState<{
    tokens: number
    retry: boolean
    updated: number
    model: string
  }>()
  const keepHistory = useRef(false)
  const result = useJobResult(job, (value) => change(value, 'job'), keepHistory)
  const [dismissed, dismiss] = useState('')
  const progress = chatProgress(room, job, result, sending, dismissed)
  const { activeJob, generating, draft } = progress
  const working = generating || savingCast || savingRule || switching
  const busy = working || drawer.hasDraft || renaming
  useEffect(() => {
    if (more && (more.updated !== room.updated || busy || editing)) menu(undefined)
  }, [more, room.updated, busy, editing])
  const submitted = useRef(false)
  const external = !runsLocally(settings.chat)
  const {
    search,
    setSearch,
    setMatch,
    setJump,
    highlight,
    log,
    bottom,
    away,
    headersHidden,
    scroll,
    onScroll,
    first,
    canGoUp,
    atLatest,
    extend,
    loading,
    loadError,
    editLocation,
  } = useTranscriptScroll(data, !!editing, draft, remote)
  const needHistory = !!(search || memory || exportFormat)
  const pending = useFullTranscript(!!room.partial && needHistory, data.loadAll)
  useLayoutEffect(() => {
    keepHistory.current = needHistory || !atLatest || !bottom.current
  })
  const pendingTranscript = room.partial && needHistory && (
    <div className="transcript-page" role={pending.error ? 'alert' : 'status'}>
      {pending.error || '전체 대화를 불러오는 중…'}
      {pending.error && (
        <button className="secondary" onClick={pending.retry}>
          다시 시도
        </button>
      )}
      {search && (
        <button className="icon" aria-label="검색 닫기" onClick={() => setSearch(undefined)}>
          <X size={16} />
        </button>
      )}
    </div>
  )
  function jumpToTurn(index: number) {
    bottom.current = false
    setSearch(undefined)
    menu(undefined)
    manage(undefined)
    if (!docked) panel(undefined)
    setJump({ index })
  }
  async function updateTurnRecall(answerId: string, mode: TurnRecallMode | 'auto') {
    if (busy || editing || submitted.current) throw Error('현재 작업을 마친 후 다시 시도하세요.')
    setSavingRule(true)
    try {
      await update('turn-recall', { answerId, mode, baseUpdated: room.updated })
      if (once.ids.includes(answerId))
        setOnceRecall(
          room,
          once.ids.filter((id) => id !== answerId),
        )
    } finally {
      setSavingRule(false)
    }
  }
  useEffect(() => {
    function close(e: KeyboardEvent) {
      if (
        e.key !== 'Escape' ||
        renaming ||
        e.isComposing ||
        document.querySelector('dialog[open], [popover]:popover-open, .mobile-shade')
      )
        return
      if (popup || more !== undefined) {
        pop(undefined)
        menu(undefined)
      } else if (tab && !docked) closeDrawer()
      else if (search) setSearch(undefined)
      else if (tab) closeDrawer()
      else if (full) toggleFocus()
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [tab, popup, more, search, drawer.panelState, savingCast, full, drawer.wide, drawer.pinned, renaming])
  async function update(endpoint: string, body: unknown) {
    change(await request<Room>(path + '/' + endpoint, body))
  }
  async function savePrefs(
    { guestImages, guestCharacters, disabledCharacterIds, ...prefs }: Prefs,
    title: string,
    baseUpdated: number,
  ) {
    const scope = room.partial ? '' : '&chunks=all'
    const changes = await request<Pick<Room, 'prefs' | 'title' | 'updated' | 'chunks'>>(
      path + '/prefs?view=changes' + scope,
      {
        prefs,
        title,
        baseUpdated,
      },
    )
    change({ ...room, ...changes }, 'prefs')
  }
  async function branchHere(index: number) {
    const answerId = room.messageIds?.[index]
    try {
      branch(await request<Room>(path + '/branch', { count: index + 1, baseUpdated: room.updated, answerId }))
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e
      // Keep the composer mounted and never retry a branch without another selection.
      const latest = await request<Room>(path)
      change(latest)
      const target = answerId && latest.messageIds?.indexOf(answerId)
      if (typeof target === 'number' && target >= 0) jumpToTurn(target)
      warn('대화가 변경되어 분기하지 않았습니다. 최신 답변을 확인한 뒤 다시 선택하세요.')
    }
  }
  function deleted(saved: Room) {
    actions.confirmPair(undefined)
    actions.copy(-1)
    warn('')
    actions.setDeletedAt(saved.updated)
    bottom.current = true
    change(saved)
    requestAnimationFrame(() => {
      const target = log.current?.querySelector<HTMLElement>('#turn-' + (saved.count - 1))
      if (!target) return area.current?.focus()
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'end' })
    })
  }
  async function togglePeople(ids: string[], enabled: boolean) {
    if (busy || editing || submitted.current) return
    setCastError('')
    setPendingCast(toggleCast(combined.characters, prefs.disabledCharacterIds, ids, enabled))
    try {
      const { updated, disabledCharacterIds } = await request<{
        updated: number
        disabledCharacterIds: string[]
      }>(path + '/cast', { ids, enabled, baseUpdated: room.updated })
      change({ ...room, updated, prefs: { ...prefs, disabledCharacterIds } }, 'prefs')
    } catch (e) {
      setCastError(errorText(e))
    } finally {
      setPendingCast(undefined)
    }
  }
  const inspectPerson = (subject?: string) => showPeople({ subject })
  const castPanel = (
    <>
      <div className="room-actors">
        <button
          className="secondary"
          type="button"
          disabled={busy || !!editing}
          onClick={() => inspectPerson()}
        >
          <Users size={15} /> 전체 인물 보기
        </button>
        <button
          className="secondary"
          type="button"
          disabled={busy || !!editing}
          onClick={() => showActor({})}
        >
          <BookUser size={15} />
          보관함에서 추가
        </button>
      </div>
      <RoomCast
        inspect={inspectPerson}
        characters={combined.characters}
        lore={combined.lore}
        userName={prefs.userName}
        guests={prefs.guestCharacters}
        disabledIds={pendingCast ?? prefs.disabledCharacterIds}
        locked={busy || !!editing}
        saving={savingCast}
        error={castError}
        edit={editCast}
        toggle={togglePeople}
      />
    </>
  )
  function run(fn: () => Promise<void>) {
    warn('')
    fn().catch((e) => warn(errorText(e)))
  }

  function open(which: Panel) {
    pop(undefined)
    warn('')
    if (which === 'settings') showSettings()
    if (which === 'memory' || which === 'relations') {
      // A "save and open" link still sees the previous render's drawer draft.
      if (working || editing) {
        warn('진행 중인 작업이나 수정을 마친 뒤 다시 열어 주세요.')
        return
      }
      manage(which)
    }
    if (which === 'rooms') list()
    if (which === 'pdf' || which === 'epub') setExportFormat(which)
    if (which === 'context') inspect(true)
  }
  function sendWidget(text: string) {
    if (busy || submitted.current || editing) {
      warn('답변 생성과 메시지 수정을 마친 뒤 다시 시도하세요.')
      return
    }
    if (input.trim()) {
      set(input + '\n\n' + text)
      area.current?.focus()
      return
    }
    void send(false, text)
  }
  async function send(retry = false, message = input, allowNoHistory = false) {
    if (retry && retryInput.guidance === undefined) return
    if (busy || submitted.current || editing || (!retry && !message.trim())) return
    if (!model) {
      if (!retry) set(message)
      showSettings()
      return
    }
    submitted.current = true
    setSending(true)
    warn('')
    pop(undefined)
    menu(undefined)
    scroll()
    try {
      await submitJob(room, retry ? 'retry' : 'send', retry ? '' : message, {
        retryGuidance: retry ? retryInput.guidance : undefined,
        allowNoHistory,
      })
    } catch (e) {
      if (e instanceof HistoryShortfallError && !allowNoHistory) {
        confirmShortfall({ tokens: e.historyShortfall, retry, updated: room.updated, model })
      } else if (e instanceof PinShortfallError) {
        warn(e)
      } else {
        warn(errorText(e))
      }
    } finally {
      submitted.current = false
      setSending(false)
    }
  }
  return (
    <div
      className={'chat ' + (full ? 'focused' : '') + (docked && tab ? ' with-drawer' : '')}
      data-hide-headers={(!renaming && !tab && headersHidden) || undefined}
    >
      {people && (
        <PeopleManager
          key={room.id}
          entry={people}
          room={room}
          bot={combined}
          remote={!!remote}
          illustrations={!!illustrations && !remote}
          scene={illustrations?.scene ?? ''}
          positive={illustrations?.config?.positive ?? ''}
          locked={busy || !!editing}
          onState={setAppearanceState}
          toggle={togglePeople}
          castError={castError}
          editWork={editCast}
          editGuest={(id) => showActor({ guestId: id })}
          addGuest={() => showActor({})}
          editPersona={() => panel('persona')}
          openGraph={() => open('relations')}
          change={change}
          close={() => showPeople(undefined)}
        />
      )}
      {actorDialog && (
        <RoomActorDialog
          bot={bot}
          room={room}
          guestId={actorDialog.guestId}
          close={() => showActor(undefined)}
          locked={busy || !!editing}
          save={async (patch) => {
            if (busy || editing || submitted.current) throw Error('현재 작업을 마친 후 다시 시도하세요.')
            setCastError('')
            setSavingGuest(true)
            try {
              await update('guests', { ...patch, baseUpdated: room.updated })
            } finally {
              setSavingGuest(false)
            }
          }}
        />
      )}
      <div className="reading" inert={!!tab && !docked}>
        {renaming ? (
          <RoomNameEditor
            room={room}
            locked={working || drawer.hasDraft || !!editing}
            save={(title, baseUpdated) => savePrefs(prefs, title, baseUpdated)}
            close={() => {
              setRenaming(false)
              requestAnimationFrame(() => renameButton.current?.focus({ preventScroll: true }))
            }}
          />
        ) : (
          <ChatHeader
            illustrations={
              sceneLab
                ? {
                    enabled: !!prefs.illustrations,
                    toggle: () =>
                      run(async () => {
                        switchingScene(true)
                        try {
                          await savePrefs(
                            { ...prefs, illustrations: !prefs.illustrations },
                            room.title,
                            room.updated,
                          )
                        } finally {
                          switchingScene(false)
                        }
                      }),
                  }
                : undefined
            }
            turns={turns}
            pendingJobs={pendingJobs}
            title={room.title}
            renameButton={renameButton}
            rename={() => setRenaming(true)}
            drawer={drawer}
            cast={{ onCount, total: visibleCast.length, open: () => inspectPerson() }}
            locked={busy || !!editing}
            searching={!!search}
            toggleSearch={() => setSearch(search ? undefined : 'find')}
            open={open}
            showReceipt={() => panel('receipts')}
          />
        )}
        {search &&
          (pendingTranscript || (
            <TurnSearch
              key={search}
              room={room}
              workTitle={combined.title}
              external={external}
              start={search}
              disabled={busy || !!editing}
              onceIds={once.ids}
              onOnce={(ids) => setOnceRecall(room, ids)}
              onTurnRecall={updateTurnRecall}
              onJump={jumpToTurn}
              onMatch={setMatch}
              onClose={() => setSearch(undefined)}
            />
          ))}
        <div className="scroll" ref={log} onScroll={onScroll} inert={renaming}>
          <StreamImageContext.Provider value={streamImages}>
            <div
              className="transcript"
              style={{ fontSize: prefs.fontSize, lineHeight: prefs.lineHeight, ...readingStyle(prefs) }}
            >
              {!docked && !full && <SceneStrip room={room} bot={combined} show={() => panel('scene')} />}
              {highlight.start === 0 ? (
                <div className="opening">
                  <span>첫 장면</span>
                </div>
              ) : (
                <button className="transcript-page secondary" disabled={loading} onClick={() => extend(true)}>
                  {loading ? '불러오는 중…' : '이전 대화 불러오기'}
                </button>
              )}
              <WidgetChat.Provider value={{ user: prefs.userName, send: sendWidget }}>
                {highlight.start === 0 && <RoomIntro bot={combined} first={progress.rendered[0]?.role} />}
                {illustrations?.error && (
                  <div className="error" role="alert">
                    {illustrations.error} <button onClick={illustrations.refresh}>그림 다시 불러오기</button>
                  </div>
                )}
                <MessageList
                  illustrations={illustrations}
                  room={room}
                  bot={combined}
                  progress={progress}
                  busy={busy}
                  actions={actions}
                  highlight={highlight}
                  retryInput={retryInput}
                  onceIds={once.ids}
                  clearRule={(answerId) => run(() => updateTurnRecall(answerId, 'auto'))}
                  closePopup={() => pop(undefined)}
                />
              </WidgetChat.Provider>
              {atLatest && retryInput.guidance !== undefined && !activeJob && !result.pending && !editing && (
                <RetryPanel
                  room={room}
                  settings={settings}
                  guidance={retryInput.guidance}
                  edit={retryInput.edit}
                  disabled={busy}
                  openSettings={model ? () => panel('output') : showSettings}
                  preview={() => inspect('retry')}
                  send={() => send(true)}
                />
              )}
              {atLatest ? (
                <DraftAnswer progress={progress} bot={combined} assets={bot.assets} prefs={prefs} />
              ) : (
                <button
                  className="transcript-page secondary"
                  disabled={loading}
                  onClick={() => extend(false)}
                >
                  {loading ? '불러오는 중…' : '다음 대화 불러오기'}
                </button>
              )}
            </div>
          </StreamImageContext.Provider>
        </div>
        <div className="composer-wrap" inert={renaming}>
          {loadError && (
            <div className="error" role="alert">
              {loadError}
            </div>
          )}
          {actions.deletedAt === room.updated && !generating && (
            <DeletedNotice
              room={room}
              open={() => open('memory')}
              close={() => actions.setDeletedAt(undefined)}
              locked={busy || !!editing}
            />
          )}
          {canGoUp && (
            <button className="down to-first" title="맨 위로" aria-label="맨 위로" onClick={first}>
              <ArrowUp size={17} />
            </button>
          )}
          {away && (
            <button className="down" title="최신으로" onClick={scroll}>
              <ArrowDown size={17} />
            </button>
          )}
          <ChatStatus
            room={room}
            progress={progress}
            error={error}
            locked={busy || !!editing}
            panel={panel}
            retrySummary={() => run(() => submitJob(room, 'summary'))}
            close={() => {
              warn('')
              dismiss(job?.id ?? '')
            }}
          />
          {recovery && (
            <div className="error" role="alert">
              이전 메시지의 저장 여부를 확인하지 못했습니다. 대화를 확인한 뒤 초안을 복구할지 선택하세요.
              <div className="row pin-recovery">
                <button onClick={() => recovery(true)}>초안 복구</button>
                <button onClick={() => recovery(false)}>초안 버리기</button>
              </div>
            </div>
          )}
          {!!once.ids.length && (
            <div className="once-recall row" role="group" aria-label="이번 응답에 포함할 대화">
              <button disabled={busy || !!editing} onClick={() => setSearch('once')} title="선택 변경">
                <BookOpen size={14} />
                <span>이번 응답만 · {once.turns.map((n) => n + '턴').join(', ')}</span>
              </button>
              <button
                className="icon"
                title="이번 응답 선택 모두 해제"
                aria-label="이번 응답 선택 모두 해제"
                disabled={busy}
                onClick={() => setOnceRecall(room, [])}
              >
                <X size={15} />
              </button>
            </div>
          )}
          <Composer
            remote={remote}
            room={room}
            editWork={edit}
            draft={composer}
            drawer={drawer}
            settings={settings}
            saveSettings={saveSettings}
            progress={progress}
            busy={busy}
            editing={!!editing}
            send={() => send()}
            stop={(activeJob) =>
              run(async () => {
                await stopJob(activeJob)
              })
            }
            open={open}
          />
        </div>
      </div>
      {tab && (
        <>
          {!docked && (
            <button
              className="dismiss session-shade"
              tabIndex={-1}
              aria-label="설정 닫기"
              onClick={closeDrawer}
            />
          )}
          <div className="session-wrap" inert={renaming}>
            <SessionPanel
              bot={combined}
              room={room}
              settings={settings}
              active={tab}
              setActive={panel}
              cast={castPanel}
              canPin={drawer.canPin}
              pinned={docked}
              receiptKey={job?.id + ':' + job?.stage}
              showReceipt={() => actions.showReceipt(messages.findLastIndex((m) => m.role === 'assistant'))}
              onPin={drawer.pin}
              onState={drawer.setPanelState}
              locked={working || !!editing}
              pinnedTurns={{
                input,
                loadAll: data.loadAll,
                onJump: jumpToTurn,
                onUnpin: (id) => updateTurnRecall(id, 'auto'),
              }}
              onSave={savePrefs}
              onClose={closeDrawer}
              onSaved={() => {
                drawer.setPanelState('clean')
                if (!docked) panel(undefined)
              }}
              open={open}
            />
          </div>
        </>
      )}
      {editing && (
        <MessageEditor
          onDirty={setEditDirty}
          onSaving={setEditSaving}
          edit={editing}
          busy={busy}
          stale={editing.baseUpdated !== room.updated}
          save={async (content) => {
            const { pos, baseUpdated } = editing
            if (
              pos < (room.memoryPosition ?? room.processed) &&
              !confirm('이 메시지 이전의 기억으로 돌아갑니다. 기존 기억은 이력에 남습니다. 수정할까요?')
            )
              return false
            await update('edit', { pos, content, baseUpdated })
            return true
          }}
          close={(location) => {
            editLocation.current = location
            actions.modify(undefined)
          }}
        />
      )}
      {more && more.updated === room.updated && !busy && !editing && (
        <TurnMenu
          room={room}
          anchor={more}
          onceIds={once.ids}
          external={external}
          close={() => menu(undefined)}
          changeRule={(id, mode) => run(() => updateTurnRecall(id, mode))}
          changeOnce={(ids) => setOnceRecall(room, ids)}
          edit={() =>
            actions.modify({
              pos: more.index,
              content: messages[more.index].content,
              baseUpdated: room.updated,
              offset: more.offset ?? editPosition(more.index, messages[more.index].content),
            })
          }
          branch={() => run(() => branchHere(more.index))}
          copy={() =>
            run(async () => {
              await navigator.clipboard.writeText(messages[more.index].content)
              actions.copy(more.index)
              setTimeout(() => actions.copy(-1), 1600)
            })
          }
          remove={() => actions.confirmPair({ room, index: more.index })}
        />
      )}
      {exportFormat && (
        <Modal title="대화 내보내기" width={480} close={() => setExportFormat(undefined)}>
          {pendingTranscript || (
            <SessionExport
              room={room}
              bot={bot}
              workUpdated={bot.updated}
              initial={exportFormat}
              close={() => setExportFormat(undefined)}
            />
          )}
        </Modal>
      )}
      {memory && (
        <Modal title={memory === 'relations' ? '인물 관계도' : '기억 관리'} width={690} close={closeMemory}>
          {pendingTranscript || (
            <MemoryPanel
              onState={setMemoryState}
              onCancel={closeMemory}
              room={room}
              bot={forRoom(bot, prefs)}
              settings={settings}
              relationsOnly={memory === 'relations'}
              onSearch={() => {
                manage(undefined)
                if (!docked) panel(undefined)
                setSearch('list')
              }}
              locked={busy}
              onSave={(body) => update('memory', body)}
              onSummarize={async () => {
                await submitJob(room, 'summary')
                manage(undefined)
              }}
              onClose={() => manage(undefined)}
            />
          )}
        </Modal>
      )}
      {deleting && (
        <DeletePair
          selection={deleting}
          stale={deleting.room.updated !== room.updated}
          locked={busy || !!editing}
          close={() => {
            actions.confirmPair(undefined)
            requestAnimationFrame(() =>
              log.current
                ?.querySelector<HTMLElement>(`#turn-${deleting.index} button[title="더 보기"]`)
                ?.focus(),
            )
          }}
          done={deleted}
        />
      )}
      {receipt !== undefined && (
        <TokenReceipts
          key={room.id + (job?.stage ?? '')}
          roomId={room.id}
          botId={room.botId}
          position={receipt === 'room' ? undefined : receipt}
          messageId={receipt === 'room' ? undefined : room.messageIds?.[receipt]}
          close={() => actions.showReceipt(undefined)}
        />
      )}
      {shortfall && (
        <HistoryWarning
          tokens={shortfall.tokens}
          settings={settings}
          close={() => confirmShortfall(undefined)}
          openSettings={() => {
            confirmShortfall(undefined)
            panel('output')
          }}
          proceed={() => {
            confirmShortfall(undefined)
            if (room.updated !== shortfall.updated || model !== shortfall.model || busy || editing) {
              warn('대화나 모델이 변경되었습니다. 다시 확인한 뒤 보내세요.')
              return
            }
            void send(shortfall.retry, input, true)
          }}
        />
      )}
      {context && (
        <Modal title="컨텍스트 미리보기" width={760} close={() => inspect(false)}>
          <ContextPreview
            room={room}
            bot={combined}
            settings={settings}
            input={context === 'retry' ? '' : input}
            guidance={context === 'retry' ? retryInput.guidance : undefined}
          />
        </Modal>
      )}
    </div>
  )
}
