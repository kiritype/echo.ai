import { t, useLocale } from '../i18n/index.ts'
import { useState, useEffect, useRef, useLayoutEffect, useMemo } from 'react'
import { ArrowDown, ArrowUp, BookOpen, X } from 'lucide-react'
import {
  completedTurns,
  type Bot,
  type Card,
  type Catalog,
  type Room,
  type Settings,
  type Turn,
} from '../../shared/types.ts'
import { SceneStrip } from './session/SceneOverview.tsx'
import { readingStyle } from '../../shared/chat/reading.ts'
import { StreamImageContext, useStreamImages } from '../shared/ui/streamImages.ts'
import { runsLocally } from '../../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomSettings } from '../../shared/models/roomModels.ts'
import { TurnMenu } from './messages/TurnMenu.tsx'
import { TurnSearch } from './messages/TurnSearch.tsx'
import { Composer, useChatInput } from './Composer.tsx'
import { useCastEditor } from './session/useCastEditor.tsx'
import { combinedBot, forRoom } from '../../shared/characters/cast.ts'
import { useChatSubmission } from './useChatSubmission.tsx'
import { TokenReceipts } from './context/TokenReceipts.tsx'
import { DeletedNotice, DeletePair } from './messages/DeletePair.tsx'
import { request, errorText, ConflictError } from '../shared/api/api.ts'
import { RichText } from '../shared/ui/RichText.tsx'
import { WidgetChat } from '../widgets/ReactWidget.tsx'
import { MemoryPanel } from './memory/MemoryPanel.tsx'
import { useRoomMemory } from './memory/useRoomMemory.ts'
import { useRoomEdits } from './useRoomEdits.ts'
import { SessionPanel, type SessionState } from './session/SessionPanel.tsx'
import { labEnabled } from '../../labs/registry.ts'
import { ModelFavoritesDialog } from '../settings/models/ModelFavoritesDialog.tsx'
import { RoomNameEditor } from './session/RoomNameEditor.tsx'
import { SessionExport } from './export/SessionExport.tsx'
import { Modal } from '../shared/ui/Modal.tsx'
import { ChatHeader } from './ChatHeader.tsx'
import { ChatStatus } from './ChatStatus.tsx'
import { DraftAnswer, MessageList, useMessageActions } from './messages/MessageList.tsx'
import { useAnswerVersions } from './messages/AnswerVersions.tsx'
import { AnswerHistory } from './messages/AnswerHistory.tsx'
import { MessageEditor } from './messages/MessageEditor.tsx'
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
  saveGlobalSettings: (next: Settings, baseRevision?: string) => Promise<void>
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
export function RoomIntro({
  bot,
  first,
  showMessageImages,
}: {
  bot: Bot
  first?: Turn['role']
  showMessageImages?: boolean
}) {
  if (first === 'assistant') return null
  if (bot.components.some((c) => c.name === 'Guidance'))
    return (
      <section aria-label={t('chat.storyGuidance')}>
        <RichText content="<Guidance />" bot={bot} showMessageImages={showMessageImages} />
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
  saveGlobalSettings,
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
  const settings = useMemo(() => roomSettings(library.settings, prefs), [library.settings, prefs])
  const edits = useRoomEdits(room, change)
  const { path, update, savePrefs } = edits
  const savingCast = edits.writing === 'cast'
  const saving = !!edits.writing
  const [renaming, setRenaming] = useState(false)
  const [exportFormat, setExportFormat] = useState<'pdf' | 'epub'>()
  const renameButton = useRef<HTMLButtonElement>(null)
  const drawer = useSessionDrawer(
    savingCast,
    combined,
    memoryOutput,
    labEnabled(library.settings, 'sessionVariables', prefs),
  )
  const { full, panel, tab, docked, closeDrawer, toggleFocus } = drawer
  const [editDirty, setEditDirty] = useState(false)
  const [editSaving, setEditSaving] = useState(false)
  const [favoriteState, setFavoriteState] = useState<SessionState>()
  const manageFavorites = library.settingsRevision ? () => setFavoriteState('clean') : undefined
  const actions = useMessageActions()
  const { receipt, more, menu, deleting, editing } = actions
  // A live reply locks transcript writes but still allows room tools.
  const locked = saving || drawer.hasDraft || renaming
  const toolsLocked = locked || !!editing
  const memory = useRoomMemory(edits, toolsLocked)
  const { state: memoryState, once, updateTurnRecall } = memory
  const cast = useCastEditor({
    edits,
    bot,
    combined,
    toolsLocked,
    remote,
    editCast,
    editPersona: () => panel('persona'),
    openGraph: () => open('relations'),
  })
  const peopleState = cast.state
  useLayoutEffect(() => {
    onDirty?.(
      drawer.hasDraft ||
        renaming ||
        editDirty ||
        memoryState !== 'clean' ||
        peopleState !== 'clean' ||
        favoriteState === 'dirty',
    )
  }, [onDirty, drawer.hasDraft, renaming, editDirty, memoryState, peopleState, favoriteState])
  useLayoutEffect(() => {
    onSaving?.(
      editSaving ||
        memoryState === 'busy' ||
        drawer.panelState === 'busy' ||
        peopleState === 'busy' ||
        favoriteState === 'busy',
    )
    return () => onSaving?.(false)
  }, [editSaving, memoryState, drawer.panelState, onSaving, peopleState, favoriteState])
  const composer = useChatInput(room)
  const { input, recovery, area, popup, pop, error, warn } = composer
  const versions = useAnswerVersions(room, warn)
  const { view, history } = versions
  const keepHistory = useRef(false)
  const submission = useChatSubmission({
    room,
    bot: combined,
    settings,
    composer,
    versions,
    locked,
    editing: !!editing,
    keepHistory,
    onCommit: (value) => change(value, 'job'),
    onSubmit: () => {
      menu(undefined)
      scroll()
    },
    openOutput: () => panel('output'),
  })
  const { progress, retryInput, answerSelection, busy } = submission
  const { job, generating, draft } = progress
  const streamImages = useStreamImages(
    room.id,
    prefs.showMessageImages !== false && prefs.externalImages !== false,
    job,
  )
  useEffect(() => {
    if (more && (more.updated !== room.updated || busy || editing)) menu(undefined)
  }, [more, room.updated, busy, editing])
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
  const needHistory = !!(search || memory.view || exportFormat)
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
    memory.open(undefined)
    if (!docked) panel(undefined)
    setJump({ index })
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
  async function branchHere(index: number, target = versions.targetAt(index)) {
    const answerId = room.messageIds?.[index]
    try {
      branch(
        await request<Room>(path + '/branch', {
          count: index + 1,
          baseUpdated: room.updated,
          answerId,
          ...target,
        }),
      )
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
      memory.open(which)
    }
    if (which === 'rooms') list()
    if (which === 'pdf' || which === 'epub') setExportFormat(which)
    if (which === 'context') submission.preview()
  }
  return (
    <div
      className={'chat ' + (full ? 'focused' : '') + (docked && tab ? ' with-drawer' : '')}
      data-hide-headers={(!renaming && !tab && headersHidden) || undefined}
    >
      {cast.dialogs}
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
            cast={cast.header}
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
              onOnce={memory.chooseOnce}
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
              <WidgetChat.Provider value={{ user: prefs.userName, send: submission.sendWidget }}>
                {highlight.start === 0 && (
                  <RoomIntro
                    bot={combined}
                    first={progress.rendered[0]?.role}
                    showMessageImages={prefs.showMessageImages}
                  />
                )}
                <MessageList
                  room={view}
                  versions={versions}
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
              {atLatest && submission.retryPanel}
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
            retrySummary={() => run(submission.summarize)}
            close={submission.dismissNotice}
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
                onClick={() => memory.chooseOnce([])}
              >
                <X size={15} />
              </button>
            </div>
          )}
          <Composer
            manageFavorites={manageFavorites}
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
            send={submission.send}
            stop={submission.stop}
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
              manageFavorites={manageFavorites}
              candidate={versions.candidate}
              bot={combined}
              room={room}
              settings={library.settings}
              active={tab}
              setActive={panel}
              cast={cast.panel}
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
                answerSelection,
                selectedText: answerSelection ? view.messages.at(-1)?.content : undefined,
                loadAll: data.loadAll,
                onJump: jumpToTurn,
                onUnpin: (id) => updateTurnRecall(id, 'auto'),
              }}
              onSave={savePrefs}
              onClose={closeDrawer}
              onSaved={(showVariables) => {
                drawer.setPanelState('clean')
                if (showVariables) panel('variables')
                else if (!docked) panel(undefined)
              }}
              open={open}
            />
          </div>
        </>
      )}
      {favoriteState && (
        <ModelFavoritesDialog
          library={library}
          roomSettings={settings}
          onSave={saveGlobalSettings}
          close={() => setFavoriteState(undefined)}
          onState={setFavoriteState}
          remote={remote}
        />
      )}
      {history && (
        <AnswerHistory
          room={room}
          bot={combined}
          preview={history}
          locked={busy || !!editing}
          show={(ordinal) => versions.browse(history.position, ordinal)}
          branch={(target) => branchHere(history.position, target)}
          close={versions.closeHistory}
        />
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
            const target = versions.targetAt(pos)
            if (
              !target &&
              pos < (room.memoryPosition ?? room.processed) &&
              !confirm(t('chat.confirmEditRewind'))
            )
              return false
            await update('edit', { pos, content, baseUpdated, answerSelection: target })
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
          room={view}
          alternative={!!versions.targetAt(more.index)}
          anchor={more}
          onceIds={once.ids}
          external={external}
          close={() => menu(undefined)}
          changeRule={(id, mode) => run(() => updateTurnRecall(id, mode))}
          changeOnce={memory.chooseOnce}
          edit={() =>
            actions.modify({
              pos: more.index,
              content: view.messages[more.index].content,
              baseUpdated: room.updated,
              offset: more.offset ?? editPosition(more.index, view.messages[more.index].content),
            })
          }
          branch={() => run(() => branchHere(more.index))}
          copy={() =>
            run(async () => {
              await navigator.clipboard.writeText(view.messages[more.index].content)
              actions.copy(more.index)
              setTimeout(() => actions.copy(-1), 1600)
            })
          }
          remove={() => actions.confirmPair({ room: view, index: more.index })}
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
      {memory.view && (
        <Modal
          title={memory.view === 'relations' ? t('relationship.personMap') : t('memory.manage')}
          width={690}
          close={memory.close}
        >
          {pendingTranscript || (
            <MemoryPanel
              onState={memory.setState}
              updateIssue={job?.memoryFailure && room.processed < room.count ? progress.issue : undefined}
              onCancel={memory.close}
              room={room}
              bot={forRoom(bot, prefs)}
              settings={settings}
              relationsOnly={memory.view === 'relations'}
              onSearch={() => {
                memory.open(undefined)
                if (!docked) panel(undefined)
                setSearch('list')
              }}
              locked={toolsLocked}
              generating={generating}
              onSave={memory.saveMemory}
              onSummarize={submission.summarize}
              onClose={() => memory.open(undefined)}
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
            receipt === 'room' ? undefined : view.answerVersions?.[room.messageIds?.[receipt] ?? '']
          }
          close={() => actions.showReceipt(undefined)}
        />
      )}
      {submission.dialogs}
    </div>
  )
}
