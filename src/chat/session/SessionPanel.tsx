import { t, type MessageKey } from '../../i18n/index.ts'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
  SlidersHorizontal,
  User,
  Users,
  X,
} from 'lucide-react'
import {
  characterNameKey,
  type AnswerPreview,
  type Bot,
  type Prefs,
  type Room,
  type Settings,
} from '../../../shared/types.ts'
import { isSpeakerFormat } from '../../../shared/chat/speakers.ts'
import { variableIssue } from '../../../shared/chat/sessionVariables.ts'
import { labEnabled } from '../../../labs/registry.ts'
import { VariableComparison, VariableScene } from './variables/VariableHistory.tsx'
import { sessionDraft } from './sessionDraft.ts'
import { roomSettings } from '../../../shared/models/roomModels.ts'
import { RoomModels } from './RoomModels.tsx'
import { SettingsScope } from './SettingsScope.tsx'
import { QuickSettings } from './QuickSettings.tsx'
import { focusScopeTarget } from './scopeTargets.ts'
import { trackPanelPosition } from './panelPosition.ts'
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
import { VariableEditor } from './variables/VariableEditor.tsx'
import { SettingsTransfer } from '../../settings/SettingsTransfer.tsx'
import { RouteLink } from '../../shared/ui/RouteLink.tsx'
import {
  roomSection,
  roomTabs,
  settingsTarget,
  type Panel,
  type RoomTab,
  type SessionTab,
} from './sessionTypes.ts'
import { ReadingSettings } from './ReadingSettings.tsx'
import { SceneOverview } from './SceneOverview.tsx'
import { ReceiptContent } from '../context/TokenReceipts.tsx'

export type { SessionTab } from './sessionTypes.ts'
export type SessionState = 'clean' | 'dirty' | 'busy'
type Props = {
  room: Room
  candidate?: AnswerPreview
  locked?: boolean
  generating?: boolean
  bot: Bot
  settings: Settings
  active: SessionTab
  manageFavorites?: () => void
  setActive: (tab: SessionTab | 'resume') => void
  cast: ReactNode
  canPin: boolean
  pinned: boolean
  pinnedTurns?: PinnedTurnActions
  onPin: (value: boolean) => void
  onState: (state: SessionState) => void
  onSave: (prefs: Prefs, title: string, baseUpdated: number) => Promise<void>
  onSaved: (showVariables: boolean) => void
  onClose: () => void
  open: (panel: Panel) => void
  showReceipt?: () => void
  receiptKey?: string
}
const tabs = [
  ['quick', Cpu, 'session.tabs.models'],
  ['reading', Palette, 'session.tabs.readingShort'],
  ['output', SlidersHorizontal, 'session.tabs.outputShort'],
  ['cast', Users, 'session.tabs.castShort'],
  ['persona', User, 'common.persona'],
  ['memory', BookOpen, 'common.memory'],
  ['notes', NotebookText, 'session.tabs.notes'],
  ['general', Settings2, 'session.tabs.manageShort'],
] as const

export function SessionPanel({
  room,
  candidate,
  bot,
  settings: defaults,
  manageFavorites,
  active: requested,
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
  const showVariables = labEnabled(defaults, 'sessionVariables', prefs)
  const savedVariables = labEnabled(defaults, 'sessionVariables', room.prefs)
  const active = requested === 'variables' && !showVariables ? 'general' : requested
  const readOnly = active === 'scene' || active === 'receipts'
  const inSettings = !readOnly && active !== 'variables'
  const projection =
    candidate?.variablePreview &&
    candidate.updated === room.updated &&
    candidate.position === room.count - 1 &&
    candidate.current.id !== candidate.version.id ? (
      <VariableComparison
        room={room}
        current={candidate.current.ordinal}
        next={candidate.version.ordinal}
        preview={candidate.variablePreview}
        editing={active === 'variables'}
      />
    ) : undefined
  const section = roomSection(active)
  const jump = useRef<string | undefined>(undefined)
  const trackPosition = useCallback(
    (body: HTMLFieldSetElement | null) => {
      if (!body || section === 'scene' || section === 'receipts' || section === 'variables') return
      return trackPanelPosition(body, section, !jump.current && active === section)
    },
    [active, section],
  )

  function go(tab: RoomTab, target?: string) {
    if (tab === section && target && container.current) {
      focusScopeTarget(container.current, target)
      return
    }
    jump.current = target
    setActive(tab)
  }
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
    const target = jump.current ?? (active !== section ? active : undefined)
    jump.current = undefined
    if (target && container.current && focusScopeTarget(container.current, target)) return
    if (!pinned) {
      const root = container.current
      const button =
        root?.querySelector<HTMLButtonElement>('.sp-tools button[aria-pressed="true"]') ??
        root?.querySelector<HTMLButtonElement>('.sp-heading .panel-tab[aria-pressed="true"]')
      button?.focus({ preventScroll: true })
    }
  }, [pinned, section, active])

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
    const invalidVariable = prefs.sessionVariables && variableIssue(prefs.sessionVariables)
    if (invalidVariable) {
      if (showVariables) setActive('variables')
      else go('general', 'lab-sessionVariables')
      setError(showVariables ? `variables.issue.${invalidVariable}` : 'variables.invalidWhileOff')
      return
    }
    const issue = roomModelIssue(settings, prefs, room.prefs)
    if (issue) {
      go('output', issue === 'scope.confirm' ? 'externalConsent' : 'chatModel')
      setError(issue)
      return
    }
    if (!isSpeakerFormat(prefs.speakerFormat ?? '')) {
      go('reading', 'speakerFormat')
      setError('library.speakerPatternHint')
      return
    }
    if (prefs.continuePrompt != null && !prefs.continuePrompt.trim()) {
      go('output', 'continuePrompt')
      setError('session.validation.emptyContinuePrompt')
      return
    }
    if (invalidInput) {
      go('output', 'inputLimit')
      setError('session.validation.invalidInputLimit')
      return
    }
    if (budget.invalidOutput) {
      go('output', 'maxTokens')
      setError('session.validation.invalidOutputLimit')
      return
    }
    if (blockedName) {
      go('persona', 'persona')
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
      onSaved(!next && !savedVariables && showVariables && active === 'general')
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
    const target = settingsTarget(panel)
    if (target) {
      return (
        <RouteLink
          className="sp-link"
          disabled={disabled || !!locked}
          to={'settings/' + target}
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

  const editor = { room, prefs, settings, edit, link, manageFavorites }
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
      <div
        className={showVariables ? 'sp-heading sp-with-variables' : 'sp-heading'}
        role="group"
        aria-label={t('session.panel.title')}
      >
        {(
          [
            ['scene', t('chat.currentScene')],
            ['quick', t('session.panel.settings')],
            ['variables', t('variables.tab')],
            ['receipts', t('usage.receipts')],
          ] as const
        ).map(
          ([key, label]) =>
            (key !== 'variables' || showVariables) && (
              <button
                key={key}
                type="button"
                className="panel-tab"
                aria-label={key === 'variables' ? t('settings.labs.sessionVariables') : undefined}
                aria-pressed={key === 'quick' ? inSettings : key === active}
                disabled={!!busy || (dirty && (key === 'scene' || key === 'receipts'))}
                onClick={() => setActive(key === 'quick' && !inSettings ? 'resume' : key)}
              >
                {label}
              </button>
            ),
        )}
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
      {inSettings && (
        <nav className="sp-tools" aria-label={t('session.panel.navigation')}>
          {tabs.map(([key, Icon, text]) => {
            const label = key === 'quick' ? t(text) : roomTabs[key]
            return (
              <button
                type="button"
                key={key}
                title={label}
                aria-label={label}
                aria-pressed={section === key}
                disabled={!!busy}
                onClick={() => setActive(key)}
              >
                <Icon size={15} />
                {t(text)}
              </button>
            )
          })}
        </nav>
      )}
      <fieldset
        className="sp-body sp-stack"
        ref={trackPosition}
        key={active}
        disabled={!!busy || (locked && !dirty && active !== 'cast' && !readOnly)}
      >
        {locked && !dirty && active !== 'cast' && !readOnly && (
          <small role="status">{t('session.panel.busyHint')}</small>
        )}
        {generating && !locked && !readOnly && (
          <small role="status">{t('session.panel.applyNextRequest')}</small>
        )}
        {active === 'quick' && <QuickSettings {...editor} defaults={defaults} go={setActive} />}
        {active === 'scene' && (
          <VariableScene
            room={room}
            enabled={savedVariables}
            projection={projection}
            manage={() => (savedVariables ? setActive('variables') : go('general', 'lab-sessionVariables'))}
          />
        )}
        {active === 'variables' && (
          <>
            {projection}
            <VariableEditor {...editor} bot={bot} generating={generating} />
            {link('context', t('session.general.contextPreview'), <BookOpen size={16} />)}
          </>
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
        {(active === 'quick' || active === 'general') && (
          <div className="sp-card sp-scope">
            <SettingsScope {...editor} defaults={defaults} bot={bot} go={go} />
          </div>
        )}
        {active === 'general' && (
          <>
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
            {t(busy || 'session.panel.saveRoom')}
          </button>
        </div>
      )}
    </section>
  )
}
