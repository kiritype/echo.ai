import { t, type MessageKey } from '../../i18n/index.ts'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  BookOpen,
  Check,
  ChevronRight,
  Cpu,
  NotebookText,
  Palette,
  Pin,
  PinOff,
  Settings2,
  User,
  Users,
  X,
} from 'lucide-react'
import { characterNameKey, type Bot, type Prefs, type Room, type Settings } from '../../../shared/types.ts'
import { isSpeakerFormat } from '../../../shared/chat/speakers.ts'
import { sessionDraft } from './sessionDraft.ts'
import { roomSettings } from '../../../shared/models/roomModels.ts'
import { RoomModels } from './RoomModels.tsx'
import { SettingsScope } from './SettingsScope.tsx'
import { roomModelIssue } from './roomModelEdits.ts'
import { mergeSession } from '../roomDraft.ts'
import { OutputSettings, outputLimits } from './OutputSettings.tsx'
import { MemorySettings } from './MemorySettings.tsx'
import type { PinnedTurnActions } from '../messages/PinnedTurns.tsx'
import { CopySize, nameConflict } from '../../vault/VaultCopies.tsx'
import { upload as uploadImage } from '../../shared/api/files.ts'
import { errorFeedback, useFeedback } from '../../settings/feedback.ts'
import { PersonaSettings } from './PersonaSettings.tsx'
import { NoteSettings } from './NoteSettings.tsx'
import { GeneralSettings } from './GeneralSettings.tsx'
import { SettingsTransfer } from '../../settings/SettingsTransfer.tsx'
import { RouteLink } from '../../shared/ui/RouteLink.tsx'
import { roomSection, roomTabs, type Panel, type RoomTab, type SessionTab } from './sessionTypes.ts'
import { ReadingSettings } from './ReadingSettings.tsx'
import { SceneOverview } from './SceneOverview.tsx'
import { ReceiptContent } from '../context/TokenReceipts.tsx'

export type { SessionTab } from './sessionTypes.ts'
export type SessionState = 'clean' | 'dirty' | 'busy'
type Props = {
  room: Room
  locked?: boolean
  generating?: boolean
  bot: Bot
  settings: Settings
  active: SessionTab
  setActive: (tab: SessionTab) => void
  cast: ReactNode
  canPin: boolean
  pinned: boolean
  pinnedTurns?: PinnedTurnActions
  onPin: (value: boolean) => void
  onState: (state: SessionState) => void
  onSave: (prefs: Prefs, title: string, baseUpdated: number) => Promise<void>
  onSaved: () => void
  onClose: () => void
  open: (panel: Panel) => void
  showReceipt?: () => void
  receiptKey?: string
}
const icons = {
  reading: Palette,
  output: Cpu,
  cast: Users,
  persona: User,
  memory: BookOpen,
  notes: NotebookText,
  general: Settings2,
}
const shortLabels = (): Partial<Record<RoomTab, string>> => ({
  reading: t('session.tabs.readingShort'),
  output: t('session.tabs.outputShort'),
  general: t('session.tabs.manageShort'),
  cast: t('session.tabs.castShort'),
  memory: t('common.memory'),
})
const tabs = Object.keys(roomTabs) as RoomTab[]

export function SessionPanel({
  room,
  bot,
  settings: defaults,
  active,
  setActive,
  cast,
  canPin,
  pinned,
  pinnedTurns,
  onPin,
  locked,
  generating,
  onState,
  onSave,
  onSaved,
  onClose,
  open,
  showReceipt,
  receiptKey,
}: Props) {
  type Draft = NonNullable<ReturnType<typeof sessionDraft>>
  const [draft, setDraft] = useState<{ base: Draft; value: Draft }>()
  const merged = useMemo(
    () =>
      draft && draft.base.updated !== room.updated ? mergeSession(draft.base, draft.value, room) : undefined,
    [draft, room],
  )
  const { prefs, title } = merged ?? draft?.value ?? room
  const settings = useMemo(() => roomSettings(defaults, prefs), [defaults, prefs])
  const [busy, setBusy] = useState<MessageKey | ''>('')
  const [error, setError] = useFeedback()
  const file = useRef<HTMLInputElement>(null)
  const container = useRef<HTMLElement>(null)
  const dirty = !!draft
  const readOnly = active === 'scene' || active === 'receipts'
  const section = roomSection(active)
  const stale = !!merged?.conflict
  const nameChanged = prefs.userName.trim() !== room.prefs.userName
  const conflict = nameConflict(bot, prefs.userName)
  const blockedName =
    nameChanged &&
    conflict &&
    bot.characters.some(
      (person) => person.portable && characterNameKey(person.name) === characterNameKey(prefs.userName),
    )
  const budget = outputLimits(room, prefs, settings)
  const { effective, invalidInput } = budget
  useLayoutEffect(() => {
    onState(busy ? 'busy' : dirty ? 'dirty' : 'clean')
  }, [busy, dirty, onState])
  useLayoutEffect(() => {
    // The save bar takes space from the editor on the first change.
    if (dirty) container.current?.querySelector('.sp-body :focus')?.scrollIntoView({ block: 'nearest' })
  }, [dirty])
  useLayoutEffect(() => {
    if (active === 'tier' || active === 'searchChat' || active === 'memoryOutput') {
      const option = container.current?.querySelector<HTMLElement>('[data-option="' + active + '"]')
      if (option) {
        if (active === 'memoryOutput') option.closest('details')?.setAttribute('open', '')
        option.scrollIntoView({ block: 'start' })
        option.focus({ preventScroll: true })
        return
      }
    }
    const target = readOnly ? '.sp-heading' : 'nav'
    if (!pinned)
      container.current
        ?.querySelector<HTMLButtonElement>(target + ' button[aria-pressed="true"]')
        ?.focus({ preventScroll: true })
  }, [pinned, readOnly, active])

  function edit(patch: Partial<Prefs>, nextTitle?: string) {
    setError('')
    setDraft((old) => {
      // Retain the starting values until the conflict is resolved. A new
      // keystroke must not silently overwrite a concurrent edit.
      const latest = { prefs: room.prefs, title: room.title, updated: room.updated }
      const current =
        old && old.base.updated !== latest.updated ? mergeSession(old.base, old.value, latest) : undefined
      const base = old && current?.conflict ? old.base : latest
      const before = current && !current.conflict ? { ...current, updated: latest.updated } : old?.value
      const value = sessionDraft(base, before, patch, nextTitle)
      return value && { base, value }
    })
  }

  async function upload(image: File) {
    setBusy('session.avatar.processing')
    setError('')
    try {
      edit({ avatar: await uploadImage(image) })
    } catch (err) {
      setError(err instanceof Error ? errorFeedback(err) : 'session.avatar.loadFailed')
    } finally {
      setBusy('')
    }
  }

  async function save(next?: Panel) {
    if (busy) return
    if (next && !dirty) return open(next)
    if (locked || stale) return
    const issue = roomModelIssue(settings, prefs, room.prefs)
    if (issue) {
      setActive('output')
      setError(issue)
      container.current?.querySelector('.room-models')?.scrollIntoView({ block: 'start' })
      return
    }
    if (!isSpeakerFormat(prefs.speakerFormat ?? '')) {
      setActive('reading')
      setError('library.speakerPatternHint')
      return
    }
    if (prefs.continuePrompt != null && !prefs.continuePrompt.trim()) {
      setActive('output')
      setError('session.validation.emptyContinuePrompt')
      return
    }
    if (invalidInput) {
      setActive('output')
      setError('session.validation.invalidInputLimit')
      return
    }
    if (budget.invalidOutput) {
      setActive('output')
      setError('session.validation.invalidOutputLimit')
      return
    }
    if (blockedName) {
      setActive('persona')
      setError('session.validation.vaultCharacterConflict')
      return
    }
    if (!title.trim() || !prefs.userName.trim() || prefs.notes.some((n) => !n.title.trim())) {
      setActive(!title.trim() ? 'general' : !prefs.userName.trim() ? 'persona' : 'notes')
      setError(
        !title.trim()
          ? 'session.validation.missingChatName'
          : !prefs.userName.trim()
            ? 'session.validation.missingPersonaName'
            : 'session.validation.missingNoteTitle',
      )
      return
    }
    if (
      nameChanged &&
      (room.count > 0 || room.memory.relations.length > 0 || conflict) &&
      !confirm(
        t('session.validation.confirmPersonaRename', conflict ? t('session.validation.nameCollision') : ''),
      )
    )
      return
    setBusy('common.saving')
    try {
      await onSave({ ...prefs, userName: prefs.userName.trim() }, title.trim(), room.updated)
      setDraft(undefined)
      onSaved()
      if (next) open(next)
    } catch (err) {
      setError(err instanceof Error ? errorFeedback(err) : 'common.saveSettingsFailed')
    } finally {
      setBusy('')
    }
  }

  function link(panel: Panel, label: string, icon: ReactNode, hint?: string) {
    const disabled =
      !!busy || !!(dirty && (locked || stale)) || !!(locked && (panel === 'memory' || panel === 'relations'))
    const content = (
      <>
        {icon}
        <span>
          <strong>{label}</strong>
          {hint && <small>{hint}</small>}
        </span>
        {dirty && <small>{t('session.panel.saveAndContinue')}</small>}
        <ChevronRight size={15} />
      </>
    )
    if (panel === 'settings' || panel === 'connections' || panel === 'prompts' || panel === 'labs') {
      return (
        <RouteLink
          className="sp-link"
          disabled={disabled || !!locked}
          to={'settings/' + (panel === 'settings' ? 'models' : panel)}
          activate={() => save(panel)}
        >
          {content}
        </RouteLink>
      )
    }
    return (
      <button type="button" className="sp-link" disabled={disabled} onClick={() => save(panel)}>
        {content}
      </button>
    )
  }

  const editor = { room, prefs, settings, edit, link }
  return (
    <section
      className="session-panel"
      id="session-settings"
      aria-label={t('chat.roomSettings')}
      data-tab={active}
      ref={container}
      role={pinned ? 'region' : 'dialog'}
      aria-modal={!pinned || undefined}
    >
      <div className="sp-heading" role="group" aria-label={t('session.panel.title')}>
        {(
          [
            ['scene', t('chat.currentScene')],
            ['reading', t('session.panel.settings')],
            ['receipts', t('usage.receipts')],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="panel-tab"
            aria-pressed={key === 'reading' ? !readOnly : key === active}
            disabled={!!busy || (dirty && key !== 'reading')}
            onClick={() => setActive(key)}
          >
            {label}
          </button>
        ))}
        <div className="spacer" />
        {canPin && (
          <button
            type="button"
            className="icon"
            title={pinned ? t('common.unpin') : t('session.panel.pin')}
            aria-pressed={pinned}
            onClick={() => onPin(!pinned)}
          >
            {pinned ? <PinOff size={16} /> : <Pin size={16} />}
          </button>
        )}
        <button
          type="button"
          className="icon"
          title={t('session.panel.close')}
          disabled={!!busy}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      {!readOnly && (
        <nav aria-label={t('session.panel.navigation')}>
          {tabs.map((key) => {
            const Icon = icons[key]
            return (
              <button
                type="button"
                key={key}
                disabled={!!busy}
                aria-label={roomTabs[key]}
                title={roomTabs[key]}
                aria-pressed={section === key}
                onClick={() => setActive(key)}
              >
                <Icon size={17} />
                {shortLabels()[key] ?? roomTabs[key]}
              </button>
            )
          })}
        </nav>
      )}
      <fieldset
        className="sp-body sp-stack"
        key={active}
        disabled={!!busy || (locked && !dirty && active !== 'cast' && !readOnly)}
      >
        {locked && !dirty && active !== 'cast' && !readOnly && (
          <small role="status">{t('session.panel.busyHint')}</small>
        )}
        {generating && !locked && !readOnly && (
          <small role="status">{t('session.panel.applyNextRequest')}</small>
        )}
        {active === 'scene' && (
          <SceneOverview
            room={room}
            bot={bot}
            open={open}
            locked={!!locked}
            showReceipt={showReceipt}
            onJump={(i) => pinnedTurns?.onJump(i)}
          />
        )}
        {active === 'receipts' && (
          <ReceiptContent key={room.updated + ':' + receiptKey} roomId={room.id} botId={room.botId} />
        )}
        {active === 'reading' && <ReadingSettings prefs={prefs} edit={edit} workFormat={bot.speakerFormat} />}
        {active === 'cast' && cast}
        {section === 'output' && <RoomModels {...editor} defaults={defaults} />}
        {section === 'output' && (
          <OutputSettings
            {...editor}
            budget={budget}
            lore={bot.lore}
            prompt={bot.imagePack || bot.autoImageKeys !== undefined ? bot.prompt : undefined}
          />
        )}
        {active === 'persona' && (
          <PersonaSettings
            prefs={prefs}
            edit={edit}
            file={file}
            upload={upload}
            conflict={conflict}
            blockedName={blockedName}
          />
        )}
        {active === 'memory' && (
          <MemorySettings {...editor} bot={bot} pinnedTurns={pinnedTurns} locked={locked} dirty={dirty} />
        )}
        {active === 'notes' && <NoteSettings prefs={prefs} edit={edit} />}
        {(active === 'persona' || active === 'notes') && (
          <CopySize
            profile={prefs}
            notes={prefs.notes.filter((n) => n.enabled)}
            note={prefs.note}
            limit={effective}
          />
        )}
        {active === 'general' && (
          <>
            <div className="sp-card">
              <SettingsScope {...editor} defaults={defaults} bot={bot} go={setActive} />
            </div>
            <SettingsTransfer
              scope="room"
              settings={settings}
              prefs={prefs}
              work={bot.roomDefaults}
              edit={edit}
              disabled={!!locked || !!busy || stale}
            />
            <GeneralSettings {...editor} title={title} exportBook={dirty ? undefined : open} />
          </>
        )}
      </fieldset>
      {(dirty || busy || error) && (
        <div className="sp-footer">
          {stale ? (
            <div className="error" role="alert">
              {t('session.panel.conflictWarning')}
              <button
                type="button"
                className="secondary"
                disabled={!!busy}
                onClick={() => {
                  const base = { prefs: room.prefs, title: room.title, updated: room.updated }
                  setDraft({ base, value: { prefs, title, updated: room.updated } })
                  setError('')
                }}
              >
                {t('common.keepMyChanges')}
              </button>
            </div>
          ) : locked && !busy ? (
            <small role="status">{t('chat.reviewLatestBeforeSave')}</small>
          ) : error ? (
            <div className="error" role="alert">
              {error}
            </div>
          ) : (
            !busy && (
              <small className="sp-save-hint" role="status">
                {t('session.panel.resolveDraft')}
              </small>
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
            {t('session.panel.discardChanges')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={!!busy || locked || stale || !dirty}
            onClick={() => save()}
          >
            {!busy && <Check size={15} />}
            {t(busy || 'common.save')}
          </button>
        </div>
      )}
    </section>
  )
}
