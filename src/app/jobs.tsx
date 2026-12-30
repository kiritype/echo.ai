import { t, locale, localizeMessage } from '../i18n/index.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowUpRight, Square, Activity, Cpu } from 'lucide-react'
import type { Library, Room } from '../../shared/types.ts'
import {
  jobLabel,
  jobModels,
  running,
  type AnswerOutcome,
  type Job,
  type JobEvent,
  type JobFeedSnapshot,
  type RouterRevision,
} from '../../shared/jobs.ts'
import {
  answerRequest,
  type AnswerTarget,
  ConflictError,
  errorText,
  HistoryShortfallError,
  PinShortfallError,
  RequestRejectedError,
  request,
} from '../shared/api/api.ts'
import { lastPair } from '../../shared/chat/conversationPair.ts'
import { indexRecent, type RecentRoom } from '../../shared/chat/transcriptPage.ts'
import { RouteLink } from '../shared/ui/RouteLink.tsx'

export async function readChatRoom(id: string, keepHistory = false) {
  // A saved one-shot choice must be revalidated against both original texts.
  const full = keepHistory || onceDrafts.has(id)
  return indexRecent(await request<RecentRoom>('rooms/' + id + (full ? '' : '?view=recent')))
}

const listeners = new Set<() => void>()
const initial: Job[] = []
let all = initial
const active = new Map<string, Job>()
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function notify() {
  for (const fn of listeners) fn()
}
export function useRoomJob(roomId: string) {
  return useSyncExternalStore(subscribe, () => active.get(roomId))
}

// A terminal event has no transcript. Keep writes locked until the committed
// room is loaded. Each reconnect/poll supplies a new snapshot, even for the
// same job ID, so a failed fetch gets another chance without resubmitting it.
export function useJobResult(
  job: Job | undefined,
  change: (room: Room) => void,
  keepHistory?: { current: boolean },
) {
  const [loaded, setLoaded] = useState('')
  const [failure, fail] = useState<{ snapshot: Job; message: string }>()
  const pending = job && !running(job) && job.id !== loaded ? job : undefined
  // Leave the last visible draft mounted while the committed transcript is
  // loading. Never carry draft text between rooms, retries or failed saves.
  const previous = useRef<Job | undefined>(undefined)
  const preview =
    pending?.saved && previous.current?.roomId === pending.roomId && previous.current.id === pending.id
      ? previous.current
      : undefined
  useLayoutEffect(() => {
    previous.current = running(job) ? job : preview
  }, [job, preview])
  const error = pending && failure?.snapshot === pending ? failure.message : ''
  const loadId = error ? undefined : pending?.id
  useEffect(() => {
    if (!pending || !loadId) return
    let live = true
    readChatRoom(pending.roomId, keepHistory?.current)
      .then(async (value) => {
        // The user can open memory or scroll up during the recent-page fetch.
        // Do not replace a mounted editor with a partial transcript.
        if (live && value.partial && keepHistory?.current) value = await readChatRoom(pending.roomId, true)
        if (!live) return
        change(value)
        setLoaded(loadId)
        fail(undefined)
      })
      .catch((e) => {
        if (live)
          fail({
            snapshot: pending,
            message: errorText(e) || t('common.checkConnection'),
          })
      })
    return () => {
      live = false
    }
    // Don't interrupt slow requests on every poll. If a new snapshot arrived
    // during a failed request, the failure change also triggers the retry.
  }, [loadId, failure])
  return { pending: !!pending, preview, error, retry: () => fail(undefined) }
}

// Each room can have one retry target in this tab. Room navigation unmounts
// Chat, so only discard a draft after seeing its own room's target change.
type RetryDraft = {
  versionId?: string
  inputId: string
  answerId: string
  input: string
  answer: string
  text: string
  jobId?: string
}
const retryDrafts = new Map<string, RetryDraft>()

export function getRetryDraft(room: Room) {
  const target = lastPair(room)
  const draft = retryDrafts.get(room.id)
  // Edits and replacements can keep the message ID. A room-only preference
  // change, on the other hand, should re-estimate without losing typed text.
  if (
    draft &&
    draft.answerId === target?.answerId &&
    draft.versionId === room.answerVersions?.[target.answerId]?.id &&
    draft.inputId === target.inputId &&
    draft.input === room.messages.at(-2)?.content &&
    draft.answer === room.messages.at(-1)?.content
  )
    return draft
}
export function putRetryDraft(room: Room, text?: string) {
  const target = lastPair(room)
  if (text !== undefined && target)
    retryDrafts.set(room.id, {
      inputId: target.inputId,
      answerId: target.answerId,
      versionId: room.answerVersions?.[target.answerId]?.id,
      input: room.messages[target.pos].content,
      answer: room.messages[target.pos + 1].content,
      text,
    })
  else retryDrafts.delete(room.id)
  notify()
}
export function useRetryDraft(room: Room) {
  const draft = useSyncExternalStore(
    subscribe,
    () => retryDrafts.get(room.id),
    () => undefined,
  )
  const current = draft && getRetryDraft(room)
  useAnswerRecovery(room.id, current?.jobId)
  useEffect(() => {
    if (draft && draft === retryDrafts.get(room.id) && !current) {
      retryDrafts.delete(room.id)
      notify()
    }
  }, [room.id, draft, current])
  return { guidance: current?.text, edit: (text?: string) => putRetryDraft(room, text) }
}

// Keep choices in this tab. IDs survive a reroll, so validate both texts as well.
type OnceChoice = { id: string; input: string; answer: string; turn: number; versionId?: string }
type OnceDraft = { choices: OnceChoice[]; jobId?: string }
const onceDrafts = new Map<string, OnceDraft>()
function choicesFor(room: Room, ids: string[]) {
  const choices: OnceChoice[] = []
  let turn = 0
  for (let i = 0; i < room.messages.length && choices.length < ids.length; i++) {
    if (room.messages[i].role !== 'user') continue
    turn++
    const id = room.messageIds?.[i + 1]
    if (id && room.messages[i + 1]?.role === 'assistant' && ids.includes(id))
      choices.push({
        id,
        input: room.messages[i].content,
        answer: room.messages[i + 1].content,
        versionId: room.answerVersions?.[id]?.id,
        turn,
      })
  }
  return choices
}
function validChoices(room: Room, draft: OnceDraft) {
  const live = choicesFor(
    room,
    draft.choices.map((c) => c.id),
  )
  return live.filter((c) =>
    draft.choices.some(
      (old) =>
        c.id === old.id && c.versionId === old.versionId && c.input === old.input && c.answer === old.answer,
    ),
  )
}
export function setOnceRecall(room: Room, ids: string[]) {
  const choices = choicesFor(room, ids)
  if (choices.length) onceDrafts.set(room.id, { choices })
  else onceDrafts.delete(room.id)
  notify()
}
export function useOnceRecall(room: Room) {
  const draft = useSyncExternalStore(
    subscribe,
    () => onceDrafts.get(room.id),
    () => undefined,
  )
  const choices = useMemo(() => (draft ? validChoices(room, draft) : []), [draft, room])
  useEffect(() => {
    if (draft && onceDrafts.get(room.id) === draft && choices.length !== draft.choices.length) {
      if (choices.length) onceDrafts.set(room.id, { ...draft, choices })
      else onceDrafts.delete(room.id)
      notify()
    }
  }, [draft, room.id, choices])
  return useMemo(
    () => ({
      ids: choices.map((c) => c.id),
      turns: choices.map((c) => c.turn),
    }),
    [choices],
  )
}

// An encrypted library must not leave unencrypted drafts in browser storage.
// While the POST is unresolved, value is its immutable recovery copy. next
// tracks edits separately, including an intentional edit back to an empty string.
type Draft = {
  value: string
  pending?: string
  next?: string
  retained?: string[]
  choice?: { expectedVersionId: string; ordinal: number }
}
const emptyDraft: Draft = { value: '' }
const fallback = new Map<string, Draft>()
const posting = new Set<string>()
let memoryOnly = false
export function protectDrafts(encrypted: boolean, locked: boolean) {
  if (locked) {
    retryDrafts.clear()
    onceDrafts.clear()
    fallback.clear()
    posting.clear()
    active.clear()
    all = initial
  }
  memoryOnly = encrypted || locked
  if (memoryOnly) {
    try {
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith('echo-input-')) sessionStorage.removeItem(key)
      }
    } catch {
      /* Storage can be disabled. */
    }
  }
}
export function getDraft(roomId: string): Draft {
  const found = fallback.get(roomId)
  if (found) return found
  if (memoryOnly) return emptyDraft
  try {
    const draft = JSON.parse(sessionStorage.getItem('echo-input-' + roomId) ?? 'null')
    if (
      typeof draft?.value === 'string' &&
      (draft.pending === undefined || typeof draft.pending === 'string') &&
      (draft.next === undefined || typeof draft.next === 'string') &&
      (draft.retained === undefined ||
        (Array.isArray(draft.retained) && draft.retained.every((text: unknown) => typeof text === 'string')))
    ) {
      fallback.set(roomId, draft)
      return draft
    }
  } catch {
    /* Storage can be disabled. */
  }
  return emptyDraft
}
function writeDraft(id: string, draft: Draft) {
  fallback.set(id, draft)
  notify()
  if (memoryOnly) return
  try {
    if (draft.value || draft.pending || draft.retained?.length)
      sessionStorage.setItem('echo-input-' + id, JSON.stringify(draft))
    else sessionStorage.removeItem('echo-input-' + id)
  } catch {
    /* Still retained during in-app navigation. */
  }
}

// A recovered draft should still follow the reply it was written for. Store
// only a stable version reference, under the same protection as the draft.
export function draftChoice(room: Room) {
  const { choice, value, pending } = getDraft(room.id)
  const position = room.count - 1
  const answerId = room.messageIds?.[position]
  const current = answerId && room.answerVersions?.[answerId]
  if (
    (value || pending) &&
    choice &&
    answerId &&
    current &&
    choice.expectedVersionId === current.id &&
    Number.isSafeInteger(choice.ordinal) &&
    choice.ordinal >= 1 &&
    choice.ordinal <= current.total &&
    choice.ordinal !== current.ordinal
  )
    return { position, answerId, expectedVersionId: current.id, ordinal: choice.ordinal }
}

export function rememberDraftChoice(id: string, choice?: Draft['choice']) {
  const draft = getDraft(id)
  if (
    draft.choice?.expectedVersionId === choice?.expectedVersionId &&
    draft.choice?.ordinal === choice?.ordinal
  )
    return
  writeDraft(id, { ...draft, choice })
}

export function putDraft(id: string, value: string, pending?: string) {
  const draft = getDraft(id)
  writeDraft(
    id,
    draft.pending && !pending
      ? { ...draft, next: value }
      : { value, pending, retained: draft.retained, choice: draft.choice },
  )
}

export function resolveDraft(id: string, text: string, restore: boolean) {
  const draft = getDraft(id)
  if (draft.pending || !draft.retained?.includes(text)) return
  const retained = draft.retained.filter((s) => s !== text)
  if (restore && draft.value.trim() && draft.value !== text && !retained.includes(draft.value))
    retained.unshift(draft.value)
  writeDraft(id, { value: restore ? text : draft.value, retained, choice: draft.choice })
}

function finishDraft(roomId: string, id: string, saved: boolean) {
  const draft = getDraft(roomId)
  if (draft.pending !== id) return
  const value = draft.next ?? (saved ? '' : draft.value)
  const retained = draft.retained ?? []
  const keep = !saved && draft.value.trim() && draft.value !== value && !retained.includes(draft.value)
  writeDraft(roomId, {
    value,
    retained: keep ? [draft.value, ...retained] : retained,
    choice: saved ? undefined : draft.choice,
  })
}

function settleAnswer(roomId: string, id: string, saved: boolean) {
  if (saved && id === onceDrafts.get(roomId)?.jobId) onceDrafts.delete(roomId)
  const retry = retryDrafts.get(roomId)
  if (retry?.jobId === id) {
    if (saved) retryDrafts.delete(roomId)
    else retryDrafts.set(roomId, { ...retry, jobId: undefined })
  }
  finishDraft(roomId, id, saved)
}
function settle(job: Job) {
  if (job.saved || !running(job)) settleAnswer(job.roomId, job.id, job.saved)
}

export async function checkAnswer(roomId: string, id: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ roomId, jobId: id })
  const { status } = await request<AnswerOutcome>('jobs?' + query, undefined, signal)
  if (!signal?.aborted && (status === 'saved' || status === 'failed')) {
    settleAnswer(roomId, id, status === 'saved')
    notify()
  }
  return status
}

function useAnswerRecovery(roomId: string, id?: string) {
  // Skip the lookup while the POST is still in flight or this job is in
  // the live feed. A new snapshot retries a missed lookup on reconnect.
  const snapshot = useSyncExternalStore(
    subscribe,
    () => (id && !posting.has(id) && active.get(roomId)?.id !== id ? all : undefined),
    () => undefined,
  )
  const [unknown, setUnknown] = useState<string>()
  useEffect(() => {
    if (!id || !snapshot) return
    const controller = new AbortController()
    const { signal } = controller
    checkAnswer(roomId, id, signal)
      .catch(() => 'unknown')
      .then((status) => {
        if (!signal.aborted) setUnknown(status === 'unknown' ? id : undefined)
      })
    return () => controller.abort()
  }, [roomId, id, snapshot])
  return !!id && !!snapshot && unknown === id
}

export function useMessageDraft(roomId: string) {
  const draft = useSyncExternalStore(
    subscribe,
    () => getDraft(roomId),
    () => emptyDraft,
  )
  const id = draft.pending
  const unknown = useAnswerRecovery(roomId, id)
  function resolve(restore: boolean) {
    if (id) finishDraft(roomId, id, !restore)
  }
  return {
    input: id ? (draft.next ?? '') : draft.value,
    retained: draft.retained,
    pending: !!id,
    recovery: unknown ? resolve : undefined,
  }
}
function accept(event: JobEvent) {
  if ('delta' in event) {
    const job = active.get(event.roomId)
    if (job?.id !== event.id || !running(job)) return
    // Only the visible conversation needs to render token updates.
    active.set(job.roomId, { ...job, text: (job.text ?? '') + event.delta })
  } else {
    if ('snapshot' in event) {
      active.clear()
      for (const job of event.snapshot) {
        active.set(job.roomId, job)
        settle(job)
      }
    } else if ('removed' in event) {
      active.delete(event.removed)
      onceDrafts.delete(event.removed)
      retryDrafts.delete(event.removed)
      writeDraft(event.removed, emptyDraft)
    } else {
      const job = event.job
      const old = active.get(job.roomId)
      if (
        old &&
        (old.started > job.started ||
          (old.id === job.id && (!running(old) || (old.stage === 'memory' && job.stage === 'answer'))))
      )
        return
      if (
        old?.id === job.id &&
        job.stage === 'answer' &&
        old.text &&
        old.text.length > (job.text?.length ?? 0)
      )
        job.text = old.text
      active.set(job.roomId, job)
      settle(job)
    }
    all = [...active.values()].sort((a, b) => b.started - a.started)
  }
  notify()
}
export function useJobFeed() {
  const [connected, setConnected] = useState(false)
  const [router, setRouter] = useState<RouterRevision>()
  const jobs = useSyncExternalStore(subscribe, () => all)
  useEffect(() => {
    const feed = new EventSource('/api/jobs/events')
    let timer: number | undefined,
      closed = false
    let epoch = 0
    let assignment: string | undefined
    function syncRouter(next: RouterRevision) {
      // Another tab or a paired phone may have switched the active connection.
      if (assignment && assignment !== next.assignment)
        window.dispatchEvent(new Event('echo-refresh-library'))
      assignment = next.assignment
      setRouter(next)
    }
    feed.addEventListener('router', (e) => {
      if (closed) return
      ++epoch
      syncRouter(JSON.parse(e.data).router)
    })
    async function recover() {
      const ticket = ++epoch
      try {
        const state = await request<JobFeedSnapshot>('jobs?feed=1')
        if (!closed && ticket === epoch) {
          accept(state)
          syncRouter(state.router)
        }
      } catch {
        /* EventSource retries automatically. */
      }
    }
    feed.onmessage = (e) => {
      if (closed) return
      ++epoch
      window.clearInterval(timer)
      timer = undefined
      const event: JobEvent | JobFeedSnapshot = JSON.parse(e.data)
      if ('router' in event) syncRouter(event.router)
      accept(event)
      setConnected(true)
    }
    feed.onerror = () => {
      if (closed) return
      window.dispatchEvent(new Event('echo-session-check'))
      setConnected(false)
      if (timer === undefined) {
        void recover()
        timer = window.setInterval(recover, 1800)
      }
    }
    return () => {
      closed = true
      window.clearInterval(timer)
      feed.close()
    }
  }, [])
  return { jobs, connected, router }
}
export async function submitJob(
  room: Room,
  kind: Job['kind'],
  value = '',
  options: {
    retryGuidance?: string
    allowNoHistory?: boolean
    continuation?: boolean
    answerSelection?: AnswerTarget
  } = {},
) {
  const jobId = crypto.randomUUID()
  const isSend = kind === 'send'
  const once = kind === 'summary' ? undefined : onceDrafts.get(room.id)
  const onceIds = once && validChoices(room, once).map((c) => c.id)
  if (once) once.jobId = jobId
  if (kind !== 'summary') posting.add(jobId)
  // Keep the recovery token but never replace a draft with an automatic prompt.
  if (isSend) putDraft(room.id, options.continuation ? getDraft(room.id).value : value, jobId)
  const retryDraft = kind === 'retry' && getRetryDraft(room)
  if (retryDraft) {
    retryDrafts.set(room.id, { ...retryDraft, jobId })
    notify()
  }
  try {
    const result = await request<Job>('rooms/' + room.id + (kind === 'summary' ? '/summarize' : '/send'), {
      jobId,
      background: true,
      count: room.count,
      ...answerRequest(
        room,
        isSend ? value.trim() : '',
        kind === 'retry' ? (options.retryGuidance ?? '') : undefined,
        onceIds,
        isSend && options.continuation,
        isSend ? options.answerSelection : undefined,
      ),
      allowNoHistory: kind !== 'summary' && options.allowNoHistory ? true : undefined,
    })
    const old = active.get(room.id)
    if (old?.id !== jobId) accept({ job: result })
  } catch (e) {
    if (
      e instanceof HistoryShortfallError ||
      e instanceof PinShortfallError ||
      e instanceof ConflictError ||
      e instanceof RequestRejectedError
    ) {
      // This request is rejected before the server starts a job.
      if (kind !== 'summary') settleAnswer(room.id, jobId, false)
      throw e
    }
    if (active.get(room.id)?.id === jobId) return
    if ((isSend && getDraft(room.id).pending === jobId) || kind === 'retry') {
      // A lost acknowledgement must not cause us to repeat a model call.
      try {
        const snapshot = await request<Job[]>('jobs')
        const accepted = snapshot.find((item) => item.roomId === room.id && item.id === jobId)
        if (accepted) {
          accept({ job: accepted })
          return
        }
      } catch {
        /* Retain the draft until reconnected. */
      }
    }
    throw e
  } finally {
    if (posting.delete(jobId)) notify()
  }
}
export const stopJob = (job: Job) => request('rooms/' + job.roomId + '/stop', { jobId: job.id })
export function JobList({
  library,
  jobs,
  chat,
  connected,
}: {
  library: Pick<Library, 'rooms'>
  jobs: Job[]
  chat: (id: string) => void
  connected: boolean
}) {
  const [error, warn] = useState('')
  const rooms = new Map(library.rooms.map((r) => [r.id, r]))
  return (
    <section className="stack job-list">
      <div className="row">
        <Activity size={20} />
        <strong role="status">{connected ? t('app.liveConnected') : t('app.reconnecting')}</strong>
      </div>
      <p className="hint">{t('app.activityHint')}</p>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {!jobs.length && <div className="panel hint">{t('app.noTasks')}</div>}
      {jobs
        .slice()
        .sort((a, b) => Number(running(b)) - Number(running(a)))
        .map((job) => (
          <div className="job-item" key={job.id}>
            <div className="row">
              <RouteLink to={'chat/' + job.roomId} activate={() => chat(job.roomId)} className="job-link">
                {rooms.get(job.roomId)?.title || t('chat.open')}
                <ArrowUpRight size={15} />
              </RouteLink>
              <span className="spacer" />
              <span className="job-state">{t(jobLabel(job))}</span>
              {running(job) && (
                <button className="secondary" onClick={() => stopJob(job).catch((e) => warn(errorText(e)))}>
                  <Square size={13} />
                  {t('common.stop')}
                </button>
              )}
            </div>
            <small>
              {new Date(job.started).toLocaleString(locale())} ·{' '}
              {job.kind === 'retry'
                ? t('chat.regenerate')
                : job.kind === 'summary'
                  ? t('memory.manualEntry')
                  : t('chat.sendMessage')}
              {job.saved ? t('app.conversationSavedSuffix') : ''}
            </small>
            <small className="row">
              <Cpu size={14} />
              {jobModels(job, t)}
            </small>
            {job.issue && <p className="error">{localizeMessage(job.issue)}</p>}
          </div>
        ))}
    </section>
  )
}
