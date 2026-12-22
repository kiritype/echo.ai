import { randomUUID } from 'node:crypto'
import type { UsageEntry } from '../../shared/securityTypes.ts'
import type { Response } from 'express'
import type { AnswerOutcome, Job, JobEvent, JobFeedSnapshot, RouterRevision } from '../../shared/jobs.ts'
import { connectedSettings, runsLocally } from '../../shared/models/modelRoutes.ts'
import { memoryInterval, type ModelConfig, type Room, type Settings } from '../../shared/types.ts'
import type { Store } from '../storage/store.ts'
import { jobJournalSchema } from './jobJournal.ts'

/** A single GPU is shared between rooms. Never hold it while waiting for a cloud response. */
class LocalQueue {
  private occupied = false
  private waiting = new Set<() => void>()
  async take(signal: AbortSignal) {
    signal.throwIfAborted()
    if (!this.occupied) {
      this.occupied = true
      return
    }
    await new Promise<void>((resolve, reject) => {
      const enter = () => {
        signal.removeEventListener('abort', cancel)
        resolve()
      }
      const cancel = () => {
        this.waiting.delete(enter)
        reject(signal.reason)
      }
      signal.addEventListener('abort', cancel, { once: true })
      this.waiting.add(enter)
    })
  }
  get busy() {
    return this.occupied
  }
  release() {
    const next = this.waiting.values().next().value
    if (next) {
      this.waiting.delete(next)
      next()
    } else this.occupied = false
  }
}

export type Work = {
  signal: AbortSignal
  delta: (part: string) => void
  commitAnswer: (save: () => string | undefined | void) => void
  run: <T>(stage: 'answer' | 'memory', config: ModelConfig, fn: () => Promise<T>) => Promise<T>
}
type StreamEvent =
  { delta: string } | { summarizing: true } | { warning: string } | { done: true } | { error: string }
type Task = { job: Job; controller: AbortController; connections: string[] }

export class JobManager {
  private store: Store
  private local = new LocalQueue()
  private sceneModels = new Set<ModelConfig>()
  private active = new Map<string, Task>()
  private unrecorded = new Map<string, Job>()
  private clients = new Set<Response>()
  private usage?: (entry: UsageEntry) => void
  private router: RouterRevision = { assignment: randomUUID(), completed: 0 }
  private invalidateCredits?: () => void
  constructor(store: Store, usage?: (entry: UsageEntry) => void, invalidateCredits?: () => void) {
    this.invalidateCredits = invalidateCredits
    this.usage = usage
    this.store = store
    // One status per room. Never resume a potentially billed call on process restart.
    store.db.exec(jobJournalSchema)
    const unfinished = store.db
      .prepare("SELECT body FROM room_jobs WHERE json_extract(body,'$.stage') IN ('answer','memory')")
      .all()
    for (const row of unfinished) {
      const job = JSON.parse(String(row.body)) as Job
      this.record({
        ...job,
        queued: false,
        stage: 'stopped',
        ended: Date.now(),
        issue: job.saved
          ? '서버 재시작 전에 대화는 저장됐습니다. 기억 갱신 상태를 확인하세요.'
          : '서버가 다시 시작되어 이전 작업이 중단되었습니다.',
      })
    }
  }
  private record(job: Job) {
    const { prompt: _prompt, text: _text, imageId: _image, replyId: _reply, ...metadata } = job
    this.store.write(() =>
      this.store.db
        .prepare(
          'INSERT INTO room_jobs(room_id,body) VALUES(?,?) ON CONFLICT(room_id) DO UPDATE SET body=excluded.body',
        )
        .run(job.roomId, JSON.stringify(metadata)),
    )
  }
  get busy() {
    return this.active.size !== 0
  }
  private media = new AbortController()
  get mediaSignal() {
    return this.media.signal
  }
  streamingReply(id: string) {
    // job.id can be supplied by the client. Only accept our own fresh ID.
    for (const { job, controller } of this.active.values()) {
      if (job.imageId === id && !controller.signal.aborted) return { job, signal: controller.signal }
    }
  }
  disconnect() {
    this.media.abort()
    this.media = new AbortController()
    for (const { job } of this.active.values()) if (job.imageId) job.imageId = randomUUID()
    for (const res of this.clients) res.end()
    this.clients.clear()
  }
  snapshot() {
    return this.store.db
      .prepare("SELECT room_id,body FROM room_jobs ORDER BY json_extract(body,'$.started') DESC")
      .all()
      .map(
        (row) =>
          this.active.get(String(row.room_id))?.job ??
          this.unrecorded.get(String(row.room_id)) ??
          (JSON.parse(String(row.body)) as Job),
      )
  }
  has(roomId: string) {
    return this.active.has(roomId)
  }
  outcome(roomId: string, id: string): AnswerOutcome {
    const job = this.active.get(roomId)?.job
    if (job?.id === id) return { status: job.saved ? 'saved' : 'running' }
    const row = this.store.db
      .prepare(
        `SELECT saved FROM answer_outcomes WHERE room_id=? AND job_id=?
         UNION ALL SELECT json_extract(body,'$.saved') FROM room_jobs
           WHERE room_id=? AND json_extract(body,'$.id')=?`,
      )
      .get(roomId, id, roomId, id)
    return { status: !row ? 'unknown' : row.saved ? 'saved' : 'failed' }
  }
  usesConnection(id: string) {
    return (
      [...this.active.values()].some((t) => t.connections.includes(id)) ||
      [...this.sceneModels].some((model) => model.connectionId === id)
    )
  }
  // A scene can run after the reply was committed. Share the local slot but
  // never install a second foreground chat job or change the saved answer.
  async runScene<T>(model: ModelConfig, signal: AbortSignal, run: () => Promise<T>) {
    const local = runsLocally(model)
    if (local) await this.local.take(signal)
    this.sceneModels.add(model)
    try {
      signal.throwIfAborted()
      if (!local)
        this.usage?.({ at: Date.now(), provider: model.provider, model: model.model, role: 'scene' })
      return await run()
    } finally {
      this.sceneModels.delete(model)
      if (local) this.local.release()
      if (model.provider === 'openrouter') {
        this.invalidateCredits?.()
        this.router = { ...this.router, completed: this.router.completed + 1 }
        this.emit({ router: this.router })
      }
    }
  }
  stop(roomId: string, id: string) {
    const task = this.active.get(roomId)
    if (!task || task.job.id !== id) throw new Error('이미 종료되었거나 다른 작업입니다.')
    task.controller.abort()
  }
  feedSnapshot(): JobFeedSnapshot {
    return { snapshot: this.snapshot(), router: this.router }
  }
  routerChanged() {
    this.router = { assignment: randomUUID(), completed: 0 }
    this.emit({ router: this.router })
  }
  subscribe(res: Response) {
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
    res.write('data: ' + JSON.stringify(this.feedSnapshot()) + '\n\n')
    this.clients.add(res)
    const timer = setInterval(() => res.write(': keep-alive\n\n'), 20000)
    res.on('close', () => {
      clearInterval(timer)
      this.clients.delete(res)
    })
  }
  private emit(event: JobEvent | { router: RouterRevision }) {
    if (!this.clients.size) return
    const line = ('router' in event ? 'event: router\n' : '') + 'data: ' + JSON.stringify(event) + '\n\n'
    for (const client of this.clients) {
      // A stalled reader can reconnect to a fresh snapshot.
      if (client.writableLength > 2_000_000) client.destroy()
      else if (!client.destroyed) client.write(line)
    }
  }
  removed(roomId: string) {
    this.unrecorded.delete(roomId)
    this.emit({ removed: roomId })
  }
  start(
    room: Room,
    settings: Settings,
    kind: Job['kind'],
    prompt: string,
    id: string | undefined,
    task: (work: Work) => Promise<void>,
    describe: (error: unknown) => string,
    stream?: (part: StreamEvent) => void,
  ) {
    if (this.has(room.id)) throw new Error('이 채팅방은 이미 작업 중입니다.')
    const memory = settings.separate ? settings.memory : settings.chat
    const job: Job = {
      roomId: room.id,
      id: id ?? randomUUID(),
      kind,
      prompt,
      text: '',
      ...(kind !== 'summary' && room.prefs.externalImages !== false ? { imageId: randomUUID() } : {}),
      baseCount: room.count,
      stage: kind === 'summary' ? 'memory' : 'answer',
      queued: false,
      saved: false,
      started: Date.now(),
      chatModel: settings.chat.model,
      memoryModel: memory.model,
      requested: [],
    }
    if (id && this.outcome(room.id, id).status !== 'unknown') throw new Error('이미 처리한 요청입니다.')
    const controller = new AbortController()
    const { signal } = controller
    // Archive the previous answer's commit bit atomically with the new job.
    // Keep neither message text nor retry instructions in the lookup table.
    this.store.write(() => {
      this.store.db
        .prepare(
          `INSERT INTO answer_outcomes (room_id,job_id,saved)
           SELECT room_id,json_extract(body,'$.id'),json_extract(body,'$.saved')
           FROM room_jobs WHERE room_id=? AND json_extract(body,'$.kind') IN ('send','retry')`,
        )
        .run(room.id)
      this.record(job)
    })
    this.unrecorded.delete(room.id)
    const slots = connectedSettings(settings)
    const connections = [
      ...(kind === 'summary' ? [] : [slots.chat]),
      ...(kind === 'summary' || memoryInterval(room.prefs, settings) > 0
        ? [slots.separate ? slots.memory : slots.chat]
        : []),
    ]
    this.active.set(room.id, {
      job,
      controller,
      connections: connections.flatMap((c) => (c.connectionId ? [c.connectionId] : [])),
    })
    const announce = () => this.emit({ job })
    announce()
    const work: Work = {
      signal,
      commitAnswer: (save) => {
        const replyId = this.store.transaction(() => {
          const id = save()
          this.record({ ...job, saved: true })
          return id
        })
        if (replyId) job.replyId = replyId
        job.saved = true
      },
      delta: (delta) => {
        if (signal.aborted) return
        job.text += delta
        this.emit({ roomId: room.id, id: job.id, delta })
        stream?.({ delta })
      },
      run: async (stage, config, fn) => {
        signal.throwIfAborted()
        const local = runsLocally(config)
        const changed = stage !== job.stage
        job.stage = stage
        job.queued = local && this.local.busy
        if (changed) stream?.({ summarizing: true })
        if (job.queued) {
          this.record(job)
          announce()
        }
        if (local) await this.local.take(signal)
        try {
          signal.throwIfAborted()
          job.queued = false
          if (!local)
            this.usage?.({
              at: Date.now(),
              provider: config.provider,
              model: config.model,
              role: stage === 'answer' ? 'chat' : 'memory',
            })
          // Only mark the stage once the model call can actually start.
          // A cancelled queue entry and a failed memory preflight stay unmarked.
          const requested = [...(job.requested ?? []), stage]
          this.record({ ...job, requested })
          job.requested = requested
          announce()
          if (config.provider !== 'openrouter') return await fn()
          try {
            return await fn()
          } finally {
            // Even a failed or cancelled stream can be billable. Notify once per
            // provider request, independently of the following memory update.
            this.invalidateCredits?.()
            this.router = {
              ...this.router,
              completed: this.router.completed + 1,
            }
            this.emit({ router: this.router })
          }
        } finally {
          if (local) this.local.release()
        }
      },
    }
    const finished = (async () => {
      try {
        await task(work)
        job.stage = 'done'
      } catch (e) {
        if (signal.aborted) {
          job.stage = 'stopped'
          job.issue = job.saved ? '대화는 저장했고 기억·관계 갱신을 중지했습니다.' : '작업을 중지했습니다.'
        } else if (job.saved) {
          job.stage = 'done'
          job.issue = '대화는 저장했습니다. 기억 갱신 실패 · ' + describe(e)
        } else {
          job.stage = 'error'
          job.issue = describe(e)
        }
      } finally {
        this.active.delete(room.id)
        if (!job.saved) controller.abort()
        job.ended = Date.now()
        job.queued = false
        delete job.text
        delete job.prompt
        try {
          this.record(job)
        } catch {
          job.issue = [job.issue, '처리 현황을 디스크에 기록하지 못했습니다. 저장 공간을 확인하세요.']
            .filter(Boolean)
            .join(' ')
          this.unrecorded.set(room.id, job)
        }
        announce()
      }
      if (job.stage === 'done') {
        if (job.issue) stream?.({ warning: job.issue })
        stream?.({ done: true })
      } else stream?.({ error: job.issue ?? '작업을 완료하지 못했습니다.' })
      return job
    })()
    return { job, finished }
  }
}
