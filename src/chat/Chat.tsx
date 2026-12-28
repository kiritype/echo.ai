import { t, useLocale } from '../i18n/index.ts'
import { continueText } from './continuation.ts'
import { useState, useEffect, useRef, useLayoutEffect, useMemo } from 'react'
import { ArrowDown, ArrowUp, BookOpen, BookUser, Users, X } from 'lucide-react'
import {
  completedTurns,
  type Bot,
  type Card,
  type Catalog,
  type MemorySnapshot,
  type Prefs,
  type Room,
  type Turn,
  type TurnRecallMode,
} from '../../shared/types.ts'
import { SceneStrip } from './session/SceneOverview.tsx'
import { readingStyle } from '../../shared/chat/reading.ts'
import { StreamImageContext, useStreamImages } from '../shared/ui/streamImages.ts'
import { runsLocally } from '../../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomSettings } from '../../shared/models/roomModels.ts'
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
import { mergeGuests, mergeMemory, mergeSession, saveRoomEdit } from './roomDraft.ts'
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
import { VersionDialog } from './messages/AnswerVersions.tsx'
import { CharacterExclusions } from './messages/CharacterExclusions.tsx'
import { MessageEditor } from './messages/MessageEditor.tsx'
import { PeopleManager, type PeopleEntry, type PeopleState } from './messages/PeopleManager.tsx'
import { editPosition } from './messages/readingPosition.ts'
import { useFullTranscript, useTranscriptData } from './messages/useTranscriptData.ts'
import { useTranscriptScroll } from './messages/useTranscriptScroll.ts'
import { useReadAnswer } from './messages/useReadAnswer.ts'
import { useSessionDrawer } from './session/useSessionDrawer.ts'
import { settingsTarget, type Panel } from './session/sessionTypes.ts'

type Props = {
  pendingJobs?: number
  initialMessage?: number
  memoryOutput?: boolean
  remote?: boolean
  room: Room
  bot: Card
  library: Catalog
  onDirty?: (dirty: boolean) => void
  onSaving?: (saving: boolean) => void
  change: (room: Room, localUpdate?: 'prefs' | 'job') => void
  showSettings: (section: NonNullable<ReturnType<typeof settingsTarget>>) => void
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
      <section aria-label={t('chat.storyGuidance')}>
        <RichText content="<Guidance />" bot={bot} />
      </section>
    )
  if (first) return null
  return (
    <div className="chat-intro">
      <h2>{bot.title}</h2>
      <p>{bot.description}</p>
      <span className="hint">{t('chat.openingHint')}</span>
    </div>
  )
}

export function Chat({
  pendingJobs,
  initialMessage,
  memoryOutput,
  remote,
  room: source,
  bot,
  library,
  onDirty,
  onSaving,
  change,
  showSettings,
  edit,
  editCast,
  list,
  branch,
}: Props) {
  useLocale()
  const data = useTranscriptData(source, change)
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
  const settings = useMemo(() => roomSettings(library.settings, prefs), [library.settings, prefs])
  const [peopleState, setPeopleState] = useState<PeopleState>('clean')
  const [people, showPeople] = useState<PeopleEntry>()
  const [actorDialog, showActor] = useState<{ guestId?: string }>()
  const model = settings.chat.model
  const path = 'rooms/' + room.id
  const savingCast = !!pendingCast || savingGuest
  const [renaming, setRenaming] = useState(false)
  const [exportFormat, setExportFormat] = useState<'pdf' | 'epub'>()
  const renameButton = useRef<HTMLButtonElement>(null)
  const drawer = useSessionDrawer(savingCast, combined, memoryOutput)
  const { full, panel, tab, docked, closeDrawer, toggleFocus } = drawer
  const [memory, manage] = useState<'memory' | 'relations'>()
  const [memoryState, setMemoryState] = useState<'clean' | 'dirty' | 'busy'>('clean')
  const [editDirty, setEditDirty] = useState(false)
  const [editSaving, setEditSaving] = useState(false)
  function closeMemory() {
    if (savingRule || memoryState === 'busy') return
    if (memoryState === 'dirty' && !confirm(t('memory.confirmDiscard'))) return
    manage(undefined)
  }
  const [savingRule, setSavingRule] = useState(false)
  const once = useOnceRecall(room)
  const [context, inspect] = useState<boolean | 'retry'>(false)
  const actions = useMessageActions()
  const { receipt, more, menu, deleting, editing } = actions
  useLayoutEffect(() => {
    onDirty?.(drawer.hasDraft || renaming || editDirty || memoryState !== 'clean' || peopleState !== 'clean')
  }, [onDirty, drawer.hasDraft, renaming, editDirty, memoryState, peopleState])
  useLayoutEffect(() => {
    onSaving?.(editSaving || memoryState === 'busy' || drawer.panelState === 'busy' || peopleState === 'busy')
    return () => onSaving?.(false)
  }, [editSaving, memoryState, drawer.panelState, onSaving, peopleState])
  const job = useRoomJob(room.id)
  const streamImages = useStreamImages(room.id, prefs.externalImages !== false, job)
  const composer = useChatInput(room)
  const { input, recovery, set, area, popup, pop, error, warn } = composer
  const [sending, setSending] = useState(false)
  const retryInput = useRetryDraft(room)
  const [shortfall, confirmShortfall] = useState<{
    tokens: number
    retry: boolean
    message: string
    continuation?: string
    updated: number
    model: string
  }>()
  const keepHistory = useRef(false)
  const result = useJobResult(job, (value) => change(value, 'job'), keepHistory)
  const [dismissed, dismiss] = useState('')
  const progress = chatProgress(room, job, result, sending, dismissed)
  const { activeJob, generating, draft } = progress
  // Generation owns the transcript, not the room's settings or memory.
  const saving = savingCast || savingRule
  const toolsLocked = saving || drawer.hasDraft || renaming || !!editing
  const busy = generating || composer.pending || saving || drawer.hasDraft || renaming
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
  } = useTranscriptScroll(data, !!editing, draft, remote, initialMessage)
  // Closing a drawer uncovers the reply without moving it or firing a scroll event.
  const covered = !!tab && !docked
  useReadAnswer(log, room, atLatest && !covered && !renaming && !editing && !draft?.retry)
  const needHistory = !!(search || memory || exportFormat)
  const pending = useFullTranscript(!!room.partial && needHistory, data.loadAll)
  useLayoutEffect(() => {
    keepHistory.current = needHistory || !atLatest || !bottom.current
  })
  const pendingTranscript = room.partial && needHistory && (
    <div className="transcript-page" role={pending.error ? 'alert' : 'status'}>
      {pending.error || t('chat.loadingFullConversation')}
      {pending.error && (
        <button className="secondary" onClick={pending.retry}>
          {t('common.retry')}
        </button>
      )}
      {search && (
        <button className="icon" aria-label={t('chat.closeSearch')} onClick={() => setSearch(undefined)}>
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
    if (toolsLocked) throw Error(t('chat.waitForTask'))
    setSavingRule(true)
    try {
      await saveRoomEdit(
        room,
        { answerId, mode },
        (target) => update('turn-recall', { answerId, mode, baseUpdated: target.updated }),
        (fresh) => ({
          answerId,
          mode,
          conflict: fresh.turnRecall?.[answerId] !== room.turnRecall?.[answerId],
        }),
        refreshRoom,
      )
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
  async function refreshRoom() {
    const fresh = await request<Room>(path)
    change(fresh)
    return fresh
  }
  async function saveGuests(next: Bot, original: Prefs) {
    if (toolsLocked) throw Error(t('chat.waitForTask'))
    const people = new Set(bot.characters.map((c) => c.id))
    const images = new Set(bot.images.map((image) => image.id))
    const patch = {
      guestCharacters: next.characters.filter((c) => !people.has(c.id)),
      guestImages: next.images.filter((image) => !images.has(image.id)),
    }
    setCastError('')
    setSavingGuest(true)
    try {
      const rebase = (fresh: Room) => mergeGuests(original, patch, fresh.prefs)
      const current = rebase(room)
      if (current.conflict) throw Error(t('chat.personChanged'))
      await saveRoomEdit(
        room,
        current,
        (target, { guestCharacters, guestImages }) =>
          update('guests', { guestCharacters, guestImages, baseUpdated: target.updated }),
        rebase,
        refreshRoom,
      )
    } finally {
      setSavingGuest(false)
    }
  }
  async function savePrefs(prefs: Prefs, title: string, baseUpdated: number) {
    if (baseUpdated !== room.updated) throw Error(t('chat.settingsChanged'))
    const draft = { prefs, title }
    await saveRoomEdit(
      room,
      draft,
      async (target, next) => {
        const { guestImages, guestCharacters, disabledCharacterIds, ...editable } = next.prefs
        const scope = target === room && room.partial ? '' : '&chunks=all'
        const changes = await request<Pick<Room, 'prefs' | 'title' | 'updated' | 'chunks'>>(
          path + '/prefs?view=changes' + scope,
          { prefs: editable, title: next.title, baseUpdated: target.updated },
        )
        change({ ...target, ...changes }, 'prefs')
      },
      (fresh) => mergeSession(room, draft, fresh),
      refreshRoom,
    )
  }
  async function saveMemory(snapshot: MemorySnapshot, restore = false) {
    await saveRoomEdit(
      room,
      snapshot,
      (target, { memory, processed }) => update('memory', { memory, processed, baseUpdated: target.updated }),
      (fresh) => mergeMemory(room, snapshot, fresh, restore),
      refreshRoom,
    )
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
      warn(t('chat.branchOutdated'))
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
    if (toolsLocked) return
    setCastError('')
    setPendingCast(toggleCast(combined.characters, prefs.disabledCharacterIds, ids, enabled))
    try {
      await saveRoomEdit(
        room,
        { ids, enabled },
        async (target) => {
          const { updated, disabledCharacterIds } = await request<{
            updated: number
            disabledCharacterIds: string[]
          }>(path + '/cast', { ids, enabled, baseUpdated: target.updated })
          change({ ...target, updated, prefs: { ...target.prefs, disabledCharacterIds } }, 'prefs')
        },
        (fresh) => ({
          ids,
          enabled,
          conflict: ids.some(
            (id) =>
              !!fresh.prefs.disabledCharacterIds?.includes(id) !== !!prefs.disabledCharacterIds?.includes(id),
          ),
        }),
        refreshRoom,
      )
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
        <button className="secondary" type="button" disabled={toolsLocked} onClick={() => inspectPerson()}>
          <Users size={15} />
          {t('chat.showAllPeople')}
        </button>
        <button className="secondary" type="button" disabled={toolsLocked} onClick={() => showActor({})}>
          <BookUser size={15} />
          {t('library.addFromVault')}
        </button>
        <CharacterExclusions
          room={room}
          change={change}
          saving={peopleState === 'busy'}
          setSaving={(saving) => setPeopleState(saving ? 'busy' : 'clean')}
          disabled={toolsLocked}
        />
      </div>
      <RoomCast
        botId={room.botId}
        inspect={inspectPerson}
        characters={combined.characters}
        lore={combined.lore}
        userName={prefs.userName}
        guests={prefs.guestCharacters}
        disabledIds={pendingCast ?? prefs.disabledCharacterIds}
        locked={toolsLocked}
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
    const target = settingsTarget(which)
    if (target) showSettings(target)
    if (which === 'memory' || which === 'relations') {
      // A "save and open" link still sees the previous render's drawer draft.
      if (saving || editing) {
        warn(t('chat.waitToReopen'))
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
      warn(t('chat.waitForMessageEdit'))
      return
    }
    if (input.trim()) {
      set(input + '\n\n' + text)
      area.current?.focus()
      return
    }
    void send(false, text)
  }
  async function summarize() {
    if (busy || editing || submitted.current) return
    submitted.current = true
    setSending(true)
    try {
      await submitJob(room, 'summary')
    } finally {
      submitted.current = false
      setSending(false)
    }
  }
  async function send(retry = false, message = input, allowNoHistory = false, continuation = false) {
    if (retry && retryInput.guidance === undefined) return
    if (continuation && (input.trim() || composer.pending)) return
    if (busy || submitted.current || editing || (!retry && !message.trim())) return
    if (!model) {
      if (!retry && !continuation) set(message)
      panel('output')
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
        continuation,
      })
    } catch (e) {
      if (e instanceof HistoryShortfallError && !allowNoHistory) {
        confirmShortfall({
          tokens: e.historyShortfall,
          retry,
          message,
          continuation: continuation ? message : undefined,
          updated: room.updated,
          model,
        })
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
          locked={toolsLocked}
          refreshRoom={refreshRoom}
          onState={setPeopleState}
          toggle={togglePeople}
          castError={castError}
          editWork={editCast}
          editGuest={(id) => showActor({ guestId: id })}
          saveGuests={saveGuests}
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
          locked={toolsLocked}
          save={saveGuests}
        />
      )}
      <div className="reading" inert={covered}>
        {renaming ? (
          <RoomNameEditor
            room={room}
            locked={saving || drawer.hasDraft || !!editing}
            save={(title, baseUpdated) => savePrefs(prefs, title, baseUpdated)}
            close={() => {
              setRenaming(false)
              requestAnimationFrame(() => renameButton.current?.focus({ preventScroll: true }))
            }}
          />
        ) : (
          <ChatHeader
            turns={turns}
            pendingJobs={pendingJobs}
            title={room.title}
            renameButton={renameButton}
            rename={() => setRenaming(true)}
            drawer={drawer}
            cast={{ onCount, total: visibleCast.length, open: () => inspectPerson() }}
            locked={toolsLocked}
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
              disabled={toolsLocked}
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
                  <span>{t('common.openingScene')}</span>
                </div>
              ) : (
                <button className="transcript-page secondary" disabled={loading} onClick={() => extend(true)}>
                  {loading ? t('common.loading') : t('chat.loadEarlier')}
                </button>
              )}
              <WidgetChat.Provider value={{ user: prefs.userName, send: sendWidget }}>
                {highlight.start === 0 && <RoomIntro bot={combined} first={progress.rendered[0]?.role} />}
                <MessageList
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
                  openSettings={() => panel('output')}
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
                  {loading ? t('common.loading') : t('chat.loadLater')}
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
            <button
              className="down to-first"
              title={t('chat.scrollToTop')}
              aria-label={t('chat.scrollToTop')}
              onClick={first}
            >
              <ArrowUp size={17} />
            </button>
          )}
          {away && (
            <button className="down" title={t('chat.jumpToLatest')} onClick={scroll}>
              <ArrowDown size={17} />
            </button>
          )}
          <ChatStatus
            room={room}
            progress={progress}
            error={error}
            locked={busy || !!editing}
            panel={panel}
            retrySummary={() => run(summarize)}
            close={() => {
              warn('')
              dismiss(job?.id ?? '')
            }}
          />
          {recovery && (
            <div className="error" role="alert">
              {t('chat.draftRecoveryHint')}
              <div className="row pin-recovery">
                <button onClick={() => recovery(true)}>{t('chat.restoreDraft')}</button>
                <button onClick={() => recovery(false)}>{t('chat.discardDraft')}</button>
              </div>
            </div>
          )}
          {!!once.ids.length && (
            <div className="once-recall row" role="group" aria-label={t('chat.includedTurns')}>
              <button
                disabled={busy || !!editing}
                onClick={() => setSearch('once')}
                title={t('chat.changeSelection')}
              >
                <BookOpen size={14} />
                <span>
                  {t('chat.oncePrefix')}
                  {once.turns.map((n) => t('chat.turn', n)).join(', ')}
                </span>
              </button>
              <button
                className="icon"
                title={t('chat.clearOnceSelection')}
                aria-label={t('chat.clearOnceSelection')}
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
            saveSettings={(next) =>
              savePrefs({ ...prefs, models: defaultRoomModels(next) }, room.title, room.updated)
            }
            progress={progress}
            busy={busy}
            toolsLocked={toolsLocked}
            editing={!!editing}
            send={(continuation) =>
              send(false, continuation ? continueText(room.prefs) : input, false, continuation)
            }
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
              aria-label={t('chat.closeSettings')}
              onClick={closeDrawer}
            />
          )}
          <div className="session-wrap" inert={renaming}>
            <SessionPanel
              bot={combined}
              room={room}
              settings={library.settings}
              active={tab}
              setActive={panel}
              cast={castPanel}
              canPin={drawer.canPin}
              pinned={docked}
              receiptKey={job?.id + ':' + job?.stage}
              showReceipt={() => actions.showReceipt(messages.findLastIndex((m) => m.role === 'assistant'))}
              onPin={drawer.pin}
              onState={drawer.setPanelState}
              locked={saving || !!editing}
              generating={generating}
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
            if (pos < (room.memoryPosition ?? room.processed) && !confirm(t('chat.confirmEditRewind')))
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
        <Modal title={t('chat.exportConversation')} width={480} close={() => setExportFormat(undefined)}>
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
        <Modal
          title={memory === 'relations' ? t('relationship.personMap') : t('memory.manage')}
          width={690}
          close={closeMemory}
        >
          {pendingTranscript || (
            <MemoryPanel
              onState={setMemoryState}
              updateIssue={job?.memoryFailure && room.processed < room.count ? progress.issue : undefined}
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
              locked={toolsLocked}
              generating={generating}
              onSave={saveMemory}
              onSummarize={summarize}
              onClose={() => manage(undefined)}
            />
          )}
        </Modal>
      )}
      {actions.version && (
        <VersionDialog
          room={room}
          target={actions.version}
          locked={busy || !!editing}
          close={() => actions.previewVersion(undefined)}
          apply={(next) => {
            bottom.current = true
            change(next)
          }}
          branch={branch}
          refresh={refreshRoom}
        />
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
                ?.querySelector<HTMLElement>(`#turn-${deleting.index} button[data-action="more"]`)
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
          answerVersion={
            receipt === 'room' ? undefined : room.answerVersions?.[room.messageIds?.[receipt] ?? '']
          }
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
            if (
              room.updated !== shortfall.updated ||
              model !== shortfall.model ||
              busy ||
              editing ||
              (!shortfall.retry && !shortfall.continuation && input !== shortfall.message) ||
              (shortfall.continuation && input.trim())
            ) {
              warn(t('chat.requestChanged'))
              return
            }
            void send(shortfall.retry, shortfall.continuation ?? input, true, !!shortfall.continuation)
          }}
        />
      )}
      {context && (
        <Modal title={t('chat.contextPreview')} width={760} close={() => inspect(false)}>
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
