import { t } from '../i18n/index.ts'
import { useEffect, useRef, useState, useLayoutEffect, useMemo, type CSSProperties } from 'react'
import {
  Asterisk,
  Cloud,
  BookOpen,
  Download,
  Info,
  Pencil,
  Plus,
  Quote,
  ArrowUp,
  ReceiptText,
  PanelRight,
  Network,
  SlidersHorizontal,
  Users,
  Square,
  NotebookText,
  UserRound,
} from 'lucide-react'
import { composerRuns, enterSends } from './composerInput.ts'
import { continueText } from './continuation.ts'
import { readingStyle } from '../../shared/chat/reading.ts'
import type { Room, Settings } from '../../shared/types.ts'
import type { Job } from '../../shared/jobs.ts'
import { QuickModels } from './QuickModels.tsx'
import { RoomShortcuts } from './session/RoomQuick.tsx'
import { putDraft, useMessageDraft } from '../app/jobs.tsx'
import { PinShortfallError } from '../shared/api/api.ts'
import type { SessionDrawer } from './session/useSessionDrawer.ts'
import type { Panel } from './session/sessionTypes.ts'
import type { ChatProgress } from './ChatStatus.tsx'

export function useChatInput(room: Room) {
  const { input, recovery, pending } = useMessageDraft(room.id)
  const [popup, pop] = useState<'plus'>()
  const area = useRef<HTMLTextAreaElement>(null)
  function set(text: string) {
    if (error instanceof PinShortfallError) warn('')
    putDraft(room.id, text)
  }
  const [error, warn] = useState<string | PinShortfallError>('')
  useEffect(() => {
    warn((previous) => (previous instanceof PinShortfallError ? '' : previous))
  }, [room.updated])

  function wrap(mark: string) {
    const el = area.current!
    const i = el.selectionStart,
      j = el.selectionEnd
    set(input.slice(0, i) + mark + input.slice(i, j) + mark + input.slice(j))
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(i + 1, j + 1)
    })
  }
  return { input, recovery, pending, set, area, popup, pop, wrap, error, warn }
}

type Props = {
  room: Room
  remote?: boolean
  editWork: () => void
  draft: ReturnType<typeof useChatInput>
  drawer: SessionDrawer
  settings: Settings
  saveSettings: (settings: Settings) => Promise<void>
  progress: ChatProgress
  busy: boolean
  toolsLocked?: boolean
  editing: boolean
  send: (continuation: boolean) => void
  stop: (job: Job) => void
  open: (target: Panel) => void
}

export function Composer({
  room,
  remote,
  editWork,
  draft,
  drawer,
  settings,
  saveSettings,
  progress,
  busy,
  editing,
  toolsLocked = busy || editing,
  send,
  stop,
  open,
}: Props) {
  const { input, set, area, popup, pop, wrap } = draft
  const { panelState, panel, savingCast, hasDraft } = drawer
  const { activeJob, sending } = progress
  const recording = activeJob?.stage === 'memory'
  const value = activeJob?.kind === 'send' && !recording ? '' : input
  const { prefs } = room
  const empty = !input.trim()
  const [composing, setComposing] = useState(false)
  const mirror = useRef<HTMLDivElement>(null)
  const runs = useMemo(() => composerRuns(value, prefs.dialogue), [value, prefs.dialogue])
  const highlight = !composing && runs.some((run) => run.kind)
  function sync() {
    const node = area.current
    const layer = mirror.current
    if (!node || !layer) return
    layer.style.width = node.clientWidth + 'px'
    layer.scrollTop = node.scrollTop
    layer.scrollLeft = node.scrollLeft
  }
  function fit() {
    const node = area.current
    if (!node) return
    const top = node.scrollTop
    node.style.height = 'auto'
    node.style.height = Math.min(node.scrollHeight, 180) + 'px'
    node.scrollTop = top
    sync()
  }
  useLayoutEffect(fit, [value, highlight])
  useLayoutEffect(() => {
    const observer = new ResizeObserver(fit)
    observer.observe(area.current!.parentElement!)
    return () => observer.disconnect()
  }, [area])
  return (
    <div className="composer">
      <div className="row">
        <button
          className="icon"
          title={t('chat.inputTools')}
          aria-label={t('chat.inputTools')}
          aria-expanded={!!popup}
          onClick={() => pop('plus')}
        >
          <Plus size={18} />
        </button>
        <div className="composer-field" style={readingStyle(prefs) as CSSProperties}>
          {highlight && (
            <div ref={mirror} className="composer-colors" aria-hidden="true">
              {runs.map(({ text, kind, italic }, i) =>
                kind ? (
                  <span key={i} className={'echo-rich-' + kind + (italic ? ' echo-rich-action' : '')}>
                    {text}
                  </span>
                ) : (
                  text
                ),
              )}
              {value.endsWith('\n') && '\u200b'}
            </div>
          )}
          <textarea
            rows={1}
            aria-label={t('chat.message')}
            enterKeyHint="enter"
            ref={area}
            value={value}
            onScroll={sync}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            placeholder={recording ? t('chat.draftWhileRecording') : t('chat.messagePlaceholder')}
            onChange={(e) => set(e.target.value)}
            disabled={sending || activeJob?.stage === 'answer'}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              const mobile =
                matchMedia('(pointer: coarse)').matches ||
                (!!remote && matchMedia('(max-width: 780px)').matches)
              if (enterSends(e.nativeEvent, mobile)) {
                e.preventDefault()
                if (!empty && !composing && !e.repeat) send(false)
              }
            }}
          />
        </div>
        {activeJob ? (
          <button
            className="send"
            title={t('chat.stopGeneration')}
            onClick={(e) => {
              // A second click on the old send button must not stop the new answer.
              if (e.detail < 2) stop(activeJob)
            }}
          >
            <Square size={14} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            className={empty ? 'send continue' : 'send'}
            title={empty ? t('chat.continueHint', continueText(prefs)) : t('chat.send')}
            aria-label={empty ? t('chat.continueStory') : t('chat.send')}
            disabled={busy || composing || draft.pending || editing}
            onClick={(e) => {
              // On touchscreens a quick second tap can still count as a double
              // click even after the user entered a different message.
              if (!empty || e.detail < 2) send(empty)
            }}
          >
            {empty ? t('chat.continueStory') : <ArrowUp size={18} />}
          </button>
        )}
      </div>
      <div className="quick row">
        <QuickModels settings={settings} open={() => open('settings')} save={saveSettings} remote={remote} />
        <RoomShortcuts room={room} settings={settings} show={panel} />
      </div>
      {popup && (
        <>
          <button className="dismiss" aria-label={t('navigation.closeMenu')} onClick={() => pop(undefined)} />
          <div className={'popover ' + popup}>
            <div className="composer-format" role="group" aria-label={t('chat.textFormatting')}>
              <button
                disabled={busy}
                onClick={() => {
                  pop(undefined)
                  wrap('*')
                }}
              >
                <Asterisk size={16} />
                {t('chat.action')}
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  pop(undefined)
                  wrap('"')
                }}
              >
                <Quote size={16} />
                {t('chat.dialogue')}
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  pop(undefined)
                  wrap("'")
                }}
              >
                <Cloud size={16} />
                {t('chat.thought')}
              </button>
            </div>
            <button
              disabled={hasDraft}
              onClick={() => {
                pop(undefined)
                panel('scene')
              }}
            >
              <PanelRight size={16} />
              {t('chat.currentScene')}
            </button>
            <button
              disabled={panelState === 'busy'}
              onClick={() => {
                pop(undefined)
                panel('reading')
              }}
            >
              <SlidersHorizontal size={16} />
              {t('chat.roomSettings')}
            </button>
            <button
              disabled={hasDraft}
              onClick={() => {
                pop(undefined)
                panel('receipts')
              }}
            >
              <ReceiptText size={16} />
              {t('usage.receipts')}
            </button>
            <button
              onClick={() => {
                pop(undefined)
                panel('cast')
              }}
            >
              <Users size={16} />
              {t('chat.managePeople')}
            </button>
            <button
              onClick={() => {
                pop(undefined)
                panel('persona')
              }}
            >
              <UserRound size={16} />
              {t('common.persona')}
            </button>
            <button
              onClick={() => {
                pop(undefined)
                panel('notes')
              }}
            >
              <NotebookText size={16} />
              {t('chat.notes')}
            </button>
            <button disabled={toolsLocked} onClick={() => open('memory')}>
              <BookOpen size={16} />
              {t('memory.manage')}
            </button>
            <button disabled={toolsLocked} onClick={() => open('relations')}>
              <Network size={16} />
              {t('relationship.map')}
            </button>
            <button disabled={savingCast || hasDraft} onClick={() => open('context')}>
              <Info size={16} />
              {t('chat.contextPreview')}
            </button>
            <button disabled={toolsLocked || !room.messages.length} onClick={() => open('pdf')}>
              <Download size={16} />
              {t('chat.exportConversation')}
            </button>
            <button
              disabled={savingCast || hasDraft}
              onClick={() => {
                pop(undefined)
                editWork()
              }}
            >
              <Pencil size={16} />
              {t('library.editStory')}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
