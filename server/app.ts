import express, { type Response, type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import { mkdirSync } from 'node:fs'
import { registerMedia, readMedia } from './media.ts'
import type { UsageEntry } from '../securityTypes.ts'
import { runsLocally } from '../modelRoutes.ts'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Bot, MemoryContext, PromptSource, Room, Turn, Settings } from '../shared.ts'
import { Store } from './store.ts'
import { galleryFile, readGallery, saveGallery } from './gallery.ts'
import { displayAssets, galleryKey, localImagePath, referencedPaths } from '../gallery.ts'
import { allowsExpressions } from '../actors.ts'
import { guestChangeSchema, readActors, saveActors, withGuests } from './actors.ts'
import { forRoom, toggleCast } from '../cast.ts'
import { registerOpenRouter } from './openRouter.ts'
import { registerTransfers } from './transfer.ts'
import {
  botSchema,
  castChangeSchema,
  roomSelectionSchema,
  vaultCommandSchema,
  modelSchema,
  prefsSchema,
  settingsSchema,
  snapshotSchema,
  titleSchema,
  uuidSchema,
} from './schema.ts'
import { JobManager, type Work } from './jobs.ts'
import { assertModelConsent, checkBusyConnections, resolveConfig } from './connections.ts'
import { generate, inspectModels, listModels } from './providers.ts'
import { relationTimeline } from './relations.ts'
import { buildContext, extractionPrompt, extractionSchema, mergeExtraction, participants } from './memory.ts'

function config(room: Room, s: Settings) {
  const { temperature, maxTokens } = room.prefs
  return { ...s.chat, temperature, maxTokens }
}
function roomInstructions(bot: Bot, room: Room) {
  const p = room.prefs
  return [
    bot.prompt || bot.title,
    p.guidance && '[출력 지침] ' + p.guidance,
    p.noImpersonation &&
      '[사칭 방지] {{user}} 역할은 사용자 전용입니다. 다른 등장인물과 주변 상황만 쓰세요. {{user}}의 다음 대사, 표정, 몸짓이나 결정이 필요하면 그 직전에서 멈추세요.',
    p.note && '[채팅방 노트] ' + p.note,
    ...p.notes.filter((n) => n.enabled).map((n) => '[' + n.title + '] ' + n.content),
  ]
    .filter(Boolean)
    .join('\n\n')
}
function compose(bot: Bot, room: Room, s: Settings, messages: Turn[]) {
  const p = room.prefs
  const prompt = roomInstructions(bot, room)
  return buildContext({ ...bot, prompt }, room.memory, messages, {
    ...p,
    contextSize: s.contextSize,
    platformPrompt: s.platformPrompt,
  })
}
function recordingInstruction(override: string | null, fallback: string) {
  const text = override ?? fallback
  const source: PromptSource = !text.trim() ? 'omitted' : override === null ? 'global' : 'room'
  return { text, source }
}
function recordingContext(bot: Bot, room: Room, s: Settings): MemoryContext {
  const p = room.prefs
  const pending = room.messages.slice(room.processed)
  const memory = recordingInstruction(p.memoryPromptOverride, s.memoryPrompt)
  const relation = recordingInstruction(p.relationPromptOverride, s.relationPrompt)
  const spec = extractionPrompt(bot, room.memory, pending, p.userName, s.memorySize, {
    summaryLength: p.summaryLength,
    summaryGuide: p.summaryGuide,
    memoryPrompt: memory.text,
    relationPrompt: relation.text,
  })
  return {
    ...spec,
    sources: { memory: memory.source, relation: relation.source, summaryGuide: !!p.summaryGuide.trim() },
  }
}
async function summarize(db: Store, room: Room, s: Settings, bot: Bot, work: Work) {
  const { signal } = work
  assertModelConsent(s, 'memory')
  if (room.processed >= room.messages.length) throw new Error('새로 요약할 메시지가 없습니다.')
  const p = room.prefs
  const spec = recordingContext(bot, room, s)
  const model = s.separate ? s.memory : { ...s.chat, temperature: 0.2 }
  const raw = await work.run('memory', model, () =>
    generate(model, spec.system, spec.messages, () => {}, signal, extractionSchema),
  )
  signal.throwIfAborted()
  const names = participants(bot, p.userName)
  const memory = mergeExtraction(room.memory, raw, names)
  const snapshot = snapshotSchema.parse({ memory, processed: room.processed + spec.consumed })
  db.transaction(() =>
    db.saveMemory(room, snapshot, '모델 요약 · 메시지 ' + snapshot.processed + '개까지', 'model'),
  )
}

function message(error: unknown) {
  if (error instanceof z.ZodError) {
    const issue = error.issues[0]
    return issue.path.join('.') + ' ' + issue.message
  }
  if (error instanceof Error && /[가-힣]/.test(error.message)) return error.message
  return '요청을 처리하지 못했습니다. 입력 형식과 용량을 확인하세요.'
}
function cancelOnClose(response: Response) {
  const controller = new AbortController()
  response.on('close', () => controller.abort())
  return controller.signal
}
const jobOptions = z.object({
  background: z.boolean().optional(),
  jobId: uuidSchema.optional(),
  baseUpdated: z.int().optional(),
})
const content = z.string().trim().min(1).max(100000)
export function createApp(
  dataDir: string,
  options: {
    store?: Store
    mediaKey?: Buffer
    usage?: (entry: UsageEntry) => void
  } = {},
) {
  mkdirSync(dataDir, { recursive: true })
  const db = options.store ?? new Store(join(dataDir, 'echo.sqlite'))
  const app = express()
  const jobs = new JobManager(db, options.usage)
  const roomBot = (room: Room) => forRoom(db.bot(room.botId), room.prefs)
  function writable(id: string, baseUpdated?: unknown) {
    if (jobs.has(id)) throw new Error('이 채팅방에서 응답을 생성 중입니다.')
    const room = db.room(id)
    if (baseUpdated !== undefined && baseUpdated !== room.updated)
      throw new Error('대화 또는 기억이 변경되었습니다. 채팅방을 다시 열어 최신 기록을 확인해 주세요.')
    return room
  }
  app.disable('x-powered-by')
  const approval = registerOpenRouter(app)
  app.param('id', (_req, _res, next, id) => {
    uuidSchema.parse(id)
    next()
  })
  app.use((req, res, next) => {
    const host = req.get('host') ?? ''
    const origin = req.get('origin')
    if (
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
      (origin && origin !== 'http://' + host) ||
      req.get('sec-fetch-site') === 'cross-site'
    ) {
      res.status(403).json({ error: '로컬 앱에서만 접근할 수 있습니다.' })
      return
    }
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('X-Frame-Options', 'DENY')
    res.set('Referrer-Policy', 'no-referrer')
    res.set('Cross-Origin-Resource-Policy', 'same-origin')
    next()
  })
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const archive = req.method === 'POST' && req.path === '/works/import' && req.is('application/zip')
    if (req.method !== 'GET' && !archive && !req.is('application/json') && !req.is('image/*')) {
      res.status(415).json({ error: '지원하지 않는 입력 형식입니다.' })
      return
    }
    next()
  })
  if (!options.store)
    app.get('/api/security/status', (_req, res) => res.json({ state: 'ready', demo: true, mode: 'session' }))
  registerTransfers(app, db, dataDir, options.mediaKey)
  app.post(
    ['/api/bots', '/api/actors', '/api/gallery', '/api/rooms/:id/guests'],
    express.json({ limit: '32mb' }),
  )
  app.use('/api', express.json({ limit: '6mb' }))
  registerMedia(app, dataDir, options.mediaKey)
  app.get(/^\/images\//i, async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const path = localImagePath(req.path)
    const file = path && galleryFile(db.db, path)
    if (!file || !/^\/uploads\/[\w-]+\.webp$/.test(file)) return res.sendStatus(404)
    try {
      const bytes = await readMedia(dataDir, file.slice(1), options.mediaKey)
      res.type('image/webp').send(bytes)
    } catch {
      res.sendStatus(404)
    }
  })
  app.get('/api/jobs', (_, res) => {
    res.json(jobs.snapshot())
  })
  app.get('/api/jobs/events', (_, res) => jobs.subscribe(res))
  app.post('/api/rooms/:id/stop', (req, res) => {
    jobs.stop(req.params.id, uuidSchema.parse(req.body.jobId))
    res.json({ ok: true })
  })
  app.get('/api/library', (_, res) => {
    res.json(db.library())
  })
  app.post('/api/example', async (_, res) => {
    const { seeds, seedIds } = await import('./seeds.ts')
    const example = seeds.find((item) => item.id === seedIds.frequency)!
    const id = randomUUID()
    db.transaction(() => {
      if (db.db.prepare('SELECT 1 FROM bots LIMIT 1').get())
        throw Error('예시 작품은 빈 목록에서만 추가할 수 있습니다.')
      db.saveBot(botSchema.parse({ ...example, id }))
    })
    res.json({ id })
  })
  app.get('/api/vault', (_, res) => {
    res.json(db.vault())
  })
  app.get('/api/actors', (_, res) => {
    res.json(readActors(db.db))
  })
  app.get('/api/gallery', (_, res) => {
    res.json(readGallery(db.db))
  })
  app.post('/api/gallery', (req, res) => {
    res.json(db.transaction(() => saveGallery(db.db, dataDir, req.body)))
  })
  app.post('/api/actors', (req, res) => {
    res.json(db.transaction(() => saveActors(db.db, req.body)))
  })
  app.post('/api/vault', (req, res) => {
    res.json(db.saveVault(vaultCommandSchema.parse(req.body)))
  })
  approval.registerLocalRoutes()
  app.post('/api/settings', (req, res) => {
    const next = settingsSchema.parse(req.body)
    const connections = next.connections
    if (connections) next.connections = connections.map((item) => approval.authorize(item, item.id))
    else {
      next.chat = approval.authorize(next.chat)
      next.memory = approval.authorize(next.memory)
    }
    const saved = db.settings
    db.transaction(() => {
      db.saveSettings(next)
      checkBusyConnections(saved, db.settings, (id) => jobs.usesConnection(id))
    })
    connections?.forEach((item) => approval.consume(item.apiKey))
    res.json(db.library())
  })
  app.post('/api/models', async (req, res) => {
    const { slot, config, inspect } = z
      .object({ slot: z.enum(['chat', 'memory']), config: modelSchema, inspect: z.boolean().optional() })
      .parse(req.body)
    const resolved = resolveConfig(approval.authorize(config, config.connectionId), db.settings, slot)
    if (!runsLocally(resolved))
      options.usage?.({ at: Date.now(), provider: resolved.provider, model: resolved.model, role: 'models' })
    if (inspect) {
      const options = await inspectModels(resolved, cancelOnClose(res))
      res.json({ models: options.map((entry) => entry.id), options })
    } else res.json({ models: await listModels(resolved, cancelOnClose(res)) })
  })
  app.post('/api/bots', (req, res) => {
    db.transaction(() => db.saveBot(botSchema.parse(req.body)))
    res.json(db.library())
  })
  app.post('/api/bots/:id/favorite', (req, res) => {
    db.favorite(req.params.id)
    res.json(db.library())
  })
  app.post('/api/bots/:id/delete', (req, res) => {
    db.transaction(() => db.deleteBot(req.params.id))
    res.json(db.library())
  })
  app.get('/api/bots/:id/history', (req, res) => {
    res.json(db.history('bot:' + req.params.id))
  })
  app.post('/api/bots/:id/rooms', (req, res) => {
    const selection = roomSelectionSchema.parse(req.body)
    res.json(db.transaction(() => db.start(db.bot(req.params.id), selection)))
  })
  app.get('/api/rooms/:id', (req, res) => {
    res.json(db.room(req.params.id))
  })
  app.get('/api/rooms/:id/history', (req, res) => {
    res.json(db.history('room:' + req.params.id))
  })
  app.get('/api/rooms/:id/relations', (req, res) => {
    res.json(relationTimeline(db.db, req.params.id))
  })
  app.post('/api/rooms/:id/prefs', (req, res) => {
    const room = writable(req.params.id, req.body.baseUpdated)
    const prefs = prefsSchema.parse(req.body.prefs)
    db.savePrefs(room, titleSchema.parse(req.body.title), {
      ...prefs,
      disabledCharacterIds: room.prefs.disabledCharacterIds,
      guestCharacters: room.prefs.guestCharacters,
      guestImages: room.prefs.guestImages,
    })
    res.json(db.room(room.id))
  })
  app.post('/api/rooms/:id/guests', (req, res) => {
    const change = guestChangeSchema.parse(req.body)
    const room = writable(req.params.id, change.baseUpdated)
    db.savePrefs(room, room.title, withGuests(db.bot(room.botId), room.prefs, change))
    res.json(db.room(room.id))
  })
  app.post('/api/rooms/:id/cast', (req, res) => {
    const { ids, enabled, baseUpdated } = castChangeSchema.parse(req.body)
    const room = writable(req.params.id, baseUpdated)
    const disabledCharacterIds = toggleCast(
      roomBot(room).characters,
      room.prefs.disabledCharacterIds,
      ids,
      enabled,
    )
    const updated = db.savePrefs(room, room.title, { ...room.prefs, disabledCharacterIds })
    res.json({ updated, disabledCharacterIds })
  })
  app.post('/api/rooms/:id/delete', (req, res) => {
    const room = writable(req.params.id)
    db.transaction(() => db.deleteRoom(room.id))
    jobs.removed(room.id)
    res.json(db.library())
  })
  app.post('/api/rooms/:id/branch', (req, res) => {
    const room = db.room(req.params.id)
    const count = z.int().min(1).max(room.count).parse(req.body.count)
    if (room.messages[count - 1].role !== 'assistant') throw new Error('답변에서 분기해 주세요.')
    res.json(db.transaction(() => db.create(db.bot(room.botId), room, count)))
  })
  app.post('/api/rooms/:id/edit', (req, res) => {
    const room = writable(req.params.id, req.body.baseUpdated)
    const pos = z
      .int()
      .min(0)
      .max(room.count - 1)
      .parse(req.body.pos)
    const turns = room.messages.slice(pos)
    turns[0] = { ...turns[0], content: content.parse(req.body.content) }
    db.transaction(() => {
      const paths = new Set(referencedPaths(turns[0].content).map(galleryKey))
      const original = room.turnAssets?.[pos] ?? []
      const matched = new Map(
        [...displayAssets(roomBot(room)), ...original]
          .filter((a) => paths.has(galleryKey(a.path)))
          .map((a) => [galleryKey(a.path), a]),
      )
      db.replaceAfter(room.id, pos, turns, { copied: { ...room.turnAssets, [pos]: [...matched.values()] } })
    })
    res.json(db.room(room.id))
  })
  app.post('/api/rooms/:id/memory', (req, res) => {
    const room = writable(req.params.id, req.body.baseUpdated)
    db.transaction(() => db.saveMemory(room, snapshotSchema.parse(req.body), '직접 편집'))
    res.json(db.room(room.id))
  })
  app.post('/api/rooms/:id/summarize', async (req, res) => {
    const room = writable(req.params.id, req.body.baseUpdated)
    const { background, jobId } = jobOptions.parse(req.body)
    const bot = roomBot(room)
    const s = db.settings
    const { job, finished } = jobs.start(
      room,
      s,
      'summary',
      '',
      jobId,
      (work) => summarize(db, room, s, bot, work),
      message,
    )
    if (background) res.status(202).json(job)
    await finished
    if (background || res.destroyed) return
    if (job.issue) throw new Error(job.issue)
    res.json(db.room(room.id))
  })
  app.post('/api/rooms/:id/context', (req, res) => {
    const room = db.room(req.params.id)
    const draft = z.string().trim().max(100000).parse(req.body.content)
    const messages = room.messages.slice()
    if (draft) messages.push({ role: 'user', content: draft })
    res.json(compose(roomBot(room), room, db.settings, messages))
  })
  app.get('/api/rooms/:id/memory-context', (req, res) => {
    const room = db.room(req.params.id)
    res.json(recordingContext(roomBot(room), room, db.settings))
  })
  app.post('/api/rooms/:id/send', async (req, res) => {
    const room = writable(req.params.id)
    const s = db.settings
    const {
      retry,
      content: input,
      count,
    } = z.object({ retry: z.boolean(), content: z.string(), count: z.int() }).parse(req.body)
    if (count !== room.count) throw new Error('대화가 변경되었습니다. 채팅방을 다시 열어 주세요.')
    if (retry && room.messages.at(-2)?.role !== 'user') throw new Error('다시 생성할 답변이 없습니다.')
    const pos = room.count - (retry ? 1 : 0)
    const turns: Turn[] = retry ? [] : [{ role: 'user', content: content.parse(input) }]
    if (retry) Object.assign(room, db.at(room, pos))
    const { background, jobId, baseUpdated } = jobOptions.parse(req.body)
    if (baseUpdated !== undefined && room.updated !== baseUpdated)
      throw new Error('채팅방이 변경되었습니다. 다시 열어 주세요.')
    const bot = roomBot(room)
    assertModelConsent(s, 'chat')
    const context = compose(bot, room, s, room.messages.slice(0, pos).concat(turns))
    const model = config(room, s)
    if (!background) res.type('application/x-ndjson')
    const { job, finished } = jobs.start(
      room,
      s,
      retry ? 'retry' : 'send',
      turns[0]?.content ?? '',
      jobId,
      async (work) => {
        const answer = await work.run('answer', model, () =>
          generate(model, context.system, context.messages, work.delta, work.signal),
        )
        work.signal.throwIfAborted()
        turns.push({ role: 'assistant', content: answer })
        const activated = new Set(context.activatedCharacters)
        const available = displayAssets(
          { ...bot, characters: bot.characters.filter((c) => activated.has(c.id)) },
          allowsExpressions({ ...bot, prompt: roomInstructions(bot, room) }),
        )
        work.commitAnswer(() => db.replaceAfter(room.id, pos, turns, { available }))
        const saved = db.room(room.id)
        const pending = saved.messages.slice(saved.processed).filter((m) => m.role === 'user').length
        if (s.interval > 0 && pending >= s.interval) await summarize(db, saved, s, bot, work)
      },
      message,
      background
        ? undefined
        : (event) => {
            if (!res.destroyed) res.write(JSON.stringify(event) + '\n')
          },
    )
    if (background) res.status(202).json(job)
    await finished
    if (!background && !res.destroyed) res.end()
  })
  const handler: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent || res.destroyed) return next(err)
    res.status(400).json({ error: message(err) })
  }
  app.use('/api', handler)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: '경로를 찾을 수 없습니다.' })
  })
  return { app, db, jobs, resetApprovals: approval.clear }
}
