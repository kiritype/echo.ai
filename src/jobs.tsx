import { useEffect, useState, useSyncExternalStore } from 'react'
import { ArrowUpRight, Square, Activity, Cpu } from 'lucide-react'
import type { Library, Room } from '../shared.ts'
import { jobLabel, running, type Job, type JobEvent } from '../jobs.ts'
import { errorText, request } from './api.ts'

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
export function useJobResult(job: Job | undefined, change: (room: Room) => void) {
  const [loaded, setLoaded] = useState('')
  const [failure, fail] = useState<{ snapshot: Job; message: string }>()
  const pending = job && !running(job) && job.id !== loaded ? job : undefined
  const error = pending && failure?.snapshot === pending ? failure.message : ''
  const loadId = error ? undefined : pending?.id
  useEffect(() => {
    if (!pending || !loadId) return
    let live = true
    request<Room>('rooms/' + pending.roomId)
      .then((value) => {
        if (!live) return
        change(value)
        setLoaded(loadId)
        fail(undefined)
      })
      .catch((e) => {
        if (live) fail({ snapshot: pending, message: errorText(e) || '연결을 확인하세요.' })
      })
    return () => {
      live = false
    }
    // Don't interrupt slow requests on every poll. If a new snapshot arrived
    // during a failed request, the failure change also triggers the retry.
  }, [loadId, failure])
  return { pending: !!pending, error, retry: () => fail(undefined) }
}

// An encrypted library must not leave unencrypted drafts in browser storage.
type Draft = { value: string; pending?: string; count?: number }
const fallback = new Map<string, Draft>()
let memoryOnly = false
export function protectDrafts(encrypted: boolean, locked: boolean) {
  if (locked) {
    fallback.clear()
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
  if (memoryOnly) return { value: '' }
  try {
    const draft = JSON.parse(sessionStorage.getItem('echo-input-' + roomId) ?? 'null')
    if (typeof draft?.value === 'string') return draft
  } catch {
    /* Storage can be disabled. */
  }
  return { value: '' }
}
export function putDraft(id: string, value: string, pending?: string, count?: number) {
  const draft = { value, pending, count }
  fallback.set(id, draft)
  if (memoryOnly) return
  try {
    if (value) sessionStorage.setItem('echo-input-' + id, JSON.stringify(draft))
    else sessionStorage.removeItem('echo-input-' + id)
  } catch {
    /* Still retained during in-app navigation. */
  }
}
function settle(job: Job) {
  const draft = getDraft(job.roomId)
  if (draft.pending === job.id && (!running(job) || job.saved))
    putDraft(job.roomId, job.saved ? '' : draft.value)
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
      putDraft(event.removed, '')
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
  const jobs = useSyncExternalStore(subscribe, () => all)
  useEffect(() => {
    const feed = new EventSource('/api/jobs/events')
    let timer: number | undefined,
      closed = false
    let epoch = 0
    async function recover() {
      const ticket = ++epoch
      try {
        const snapshot = await request<Job[]>('jobs')
        if (!closed && ticket === epoch) accept({ snapshot })
      } catch {
        /* EventSource retries automatically. */
      }
    }
    feed.onmessage = (e) => {
      if (closed) return
      ++epoch
      window.clearInterval(timer)
      timer = undefined
      accept(JSON.parse(e.data))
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
  return { jobs, connected }
}
export async function submitJob(room: Room, kind: Job['kind'], value = '') {
  const jobId = crypto.randomUUID()
  const isSend = kind === 'send'
  if (isSend) putDraft(room.id, value, jobId, room.count)
  try {
    const result = await request<Job>('rooms/' + room.id + (kind === 'summary' ? '/summarize' : '/send'), {
      jobId,
      background: true,
      baseUpdated: room.updated,
      count: room.count,
      content: value,
      retry: kind === 'retry',
    })
    const old = active.get(room.id)
    if (old?.id !== jobId) accept({ job: result })
  } catch (e) {
    if (isSend && getDraft(room.id).pending === jobId && active.get(room.id)?.id !== jobId) {
      // A lost acknowledgement must not cause us to repeat a model call.
      try {
        const snapshot = await request<Job[]>('jobs')
        const accepted = snapshot.find((item) => item.id === jobId)
        if (accepted) {
          accept({ job: accepted })
          return
        }
        putDraft(room.id, value)
      } catch {
        /* Retain the draft until reconnected. */
      }
    }
    throw e
  }
}
export const stopJob = (job: Job) => request('rooms/' + job.roomId + '/stop', { jobId: job.id })
export function JobList({
  library,
  jobs,
  chat,
  connected,
}: {
  library: Library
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
        <h2>처리 현황</h2>
        <span className="spacer" />
        <small>{connected ? '실시간 연결됨' : '다시 연결 중…'}</small>
      </div>
      <p className="hint">
        채팅방별 최근 작업입니다. 다른 화면으로 이동해도 로컬 서버가 실행 중이면 작업을 계속합니다. 모델
        변경은 다음 요청부터 적용됩니다.
      </p>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {!jobs.length && <div className="panel hint">아직 요청한 작업이 없습니다.</div>}
      {jobs
        .slice()
        .sort((a, b) => Number(running(b)) - Number(running(a)))
        .map((job) => (
          <div className="job-item" key={job.id}>
            <div className="row">
              <button onClick={() => chat(job.roomId)} className="job-link">
                {rooms.get(job.roomId)?.title || '채팅방 열기'}
                <ArrowUpRight size={15} />
              </button>
              <span className="spacer" />
              <span className="job-state">{jobLabel(job)}</span>
              {running(job) && (
                <button className="secondary" onClick={() => stopJob(job).catch((e) => warn(errorText(e)))}>
                  <Square size={13} />
                  중지
                </button>
              )}
            </div>
            <small>
              {new Date(job.started).toLocaleString('ko-KR')} ·{' '}
              {job.kind === 'retry' ? '다시 생성' : job.kind === 'summary' ? '수동 기록' : '메시지 전송'}
              {job.saved ? ' · 대화 저장됨' : ''}
            </small>
            <small className="row">
              <Cpu size={14} />
              {job.kind !== 'summary' && '대화 ' + job.chatModel + ' · '}기억 {job.memoryModel}
            </small>
            {job.issue && <p className="error">{job.issue}</p>}
          </div>
        ))}
    </section>
  )
}
