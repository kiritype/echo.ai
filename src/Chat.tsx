import { useState, useEffect, useRef, useLayoutEffect } from 'react'
import {
  Asterisk,
  BookOpen,
  ChevronUp,
  ChevronDown,
  Copy,
  Ellipsis,
  GitBranch,
  Info,
  Maximize,
  Minimize,
  Pencil,
  Plus,
  Quote,
  RefreshCw,
  Search,
  Send,
  PanelRight,
  ChevronRight,
  Users,
  SlidersHorizontal,
  Square,
  X,
  NotebookText,
  UserRound,
  ArrowDown,
  CheckCheck,
} from 'lucide-react'
import type { Bot, Library, Room, Settings } from '../shared.ts'
import { QuickModels } from './QuickModels.tsx'
import { RoomCast } from './RoomCast.tsx'
import { forRoom, toggleCast } from '../cast.ts'
import { ContextPreview } from './ContextPreview.tsx'
import { request, errorText } from './api.ts'
import { RichText } from './RichText.tsx'
import { WidgetChat } from './ReactWidget.tsx'
import { MemoryPanel } from './MemoryPanel.tsx'
import { SessionPanel } from './SessionPanel.tsx'
import { Modal } from './Modal.tsx'
import { Portrait } from './Library.tsx'
import { Network } from 'lucide-react'
import { jobLabel, running } from '../jobs.ts'
import { getDraft, putDraft, stopJob, submitJob, useJobResult, useRoomJob } from './jobs.tsx'

type Props = {
  room: Room
  bot: Bot
  library: Library
  change: (room: Room, castOnly?: boolean) => void
  showSettings: () => void
  saveSettings: (settings: Settings) => Promise<void>
  edit: () => void
  editCast: () => void
  list: () => void
  branch: (room: Room) => void
}
export function Chat({
  room,
  bot,
  library,
  change,
  showSettings,
  saveSettings,
  edit,
  editCast,
  list,
  branch,
}: Props) {
  const { prefs, messages } = room
  const [castModal, showCast] = useState(false)
  const [pendingCast, setPendingCast] = useState<string[]>()
  const [castError, setCastError] = useState('')
  const { settings } = library
  const model = settings.chat.model
  const path = 'rooms/' + room.id
  const [tab, panel] = useState<number>()
  const [memory, manage] = useState<'memory' | 'relations'>()
  const [context, inspect] = useState(false)
  const [full, focus] = useState(false)
  const [term, search] = useState<string>()
  const [hit, move] = useState(0)
  const [more, menu] = useState<number>()
  const [editing, modify] = useState<{ pos: number; content: string; baseUpdated: number }>()
  const staleEdit = !!editing && editing.baseUpdated !== room.updated
  const job = useRoomJob(room.id)
  const [input, setInput] = useState(() => getDraft(room.id).value)
  const [sending, setSending] = useState(false)
  const result = useJobResult(job, change)
  const [dismissed, dismiss] = useState('')
  const activeJob = job && running(job) ? job : undefined
  const generating = !!activeJob || sending || result.pending
  const busy = generating || !!pendingCast
  const draft =
    activeJob && activeJob.kind !== 'summary'
      ? {
          retry: activeJob.kind === 'retry',
          content: activeJob.text || '',
          summary: activeJob.stage === 'memory',
          prompt: activeJob.prompt || '',
        }
      : undefined
  const issue = job?.issue && job.id !== dismissed ? job.issue : ''
  function set(text: string) {
    putDraft(room.id, text)
    setInput(text)
  }
  const [error, warn] = useState('')
  const [copied, copy] = useState(-1)
  const [popup, pop] = useState<'plus'>()
  const [rail, setRail] = useState(() => matchMedia('(min-width: 1050px)').matches)
  const [away, showArrow] = useState(false)
  // New rooms should open at the beginning of the first scene, even after its images load.
  const bottom = useRef(messages.length > 1)
  const lastScroll = useRef(0)
  const log = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const submitted = useRef(false)
  useEffect(() => {
    if (!job || running(job)) return
    const current = getDraft(room.id)
    if (!current.pending) setInput(current.value)
  }, [room.id, job?.id, job?.stage])
  const results = messages.flatMap((t, i) =>
    term && t.content.toLowerCase().includes(term.toLowerCase()) ? [i] : [],
  )
  const index = results.length ? ((hit % results.length) + results.length) % results.length : 0
  function scroll() {
    const el = log.current
    if (el) {
      el.scrollTop = el.scrollHeight
      lastScroll.current = el.scrollTop
      bottom.current = true
      showArrow(false)
    }
  }
  useLayoutEffect(() => {
    if (bottom.current) scroll()
  }, [draft?.content, draft?.summary, messages.length])
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (bottom.current) scroll()
    })
    observer.observe(log.current!.firstElementChild!)
    observer.observe(log.current!)
    return () => {
      observer.disconnect()
    }
  }, [])
  useLayoutEffect(() => {
    if (area.current) {
      area.current.style.height = 'auto'
      area.current.style.height = Math.min(area.current.scrollHeight, 180) + 'px'
    }
  }, [input])
  useEffect(() => {
    if (term && results.length)
      document.getElementById('turn-' + results[index])?.scrollIntoView({ block: 'center' })
  }, [term, hit])
  useEffect(() => {
    function close(e: KeyboardEvent) {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return
      if (tab !== undefined) panel(undefined)
      else if (popup || more !== undefined) {
        pop(undefined)
        menu(undefined)
      } else if (term !== undefined) search(undefined)
      else focus(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [tab, popup, more, term])
  async function update(endpoint: string, body: unknown) {
    change(await request<Room>(path + '/' + endpoint, body))
  }
  async function togglePeople(ids: string[], enabled: boolean) {
    if (busy || editing || submitted.current) return
    setCastError('')
    setPendingCast(toggleCast(bot.characters, prefs.disabledCharacterIds, ids, enabled))
    try {
      const { updated, disabledCharacterIds } = await request<{
        updated: number
        disabledCharacterIds: string[]
      }>(path + '/cast', { ids, enabled, baseUpdated: room.updated })
      change({ ...room, updated, prefs: { ...prefs, disabledCharacterIds } }, true)
    } catch (e) {
      setCastError(errorText(e))
    } finally {
      setPendingCast(undefined)
    }
  }
  const castPanel = (
    <RoomCast
      characters={bot.characters}
      disabledIds={pendingCast ?? prefs.disabledCharacterIds}
      locked={busy || !!editing}
      saving={!!pendingCast}
      error={castError}
      edit={editCast}
      toggle={togglePeople}
    />
  )
  function run(fn: () => Promise<void>) {
    warn('')
    fn().catch((e) => warn(errorText(e)))
  }
  function open(which: 'settings' | 'memory' | 'rooms' | 'context' | 'relations') {
    panel(undefined)
    pop(undefined)
    warn('')
    if (which === 'settings') showSettings()
    if (busy && (which === 'memory' || which === 'relations')) {
      warn('응답과 기억 갱신이 끝난 뒤 다시 열어 주세요.')
      return
    }
    if (which === 'memory' || which === 'relations') manage(which)
    if (which === 'rooms') list()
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
  async function send(retry = false, message = input) {
    if (busy || submitted.current || editing || (!retry && !message.trim())) return
    if (!model) {
      if (!retry) set(message)
      showSettings()
      return
    }
    submitted.current = true
    setSending(true)
    const value = message.trim()
    if (!retry) setInput('')
    warn('')
    pop(undefined)
    menu(undefined)
    bottom.current = true
    try {
      await submitJob(room, retry ? 'retry' : 'send', retry ? '' : value)
    } catch (e) {
      warn(errorText(e))
      if (!retry) setInput(getDraft(room.id).value)
    } finally {
      submitted.current = false
      setSending(false)
    }
  }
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
  const rendered =
    draft && job
      ? draft.retry
        ? messages.slice(0, job.baseCount - 1)
        : [...messages.slice(0, job.baseCount), { role: 'user', content: draft.prompt }]
      : messages
  return (
    <div className={'chat ' + (full ? 'focused' : '') + (rail && !full ? ' with-rail' : '')}>
      <div className="reading">
        <div className="chat-head row">
          <Portrait bot={bot} />
          <button className="room-title" title="캐릭터 편집" onClick={edit}>
            {room.title}
          </button>
          <button className="icon" title="캐릭터 편집" onClick={edit}>
            <Pencil size={15} />
          </button>
          <button className="icon" title="집중 모드" onClick={() => focus(!full)}>
            {full ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
          <div className="spacer" />
          <button
            className="icon"
            title="채팅 검색"
            onClick={() => {
              search(term === undefined ? '' : undefined)
              move(0)
            }}
          >
            <Search size={17} />
          </button>
          <button className="token-btn" disabled={busy} title="관계도" onClick={() => open('relations')}>
            <Network size={16} />
            <span>관계도</span>
          </button>
          <button
            className="token-btn"
            disabled={!!pendingCast}
            title="전송할 컨텍스트 미리보기"
            onClick={() => open('context')}
          >
            <Info size={16} />
            <span>컨텍스트</span>
          </button>
          <button
            className={'icon ' + (tab !== undefined ? 'active' : '')}
            title="채팅방 설정"
            onClick={() => panel(tab === undefined ? 0 : undefined)}
          >
            <SlidersHorizontal size={18} />
          </button>
          {!full && (
            <button
              className={'icon rail-toggle ' + (rail ? 'active' : '')}
              title="이야기 정보 전환"
              aria-pressed={rail}
              onClick={() => setRail(!rail)}
            >
              <PanelRight size={18} />
            </button>
          )}
        </div>
        {term !== undefined && (
          <div className="find row">
            <input
              autoFocus
              value={term}
              placeholder="메시지 검색"
              onChange={(e) => {
                search(e.target.value)
                move(0)
              }}
            />
            <span>
              {results.length ? index + 1 : 0}/{results.length}
            </span>
            <button className="icon" onClick={() => move(hit - 1)}>
              <ChevronUp size={15} />
            </button>
            <button className="icon" onClick={() => move(hit + 1)}>
              <ChevronDown size={15} />
            </button>
            <button className="icon" onClick={() => search(undefined)}>
              <X size={15} />
            </button>
          </div>
        )}
        <div
          className="scroll"
          ref={log}
          onScroll={(e) => {
            const el = e.currentTarget
            const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 95
            if (messages.length > 1 && (nearEnd || el.scrollTop < lastScroll.current))
              bottom.current = nearEnd
            lastScroll.current = el.scrollTop
            showArrow(!nearEnd)
          }}
        >
          <div className="transcript" style={{ fontSize: prefs.fontSize, lineHeight: prefs.lineHeight }}>
            <div className="opening">
              <span>첫 장면</span>
            </div>
            <WidgetChat.Provider value={{ user: prefs.userName, send: sendWidget }}>
              {!rendered.length &&
                !draft &&
                (bot.components.some((c) => c.name === 'Guidance') ? (
                  <RichText content="<Guidance />" bot={bot} />
                ) : (
                  <div className="chat-intro">
                    <h2>{bot.title}</h2>
                    <p>{bot.description}</p>
                    <span className="hint">맡고 싶은 역할과 시작할 상황을 입력해 첫 장면을 열어 보세요.</span>
                  </div>
                ))}
              {rendered.map((m, i) => (
                <article
                  id={'turn-' + i}
                  key={i}
                  className={'turn ' + m.role + (i === results[index] ? ' match' : '')}
                >
                  {m.role === 'user' && (
                    <div className="me">
                      {prefs.avatar && <img className="portrait" src={prefs.avatar} alt="" />}
                      {prefs.userName}
                    </div>
                  )}
                  {editing?.pos === i ? (
                    <div className="stack">
                      <textarea
                        autoFocus
                        rows={8}
                        value={editing.content}
                        onChange={(e) => modify({ ...editing, content: e.target.value })}
                      />
                      {staleEdit && (
                        <div className="error" role="alert">
                          편집 중 대화가 변경되었습니다. 필요한 내용을 복사한 뒤 취소하고 다시 수정하세요.
                        </div>
                      )}
                      <div className="row">
                        <button className="secondary" onClick={() => modify(undefined)}>
                          취소
                        </button>
                        <button
                          className="primary"
                          disabled={busy || staleEdit || !editing.content.trim()}
                          onClick={() =>
                            run(async () => {
                              if (
                                i < room.processed &&
                                !confirm(
                                  '이 메시지 이전의 기억으로 돌아갑니다. 기존 기억은 이력에 남습니다. 수정할까요?',
                                )
                              )
                                return
                              await update('edit', editing)
                              modify(undefined)
                            })
                          }
                        >
                          저장
                        </button>
                      </div>
                    </div>
                  ) : (
                    <RichText
                      bot={bot}
                      content={m.content}
                      dialogue={prefs.dialogue && m.role === 'assistant'}
                    />
                  )}
                  {!generating && !editing && (
                    <div className="turn-actions row" inert={!!pendingCast}>
                      {i === messages.length - 1 && i > 0 && m.role === 'assistant' && (
                        <button className="icon" title="다시 생성" onClick={() => send(true)}>
                          <RefreshCw size={15} />
                        </button>
                      )}
                      <button
                        className="icon"
                        title="메시지 수정"
                        onClick={() => modify({ pos: i, content: m.content, baseUpdated: room.updated })}
                      >
                        <Pencil size={15} />
                      </button>
                      <button className="icon" title="더 보기" onClick={() => menu(i)}>
                        <Ellipsis size={18} />
                      </button>
                      {copied === i && <CheckCheck size={14} />}
                      {more === i && (
                        <>
                          <button
                            className="dismiss"
                            aria-label="더 보기 닫기"
                            onClick={() => menu(undefined)}
                          />
                          <div className="popover">
                            {m.role === 'assistant' && (
                              <button
                                onClick={() =>
                                  run(async () => {
                                    menu(undefined)
                                    branch(await request<Room>(path + '/branch', { count: i + 1 }))
                                  })
                                }
                              >
                                <GitBranch size={15} />
                                여기서 분기
                              </button>
                            )}
                            <button
                              onClick={() =>
                                run(async () => {
                                  menu(undefined)
                                  await navigator.clipboard.writeText(m.content)
                                  copy(i)
                                  setTimeout(() => copy(-1), 1600)
                                })
                              }
                            >
                              <Copy size={15} />
                              원문 복사
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </WidgetChat.Provider>
            {draft && (
              <div className="turn">
                {draft.content ? (
                  <RichText content={draft.content} dialogue={prefs.dialogue} bot={bot} />
                ) : (
                  <span className="pending">{activeJob && jobLabel(activeJob)}…</span>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="composer-wrap">
          {away && (
            <button className="down" title="최신으로" onClick={scroll}>
              <ArrowDown size={17} />
            </button>
          )}
          {activeJob && (
            <div className="job-progress row" role="status">
              <span className="job-dot" />
              {jobLabel(activeJob)} ·{' '}
              {activeJob.stage === 'memory' ? activeJob.memoryModel : activeJob.chatModel}
              <span className="spacer" />
              <small>다른 화면에서도 계속됩니다</small>
            </div>
          )}
          {result.error ? (
            <div className="error row" role="alert">
              <span>작업 후 최신 대화를 불러오지 못했습니다. {result.error}</span>
              <button type="button" className="secondary" onClick={result.retry}>
                <RefreshCw size={14} />
                다시 불러오기
              </button>
            </div>
          ) : (
            result.pending && (
              <div className="job-progress row" role="status">
                최신 대화를 불러오는 중…
              </div>
            )
          )}
          {(error || issue) && (
            <div className="error row">
              {error || issue}
              <button
                className="icon"
                title="안내 닫기"
                onClick={() => {
                  warn('')
                  dismiss(job?.id ?? '')
                }}
              >
                <X size={15} />
              </button>
            </div>
          )}
          <div className="composer">
            <div className="row">
              <button className="icon" title="입력 도구" onClick={() => pop('plus')}>
                <Plus size={18} />
              </button>
              <textarea
                rows={1}
                aria-label="메시지"
                ref={area}
                value={activeJob?.kind === 'send' ? '' : input}
                placeholder="메시지 입력..."
                onChange={(e) => set(e.target.value)}
                disabled={generating}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    send()
                  }
                }}
              />
              {activeJob ? (
                <button
                  className="send"
                  title="생성 중지"
                  onClick={() =>
                    run(async () => {
                      await stopJob(activeJob)
                    })
                  }
                >
                  <Square size={14} fill="currentColor" />
                </button>
              ) : (
                <button
                  className="send"
                  title="보내기"
                  disabled={busy || !input.trim() || !!editing}
                  onClick={() => send()}
                >
                  <Send size={16} />
                </button>
              )}
            </div>
            <div className="quick row">
              <button disabled={busy} onClick={() => wrap('*')}>
                <Asterisk size={15} />
                행동
              </button>
              <button disabled={busy} onClick={() => wrap('"')}>
                <Quote size={12} />
                대사
              </button>
              <button disabled={busy} onClick={() => panel(2)}>
                <BookOpen size={13} />
                기억
              </button>
              <div className="spacer" />
              <QuickModels settings={settings} open={() => open('settings')} save={saveSettings} />
            </div>
            {popup && (
              <>
                <button className="dismiss" aria-label="메뉴 닫기" onClick={() => pop(undefined)} />
                <div className={'popover ' + popup}>
                  <button
                    onClick={() => {
                      pop(undefined)
                      showCast(true)
                    }}
                  >
                    <Users size={16} />
                    등장인물
                  </button>
                  <button
                    onClick={() => {
                      pop(undefined)
                      panel(1)
                    }}
                  >
                    <UserRound size={16} />
                    페르소나
                  </button>
                  <button
                    onClick={() => {
                      pop(undefined)
                      panel(3)
                    }}
                  >
                    <NotebookText size={16} />
                    채팅방 노트
                  </button>
                  <button disabled={busy} onClick={() => open('memory')}>
                    <BookOpen size={16} />
                    장기 기억 관리
                  </button>
                  <button disabled={busy} onClick={() => open('relations')}>
                    <Network size={16} />
                    관계도
                  </button>
                  <button disabled={!!pendingCast} onClick={() => open('context')}>
                    <Info size={16} />
                    컨텍스트 미리보기
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      {rail && !full && (
        <section className="story-rail" aria-label="이야기 정보">
          <button className="story-card" title="작품 편집" onClick={edit}>
            <Portrait bot={bot} />
            <span>{bot.title}</span>
          </button>
          {castPanel}
          <div className="rail-title">
            <BookOpen size={16} />
            이야기 기록
          </div>
          <div className="rail-links">
            <button disabled={busy} onClick={() => open('memory')}>
              장기 기억 <span>{room.memory.facts.length}</span>
              <ChevronRight size={15} />
            </button>
            <button disabled={busy} onClick={() => open('relations')}>
              인물 관계도 <span>{room.memory.relations.length}</span>
              <ChevronRight size={15} />
            </button>
            <button onClick={() => panel(3)}>
              채팅방 노트 <span>{prefs.notes.length + Number(!!prefs.note)}</span>
              <ChevronRight size={15} />
            </button>
          </div>
          {room.memory.summary && (
            <details className="rail-summary" open>
              <summary>최근 요약</summary>
              <p>{room.memory.summary}</p>
            </details>
          )}
          <button className="secondary" onClick={() => panel(2)}>
            <SlidersHorizontal size={15} />
            기억과 관계 지침
          </button>
        </section>
      )}
      {castModal && (
        <Modal title="이 채팅방의 등장인물" width={460} close={() => showCast(false)}>
          {castPanel}
        </Modal>
      )}
      {tab !== undefined && (
        <>
          <button className="dismiss" aria-label="설정 닫기" onClick={() => panel(undefined)} />
          <div className="session-wrap">
            <SessionPanel
              bot={bot}
              room={room}
              settings={settings}
              tab={tab}
              locked={busy}
              onSave={(prefs, title, baseUpdated) => update('prefs', { prefs, title, baseUpdated })}
              onClose={() => panel(undefined)}
              open={open}
            />
          </div>
        </>
      )}
      {memory && (
        <Modal
          title={memory === 'relations' ? '인물 관계도' : '기억 관리'}
          width={690}
          close={() => manage(undefined)}
        >
          <MemoryPanel
            room={room}
            bot={forRoom(bot, prefs)}
            settings={settings}
            relationsOnly={memory === 'relations'}
            locked={busy}
            onSave={(body) => update('memory', body)}
            onSummarize={async () => {
              await submitJob(room, 'summary')
              manage(undefined)
            }}
            onClose={() => manage(undefined)}
          />
        </Modal>
      )}
      {context && (
        <Modal title="컨텍스트 미리보기" width={760} close={() => inspect(false)}>
          <ContextPreview room={room} bot={bot} settings={settings} input={input} />
        </Modal>
      )}
    </div>
  )
}
