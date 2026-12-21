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
import { readingStyle } from '../../shared/chat/reading.ts'
import { renderNames } from '../../shared/chat/names.ts'
import type { Room, Settings } from '../../shared/types.ts'
import type { Job } from '../../shared/jobs.ts'
import { QuickModels } from './QuickModels.tsx'
import { RoomShortcuts } from './session/RoomQuick.tsx'
import { getDraft, putDraft } from '../app/jobs.tsx'
import { PinShortfallError } from '../shared/api/api.ts'
import type { SessionDrawer } from './session/useSessionDrawer.ts'
import type { Panel } from './session/sessionTypes.ts'
import type { ChatProgress } from './ChatStatus.tsx'

export function useChatInput(room: Room) {
  const [input, setInput] = useState(() => getDraft(room.id).value)
  const [popup, pop] = useState<'plus'>()
  const area = useRef<HTMLTextAreaElement>(null)
  function set(text: string) {
    if (error instanceof PinShortfallError) warn('')
    putDraft(room.id, text)
    setInput(text)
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
  return { input, setInput, set, area, popup, pop, wrap, error, warn }
}

type Props = {
  room: Room
  workTitle: string
  remote?: boolean
  editWork: () => void
  draft: ReturnType<typeof useChatInput>
  drawer: SessionDrawer
  settings: Settings
  saveSettings: (settings: Settings) => Promise<void>
  progress: ChatProgress
  busy: boolean
  editing: boolean
  send: () => void
  stop: (job: Job) => void
  open: (target: Panel) => void
}

export function Composer({
  room,
  workTitle,
  remote,
  editWork,
  draft,
  drawer,
  settings,
  saveSettings,
  progress,
  busy,
  editing,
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
  const message = value.trim()
  const preview = renderNames(message, { title: workTitle, userName: prefs.userName })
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
          title="입력 도구"
          aria-label="입력 도구"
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
            aria-label="메시지"
            enterKeyHint="enter"
            ref={area}
            value={value}
            onScroll={sync}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            placeholder={recording ? '다음 메시지 작성 · 기억 갱신 후 전송 가능' : '메시지 입력...'}
            onChange={(e) => set(e.target.value)}
            disabled={sending || activeJob?.stage === 'answer'}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              const mobile =
                matchMedia('(pointer: coarse)').matches ||
                (!!remote && matchMedia('(max-width: 780px)').matches)
              if (enterSends(e.nativeEvent, mobile)) {
                e.preventDefault()
                send()
              }
            }}
          />
        </div>
        {activeJob ? (
          <button className="send" title="생성 중지" onClick={() => stop(activeJob)}>
            <Square size={14} fill="currentColor" />
          </button>
        ) : (
          <button
            className="send"
            title="보내기"
            disabled={busy || !input.trim() || editing}
            onClick={() => send()}
          >
            <ArrowUp size={18} />
          </button>
        )}
      </div>
      {preview !== message && (
        <div className="composer-preview" aria-label="이름 적용 미리보기">
          <strong>이름 적용</strong> {preview}
        </div>
      )}
      <div className="quick row">
        <QuickModels settings={settings} open={() => open('settings')} save={saveSettings} remote={remote} />
        <RoomShortcuts room={room} settings={settings} show={panel} />
      </div>
      {popup && (
        <>
          <button className="dismiss" aria-label="메뉴 닫기" onClick={() => pop(undefined)} />
          <div className={'popover ' + popup}>
            <div className="composer-format" role="group" aria-label="문장 서식">
              <button
                disabled={busy}
                onClick={() => {
                  pop(undefined)
                  wrap('*')
                }}
              >
                <Asterisk size={16} />
                행동
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  pop(undefined)
                  wrap('"')
                }}
              >
                <Quote size={16} />
                대사
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  pop(undefined)
                  wrap("'")
                }}
              >
                <Cloud size={16} />
                속마음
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
              현재 장면
            </button>
            <button
              disabled={panelState === 'busy'}
              onClick={() => {
                pop(undefined)
                panel('reading')
              }}
            >
              <SlidersHorizontal size={16} />
              채팅방 설정
            </button>
            <button
              disabled={hasDraft}
              onClick={() => {
                pop(undefined)
                panel('receipts')
              }}
            >
              <ReceiptText size={16} />
              영수증
            </button>
            <button
              onClick={() => {
                pop(undefined)
                panel('cast')
              }}
            >
              <Users size={16} />
              등장인물
            </button>
            <button
              onClick={() => {
                pop(undefined)
                panel('persona')
              }}
            >
              <UserRound size={16} />
              페르소나
            </button>
            <button
              onClick={() => {
                pop(undefined)
                panel('notes')
              }}
            >
              <NotebookText size={16} />
              채팅방 노트
            </button>
            <button disabled={busy || editing} onClick={() => open('memory')}>
              <BookOpen size={16} />
              기억 관리
            </button>
            <button disabled={busy || editing} onClick={() => open('relations')}>
              <Network size={16} />
              관계도
            </button>
            <button disabled={savingCast || hasDraft} onClick={() => open('context')}>
              <Info size={16} />
              컨텍스트 미리보기
            </button>
            <button disabled={busy || editing || !room.messages.length} onClick={() => open('pdf')}>
              <Download size={16} />
              대화 내보내기
            </button>
            <button
              disabled={savingCast || hasDraft}
              onClick={() => {
                pop(undefined)
                editWork()
              }}
            >
              <Pencil size={16} />
              작품 편집
            </button>
          </div>
        </>
      )}
    </div>
  )
}
