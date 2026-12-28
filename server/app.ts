import express, { type Request, type Response, type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import { mkdirSync } from 'node:fs'
import { registerMedia, sendUpload } from './media/media.ts'
import { registerReplyImages } from './media/replyImages.ts'
import type { UsageEntry } from '../shared/securityTypes.ts'
import { activeModel, runsLocally } from '../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomModelsValid, roomSettings } from '../shared/models/roomModels.ts'
import { routerBudgetIssue } from '../shared/models/openRouterReasoning.ts'
import { roomTier } from '../shared/models/serviceTier.ts'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { completedTurns, maxOnceTurns, memoryInterval } from '../shared/types.ts'
import { roomOverrides } from '../labs/registry.ts'
import type { Room, Turn, Settings } from '../shared/types.ts'
import { SaveConflict, Store } from './storage/store.ts'
import { usageReport } from './chat/usageReport.ts'
import { transcriptSearch } from './chat/transcriptSearch.ts'
import { workBodyLimit } from '../shared/works/size.ts'
import { createEmbeddings } from './embeddings/embeddings.ts'
import { galleryFile, readGallery, saveGallery } from './media/gallery.ts'
import { displayAssets, galleryKey, localImagePath, referencedPaths } from '../shared/works/gallery.ts'
import { allowsExpressions } from '../shared/characters/actors.ts'
import { guestChangeSchema, readActors, saveActors, withGuests } from './works/actors.ts'
import { roster } from './works/people.ts'
import { promotePerson } from './works/promotePerson.ts'
import { forRoom, toggleCast } from '../shared/characters/cast.ts'
import { modelInfo, requestBudget, roomInput } from '../shared/models/modelCatalog.ts'
import { roomReasoning } from '../shared/models/reasoning.ts'
import { roomCacheMode } from '../shared/models/promptCache.ts'
import { searchChatEnabled } from '../shared/models/searchChat.ts'
import { setStatusTurn } from './chat/statusTurn.ts'
import { lastPair, pairAt } from '../shared/chat/conversationPair.ts'
import { answerPreview, captureAnswer, markEdited } from './storage/answerVersions.ts'
import { registerOpenRouter } from './models/openRouter.ts'
import { createOpenRouterCredits } from './models/openRouterCredits.ts'
import { routerTargets } from '../shared/models/openRouterCredits.ts'
import { registerTransfers } from './works/transfer.ts'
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
} from './storage/schema.ts'
import { JobManager } from './chat/jobs.ts'
import {
  assertModelConsent,
  checkBusyConnections,
  mobileModelAllowed,
  mobileSettingsAllowed,
  resolveConfig,
} from './models/connections.ts'
import { inspectModels, listModels } from './models/providers.ts'
import { createFlexCatalog } from './models/flexCatalog.ts'
import { createModelReference } from './models/modelReference.ts'
import { relationTimeline } from './memory/relations.ts'
import { memoryChanges } from './chat/turnReceipts.ts'
import { config, roomInstructions, turnSelection, compose, recordingContext } from './chat/context.ts'
import { generateForRoom, summarize } from './chat/generation.ts'
import type { SavedEdits } from './chat/pendingMemory.ts'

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
    embeddings?: ReturnType<typeof createEmbeddings>
    mediaKey?: Buffer
    usage?: (entry: UsageEntry) => void
    isPaired?: (req: Request) => boolean
  } = {},
) {
  mkdirSync(dataDir, { recursive: true })
  const db = options.store ?? new Store(join(dataDir, 'echo.sqlite'))
  const app = express()
  const credits = createOpenRouterCredits(options.usage)
  const jobs = new JobManager(db, options.usage, credits.invalidate)
  const flexCatalog = createFlexCatalog()
  const modelReference = createModelReference(dataDir)
  const engine = options.embeddings ?? createEmbeddings()
  let generation = 0
  // Settings are replaced as one snapshot, including credential updates. Keep the
  // edit token out of persisted settings, exported files and model requests.
  const revisions = new WeakMap<Settings, string>()
  function settingsRevision() {
    const current = revisions.get(db.settings)
    if (current) return current
    const token = randomUUID()
    revisions.set(db.settings, token)
    return token
  }
  function libraryResponse(req: Request, fullId?: string) {
    return { ...db.library(req.query.view === 'cards', fullId), settingsRevision: settingsRevision() }
  }
  const roomBot = (room: Room) => forRoom(db.bot(room.botId), room.prefs)
  // Editors can save during a job, but never overwrite a newer room snapshot.
  // Transcript mutations and a second generation still require an idle room.
  function checkEdit(room: Pick<Room, 'id' | 'updated'>, baseUpdated?: unknown) {
    if ((baseUpdated !== undefined || jobs.has(room.id)) && baseUpdated !== room.updated)
      throw new SaveConflict('대화 또는 기억이 변경되었습니다. 최신 기록을 확인해 주세요.')
  }
  function editable(id: string, baseUpdated: unknown) {
    const room = db.room(id)
    checkEdit(room, baseUpdated)
    return room
  }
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
    // Only the separate Serve listener can mark an already authenticated chat request.
    if (
      !options.isPaired?.(req) &&
      (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
        (origin && origin !== 'http://' + host) ||
        req.get('sec-fetch-site') === 'cross-site')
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
  const importing = registerTransfers(app, db, dataDir, options.mediaKey)
  app.post(
    ['/api/bots', '/api/actors', '/api/gallery', '/api/rooms/:id/guests'],
    express.json({ limit: workBodyLimit }),
  )
  app.use('/api', express.json({ limit: '6mb' }))
  registerMedia(app, dataDir, options.mediaKey)
  registerReplyImages(app, db.db, undefined, jobs)
  app.get(/^\/images\//i, (req, res) => {
    const path = localImagePath(req.path)
    return sendUpload(res, dataDir, path && galleryFile(db.db, path), options.mediaKey)
  })
  app.get('/api/jobs', (req, res) => {
    if (req.query.jobId !== undefined) {
      res.json(jobs.outcome(uuidSchema.parse(req.query.roomId), uuidSchema.parse(req.query.jobId)))
      return
    }
    res.json(req.query.feed === '1' ? jobs.feedSnapshot() : jobs.snapshot())
  })
  app.get('/api/jobs/events', (_, res) => jobs.subscribe(res))
  app.post('/api/rooms/:id/stop', (req, res) => {
    jobs.stop(req.params.id, uuidSchema.parse(req.body.jobId))
    res.json({ ok: true })
  })
  app.post('/api/transcript-search', (req, res) => {
    res.set('Cache-Control', 'no-store').json(transcriptSearch(db.db, req.body))
  })
  app.post('/api/rooms/:id/read', (req, res) => {
    const version = uuidSchema.parse(req.body.version)
    res.json({ read: db.markRead(uuidSchema.parse(req.params.id), version) })
  })
  app.get('/api/library', (req, res) => {
    if (req.query.view === 'work') {
      res.json(db.workCard(uuidSchema.parse(req.query.id)))
      return
    }
    if (req.query.view === 'versions') {
      res.json(db.libraryVersions(uuidSchema.parse(req.query.room)))
      return
    }
    res.json(libraryResponse(req))
  })
  app.post('/api/example', async (_, res) => {
    const { seeds, seedIds } = await import('./storage/seeds.ts')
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
  app.get('/api/openrouter/credits', async (req, res) => {
    const id = uuidSchema.optional().parse(req.query.roomId)
    const s = id ? roomSettings(db.settings, db.roomSettings(id).prefs) : db.settings
    res.json(await credits.read(s))
  })
  app.post('/api/settings', (req, res) => {
    const next = settingsSchema.parse(req.body)
    // The cards client always reads a revision. Legacy automation can still post the old payload.
    const baseRevision = (req.query.view === 'cards' ? uuidSchema : uuidSchema.optional()).parse(
      req.body.baseRevision,
    )
    if (options.isPaired?.(req) && !mobileSettingsAllowed(next, db.settings))
      return res.status(403).json({ error: 'API 키와 인증 연결은 PC에서만 변경할 수 있습니다.' })
    const connections = next.connections
    if (connections) next.connections = connections.map((item) => approval.authorize(item, item.id))
    else {
      next.chat = approval.authorize(next.chat)
      next.memory = approval.authorize(next.memory)
    }
    const saved = db.settings
    flexCatalog.validate(next, saved)
    modelReference.validate(next, saved)
    db.transaction(() => {
      if (baseRevision !== undefined && baseRevision !== settingsRevision())
        throw new SaveConflict(
          '다른 창에서 전체 설정을 변경했습니다. 이 화면에 초안을 유지했습니다. 최신 설정을 확인하세요.',
        )
      db.saveSettings(next)
      checkBusyConnections(saved, db.settings, (id) => jobs.usesConnection(id))
    })
    if (credits.changed(saved, db.settings)) {
      credits.reset()
      jobs.routerChanged()
    }
    connections?.forEach((item) => approval.consume(item.apiKey))
    res.json(libraryResponse(req))
  })
  app.post('/api/models', async (req, res) => {
    const { slot, config, inspect, focus, detail } = z
      .object({
        slot: z.enum(['chat', 'memory']),
        config: modelSchema,
        inspect: z.boolean().optional(),
        focus: z.array(z.string().min(1).max(200)).max(2).default([]),
        detail: z.boolean().optional(),
      })
      .parse(req.body)
    if (options.isPaired?.(req) && !mobileModelAllowed(config, db.settings, slot))
      return res.status(403).json({ error: 'PC에서 등록한 연결을 선택해 주세요.' })
    const resolved = resolveConfig(approval.authorize(config, config.connectionId), db.settings, slot)
    if (!runsLocally(resolved))
      options.usage?.({ at: Date.now(), provider: resolved.provider, model: resolved.model, role: 'models' })
    if (inspect) {
      const signal = cancelOnClose(res)
      const options = detail ? focus.map((id) => ({ id })) : await inspectModels(resolved, signal)
      const saved = db.settings
      const selected = detail
        ? focus
        : [
            ...focus,
            ...[saved.chat, saved.memory]
              .filter((m) => m.connectionId === resolved.connectionId)
              .map((m) => m.model),
            ...(saved.modelFavorites ?? [])
              .filter((m) => m.connectionId === resolved.connectionId)
              .slice(0, 2)
              .map((m) => m.model),
          ]
      const [extra, reference] = await Promise.all([
        flexCatalog.refresh(resolved, options, selected, signal, detail),
        detail ? undefined : modelReference.refresh(resolved, options, signal),
      ])
      res.json({ models: options.map((entry) => entry.id), options, ...extra, reference })
    } else res.json({ models: await listModels(resolved, cancelOnClose(res)) })
  })
  app.post('/api/bots', (req, res) => {
    const bot = botSchema.parse(req.body)
    const version = z.int().nullable()
    const baseUpdated = (req.query.view === 'cards' ? version : version.optional()).parse(
      req.body.baseUpdated,
    )
    db.saveBot(bot, Date.now(), baseUpdated)
    res.json(libraryResponse(req, bot.id))
  })
  app.post('/api/bots/:id/favorite', (req, res) => {
    db.favorite(req.params.id)
    res.json(libraryResponse(req))
  })
  app.post('/api/bots/:id/delete', (req, res) => {
    const updated = z.int().parse(req.body.baseUpdated)
    db.transaction(() => db.deleteBot(req.params.id, updated))
    res.json(libraryResponse(req))
  })
  app.get('/api/bots/:id/history', (req, res) => {
    res.json(db.history('bot:' + req.params.id))
  })
  app.post('/api/bots/:id/rooms', (req, res) => {
    const selection = roomSelectionSchema.parse(req.body)
    res.json(db.transaction(() => db.start(db.bot(req.params.id, selection.workUpdated), selection)))
  })
  app.get('/api/rooms/:id', (req, res) => {
    const { id } = req.params
    if (req.query.view === 'page') {
      const index = z.coerce.number().int().nonnegative()
      const updated = index.parse(req.query.updated)
      if (!db.roomUnchanged({ id, updated })) {
        res.status(409).json({ error: '대화가 변경되었습니다. 채팅방을 다시 열어 주세요.' })
        return
      }
      res.json(db.roomPage(id, updated, index.parse(req.query.start), index.parse(req.query.end)))
    } else {
      res.json(req.query.view === 'recent' ? db.recentRoom(id) : db.room(id))
    }
  })
  app.get('/api/rooms/:id/history', (req, res) => {
    res.json(db.history('room:' + req.params.id))
  })
  app.get('/api/usage', (_, res) => {
    res.json(usageReport(db.db))
  })
  app.get('/api/rooms/:id/receipts', (req, res) => {
    res.json(db.receipts(req.params.id))
  })
  app.get('/api/rooms/:id/receipts/memory/:revision', (req, res) => {
    const revision = z.coerce.number().int().positive().parse(req.params.revision)
    const changes = memoryChanges(db.db, req.params.id, revision)
    if (!changes) return res.status(404).json({ error: '이 방의 기억 갱신 기록을 찾을 수 없습니다.' })
    res.json(changes)
  })
  app.get('/api/rooms/:id/relations', (req, res) => {
    res.json(relationTimeline(db.db, req.params.id))
  })
  app.post('/api/rooms/:id/prefs', (req, res) => {
    const room = db.roomSettings(req.params.id)
    checkEdit(room, req.body.baseUpdated)
    const prefs = prefsSchema.parse(req.body.prefs)
    if (prefs.autoRegisterCharacters === undefined)
      prefs.autoRegisterCharacters = room.prefs.autoRegisterCharacters
    // A pre-upgrade tab omits the field. New clients send {} to clear both.
    if (prefs.flex === undefined) prefs.flex = room.prefs.flex
    if (prefs.models === undefined) prefs.models = room.prefs.models
    const modelsChanged = !isDeepStrictEqual(prefs.models, room.prefs.models)
    const settings = roomSettings(db.settings, prefs)
    if (modelsChanged) {
      if (!roomModelsValid(db.settings, prefs.models))
        throw new Error('채팅방 설정 → 입출력에서 연결과 모델을 다시 선택하세요.')
      // Never persist an arbitrary approval string or an inactive memory assignment.
      prefs.models = defaultRoomModels(settings)
      const issue = routerBudgetIssue(settings)
      if (issue) throw new Error(issue.message)
      requestBudget(settings, 'memory')
    }
    if (prefs.searchChat === undefined) prefs.searchChat = room.prefs.searchChat
    if (prefs.continuePrompt === undefined) prefs.continuePrompt = room.prefs.continuePrompt
    if (prefs.continuePrompt == null) delete prefs.continuePrompt
    if (prefs.vertexSearchChat === undefined) prefs.vertexSearchChat = room.prefs.vertexSearchChat
    if (prefs.openRouterSearchChat === undefined) prefs.openRouterSearchChat = room.prefs.openRouterSearchChat
    const enableStudio = prefs.searchChat && !room.prefs.searchChat
    const enableVertex =
      prefs.vertexSearchChat && !isDeepStrictEqual(prefs.vertexSearchChat, room.prefs.vertexSearchChat)
    const enableRouter =
      prefs.openRouterSearchChat &&
      !isDeepStrictEqual(prefs.openRouterSearchChat, room.prefs.openRouterSearchChat)
    if (
      (enableStudio && settings.chat.provider !== 'google') ||
      (enableVertex && settings.chat.provider !== 'vertex') ||
      (enableRouter && settings.chat.provider !== 'openrouter') ||
      ((enableStudio || enableVertex || enableRouter) && !searchChatEnabled(settings, prefs))
    )
      throw new Error('현재 대화 모델에서 서치챗을 사용할 수 없습니다.')
    if (!prefs.searchChat) delete prefs.searchChat
    if (!prefs.vertexSearchChat) delete prefs.vertexSearchChat
    if (!prefs.openRouterSearchChat) delete prefs.openRouterSearchChat
    for (const role of ['chat', 'memory'] as const) {
      const target = prefs.flex?.[role]
      const model = activeModel(settings, role)
      if (
        target &&
        !isDeepStrictEqual(target, room.prefs.flex?.[role]) &&
        roomTier(model, target, modelInfo(settings, model).flex) !== 'flex'
      )
        throw new Error('현재 모델에서 사용할 수 있는 처리 등급을 다시 선택하세요.')
    }
    if (!prefs.flex?.chat && !prefs.flex?.memory) delete prefs.flex
    if (
      prefs.promptCache &&
      !isDeepStrictEqual(prefs.promptCache, room.prefs.promptCache) &&
      !roomCacheMode(settings.chat, prefs.promptCache)
    )
      throw new Error('현재 대화 모델에서 사용할 수 있는 입력 캐싱 방식을 다시 선택하세요.')
    if (
      prefs.reasoning &&
      !isDeepStrictEqual(prefs.reasoning, room.prefs.reasoning) &&
      !roomReasoning(settings, prefs.reasoning)
    )
      throw new Error('현재 대화 모델에서 사용할 수 있는 추론 강도를 다시 선택하세요.')
    const limit = prefs.inputLimit
    const old = room.prefs.inputLimit
    const inputChanged =
      limit?.connectionId !== old?.connectionId ||
      limit?.model !== old?.model ||
      limit?.tokens !== old?.tokens
    if (modelsChanged || inputChanged || prefs.maxTokens !== room.prefs.maxTokens) {
      const { input } = requestBudget(settings, 'chat', prefs.maxTokens, limit)
      if (inputChanged && limit && roomInput(settings, limit) === undefined)
        throw new Error('대화 모델이 바뀌었습니다. 채팅방 설정을 다시 열어 주세요.')
      if (inputChanged && limit && limit.tokens > input)
        throw new Error('입력 한도를 ' + input.toLocaleString('ko-KR') + '토큰 이하로 조정하세요.')
    }
    const title = titleSchema.parse(req.body.title)
    const nextPrefs = {
      ...prefs,
      labs: roomOverrides(prefs.labs, room.prefs.labs),
      chunkTurns: prefs.chunkTurns ?? room.prefs.chunkTurns,
      sensitivity: prefs.sensitivity ?? room.prefs.sensitivity,
      searchMode: prefs.searchMode ?? room.prefs.searchMode,
      recall: prefs.recall ?? room.prefs.recall,
      disabledCharacterIds: room.prefs.disabledCharacterIds,
      guestCharacters: room.prefs.guestCharacters,
      guestImages: room.prefs.guestImages,
    }
    const updated = db.savePrefs(room, title, nextPrefs)
    if (req.query.view !== 'changes') return res.json(db.room(room.id))
    const chunks =
      nextPrefs.summaryLength === room.prefs.summaryLength
        ? undefined
        : (req.query.chunks === 'all' ? db.room(room.id) : db.recentRoom(room.id)).chunks
    res.json({ title, prefs: nextPrefs, updated, chunks })
  })
  app.post('/api/rooms/:id/guests', (req, res) => {
    const change = guestChangeSchema.parse(req.body)
    const room = editable(req.params.id, change.baseUpdated)
    db.savePrefs(room, room.title, withGuests(db.bot(room.botId), room.prefs, change))
    res.json(db.room(room.id))
  })
  app.get('/api/rooms/:id/people', (req, res) => {
    res.json(roster(db, uuidSchema.parse(req.params.id)))
  })
  app.get('/api/rooms/:id/people/exclusions', (req, res) => {
    res.json(db.characterExclusions(uuidSchema.parse(req.params.id)))
  })
  app.post('/api/rooms/:id/people/exclusions', (req, res) => {
    const id = uuidSchema.parse(req.params.id)
    const { baseUpdated, names } = z
      .object({ baseUpdated: z.int(), names: z.array(z.string().min(1)).min(1) })
      .parse(req.body)
    db.releaseCharacterExclusions(id, baseUpdated, names)
    res.json(db.room(id))
  })
  app.post('/api/rooms/:id/people/promote', (req, res) => {
    if (options.isPaired?.(req)) throw Error('인물 등록은 Echo를 실행한 PC에서만 할 수 있습니다.')
    const id = req.params.id
    res.json(db.transaction(() => promotePerson(db, id, req.body)))
  })
  app.post('/api/rooms/:id/cast', (req, res) => {
    const { ids, enabled, baseUpdated } = castChangeSchema.parse(req.body)
    const room = editable(req.params.id, baseUpdated)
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
    const id = req.params.id
    const updated = z.int().parse(req.body.baseUpdated)
    db.transaction(() => {
      if (jobs.has(id)) throw new Error('이 채팅방에서 응답을 생성 중입니다.')
      if (!db.roomUnchanged({ id, updated }))
        throw new SaveConflict('채팅방이 변경되거나 삭제되었습니다. 최신 대화를 확인한 뒤 다시 시도하세요.')
      db.deleteRoom(id)
    })
    jobs.removed(id)
    res.json(libraryResponse(req))
  })
  app.post('/api/rooms/:id/delete-pair', (req, res) => {
    const { inputId, answerId, baseUpdated } = z
      .object({ inputId: uuidSchema, answerId: uuidSchema, baseUpdated: z.int() })
      .parse(req.body)
    res.json(db.transaction(() => db.deletePair(writable(req.params.id, baseUpdated), inputId, answerId)))
  })
  app.get('/api/rooms/:id/answers/:answerId/versions', (req, res) => {
    const ordinal = z.coerce.number().int().positive().optional().parse(req.query.ordinal)
    res.json(
      answerPreview(db.db, uuidSchema.parse(req.params.id), uuidSchema.parse(req.params.answerId), ordinal),
    )
  })
  const versionTarget = z.object({
    inputId: uuidSchema,
    expectedVersionId: uuidSchema,
    versionId: uuidSchema,
    baseUpdated: z.int(),
  })
  function checkedVersion(room: Room, answerId: string, target: z.infer<typeof versionTarget>) {
    if (jobs.has(room.id)) throw new Error('이 채팅방에서 응답을 생성 중입니다.')
    const detail = answerPreview(db.db, room.id, answerId, target.versionId)
    if (
      detail.updated !== target.baseUpdated ||
      detail.inputId !== target.inputId ||
      detail.current.id !== target.expectedVersionId
    )
      throw new SaveConflict('대화 또는 기억이 변경되었습니다. 최신 기록을 확인해 주세요.')
    return detail
  }
  app.post('/api/rooms/:id/answers/:answerId/select', (req, res) => {
    const target = versionTarget.parse(req.body)
    const id = uuidSchema.parse(req.params.id)
    const answerId = uuidSchema.parse(req.params.answerId)
    const saved = db.transaction(() => {
      const room = db.room(id)
      const { position, version, current } = checkedVersion(room, answerId, target)
      if (position !== room.count - 1 || lastPair(room)?.answerId !== answerId)
        throw new SaveConflict('마지막 답변만 변경할 수 있습니다. 이전 답변에서는 분기해 주세요.')
      if (version.id === current.id) return false
      db.replaceAnswer(
        room,
        { role: 'assistant', content: version.content },
        { copied: { [position]: version.assets } },
        version.id,
      )
      return true
    })
    if (saved) db.showSources(id, answerId)
    res.json(db.room(id))
  })
  app.post('/api/rooms/:id/branch', (req, res) => {
    const { count, baseUpdated, answerId, versionId } = z
      .object({
        count: z.int().positive(),
        baseUpdated: z.int().optional(),
        answerId: uuidSchema.optional(),
        versionId: uuidSchema.optional(),
      })
      .parse(req.body)
    const branch = db.transaction(() => {
      const room = db.room(req.params.id)
      // Edits and retries can change an answer while preserving its ID.
      if (
        (baseUpdated !== undefined && baseUpdated !== room.updated) ||
        (answerId !== undefined && answerId !== room.messageIds?.[count - 1])
      )
        throw new SaveConflict('분기할 답변이 변경되었습니다. 채팅방을 다시 열어 최신 답변을 확인하세요.')
      if (room.messages[count - 1]?.role !== 'assistant') throw new Error('답변에서 분기해 주세요.')
      if (versionId) {
        const target = versionTarget.parse(req.body)
        const id = uuidSchema.parse(answerId)
        const { version, position } = checkedVersion(room, id, target)
        if (position !== count - 1)
          throw new SaveConflict('분기할 답변이 변경되었습니다. 채팅방을 다시 열어 최신 답변을 확인하세요.')
        // Only the prefix has a valid recording. No alternative or receipt
        // is copied from the parent when the new ending is appended.
        const prefix = db.create(db.bot(room.botId), room, position)
        db.replaceAfter(prefix.id, position, [{ role: 'assistant', content: version.content }], {
          copied: { [position]: version.assets },
        })
        const mode = room.turnRecall?.[id]
        if (mode) {
          const saved = db.room(prefix.id)
          db.setTurnRecall(saved, saved.messageIds![position], mode)
        }
        return db.room(prefix.id)
      }
      return db.create(db.bot(room.botId), room, count)
    })
    res.json(branch)
  })
  app.post('/api/rooms/:id/edit', (req, res) => {
    const room = writable(req.params.id, req.body.baseUpdated)
    const pos = z
      .int()
      .min(0)
      .max(room.count - 1)
      .parse(req.body.pos)
    const next = content.parse(req.body.content)
    // Textareas normalize line breaks. Saving the same text must not invalidate later memory or sources.
    if (next.replace(/\r\n?/g, '\n') === room.messages[pos].content.trim().replace(/\r\n?/g, '\n'))
      return res.json(room)
    const turns = room.messages.slice(pos)
    turns[0] = { ...turns[0], content: next }
    db.transaction(() => {
      const paths = new Set(referencedPaths(turns[0].content).map(galleryKey))
      const original = room.turnAssets?.[pos] ?? []
      const matched = new Map(
        [...displayAssets(roomBot(room)), ...original]
          .filter((a) => paths.has(galleryKey(a.path)))
          .map((a) => [galleryKey(a.path), a]),
      )
      const continuations = { ...room.continuations }
      delete continuations[pos]
      const pair = pairAt(room, pos)
      if (pair) captureAnswer(db.db, room.id, pair.answerId)
      db.replaceAfter(room.id, pos, turns, {
        copied: { ...room.turnAssets, [pos]: [...matched.values()] },
        continuations,
      })
      if (pair) markEdited(db.db, pair.answerId, pos === pair.pos)
      if (pos === room.count - 1 && room.unreadVersion) db.markRead(room.id, room.unreadVersion)
    })
    const edited = room.messageIds?.[pos]
    if (edited) db.showSources(room.id, edited)
    res.json(db.room(room.id))
  })
  app.post('/api/rooms/:id/turn-recall', (req, res) => {
    const { answerId, mode, baseUpdated } = z
      .object({ answerId: uuidSchema, mode: z.enum(['pin', 'exclude', 'auto']), baseUpdated: z.int() })
      .parse(req.body)
    const room = editable(req.params.id, baseUpdated)
    db.setTurnRecall(room, answerId, mode)
    res.json(db.room(room.id))
  })
  app.post('/api/rooms/:id/memory', (req, res) => {
    const room = editable(req.params.id, req.body.baseUpdated)
    db.transaction(() => db.saveMemory(room, snapshotSchema.parse(req.body), '직접 편집'))
    res.json(db.room(room.id))
  })
  app.post('/api/rooms/:id/summarize', async (req, res) => {
    const room = writable(req.params.id, req.body.baseUpdated)
    if (!completedTurns(room.messages, room.messages.length, room.processed))
      throw new Error('새로 요약할 문답이 없습니다.')
    const { background, jobId } = jobOptions.parse(req.body)
    const bot = roomBot(room)
    const s = roomSettings(db.settings, room.prefs)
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
  const contextRequest = z.object({
    content: z.string().trim().max(100000),
    continuation: z.literal(true).optional(),
    retry: z.boolean().default(false),
    retryGuidance: z.string().max(1000, '추가 지침은 1,000자까지 입력할 수 있습니다.').trim().optional(),
    retryMessageId: uuidSchema.optional(),
    retryVersionId: uuidSchema.optional(),
    onceIds: z.array(uuidSchema).max(maxOnceTurns).optional(),
    baseUpdated: z.int().optional(),
  })
  const sendRequest = contextRequest.extend({
    ...jobOptions.shape,
    count: z.int(),
    retry: z.boolean(),
    allowNoHistory: z.boolean().optional(),
  })
  async function prepareChat(room: Room, s: Settings, request: z.infer<typeof contextRequest>) {
    const { retry, retryGuidance, retryMessageId, baseUpdated } = request
    if (
      request.continuation &&
      (retry ||
        !request.content ||
        request.content.length > 1000 ||
        (room.prefs.continuePrompt && room.prefs.continuePrompt !== request.content))
    )
      throw new Error('채팅방이 변경되었습니다. 다시 열어 주세요.')
    if ((baseUpdated !== undefined || request.onceIds?.length) && room.updated !== baseUpdated)
      throw new Error('채팅방이 변경되었습니다. 다시 열어 주세요.')
    if (retry) {
      const pair = lastPair(room)
      if (!pair) throw new Error('다시 생성할 답변이 없습니다.')
      if (
        (retryMessageId !== undefined && retryMessageId !== pair.answerId) ||
        (request.retryVersionId &&
          request.retryVersionId !== (room.answerVersions?.[pair.answerId]?.id ?? pair.answerId))
      )
        throw new Error('다시 생성할 답변이 변경되었습니다. 채팅방을 다시 열어 주세요.')
    } else if (retryGuidance !== undefined || retryMessageId !== undefined || request.retryVersionId) {
      throw new Error('추가 지침과 대상 답변은 다시 생성할 때만 지정할 수 있습니다.')
    }
    // Rewind both the transcript and its memory for the preview and the call.
    // The existing answer stays in storage until a replacement succeeds.
    const pos = room.count - (retry ? 1 : 0)
    const source = retry ? { ...room, ...db.beforeAnswer(room, pos) } : room
    const turns: Turn[] = !retry && request.content ? [{ role: 'user', content: request.content }] : []
    const bot = roomBot(source)
    const selection = turnSelection(room, pos, request.onceIds)
    const version = generation
    const initialSettings = db.settings
    const messages = room.messages.slice(0, pos).concat(turns)
    const context = await compose(engine, bot, source, s, messages, selection, retryGuidance)
    // Locking, changing the model or editing the story while a cold worker starts invalidates this request.
    if (version !== generation || db.settings !== initialSettings || !isDeepStrictEqual(roomBot(source), bot))
      throw new Error('설정이나 작품이 변경되었습니다. 채팅방을 다시 열어 주세요.')
    if (!db.roomUnchanged(room)) throw new Error('대화가 변경되었습니다. 다시 확인해 주세요.')
    return { pos, turns, bot, context }
  }
  app.post('/api/rooms/:id/context', async (req, res) => {
    const request = contextRequest.parse(req.body)
    const room = db.room(req.params.id)
    const { context } = await prepareChat(room, roomSettings(db.settings, room.prefs), request)
    res.json(context)
  })
  app.get('/api/rooms/:id/memory-context', (req, res) => {
    const room = db.room(req.params.id)
    res.json(recordingContext(roomBot(room), room, roomSettings(db.settings, room.prefs)))
  })
  app.post('/api/rooms/:id/send', async (req, res) => {
    const room = writable(req.params.id)
    const s = roomSettings(db.settings, room.prefs)
    const request = sendRequest.parse(req.body)
    const { retry, count, background, jobId, allowNoHistory } = request
    if (count !== room.count) throw new Error('대화가 변경되었습니다. 채팅방을 다시 열어 주세요.')
    if (!retry && !request.content) throw new Error('보낼 내용을 입력해 주세요.')
    assertModelConsent(s, 'chat')
    const { pos, turns, bot, context } = await prepareChat(room, s, request)
    if (res.destroyed) return
    if (jobs.has(room.id)) throw new Error('이 채팅방에서 응답을 생성 중입니다.')
    const { pinShortfall } = context
    if (pinShortfall) {
      res.status(409).json({
        error: `고정한 대화 원문을 모두 담으려면 약 ${pinShortfall.toLocaleString('ko-KR')}토큰이 더 필요합니다. 고정을 해제하거나 입력 한도를 늘려 주세요.`,
        pinShortfall,
      })
      return
    }
    if (request.onceIds?.length) {
      const requested = request.onceIds.filter((id) => room.turnRecall?.[id] !== 'pin')
      const included = context.recallReport.selected?.filter(
        (s) => s.mode === 'once' && (s.outcome === 'history' || s.outcome === 'included'),
      )
      if ((included?.length ?? 0) !== requested.length)
        throw new Error(
          '이번 응답에 선택한 턴을 모두 담을 수 없어 전송하지 않았습니다. 컨텍스트 미리보기에서 검색 설정과 한도를 확인하거나 선택을 줄여 주세요.',
        )
    }
    const { historyShortfall } = context
    if (historyShortfall && !allowNoHistory) {
      res.status(409).json({
        error: `직전 대화 한 쌍을 포함하려면 입력 한도가 약 ${historyShortfall}토큰 더 필요합니다.`,
        historyShortfall,
      })
      return
    }
    const model = config(room, s)
    const batchId = randomUUID()
    if (!background) res.type('application/x-ndjson')
    const { job, finished } = jobs.start(
      room,
      s,
      retry ? 'retry' : 'send',
      turns[0]?.content ?? '',
      jobId,
      async (work) => {
        let edited: SavedEdits | undefined
        await generateForRoom(
          db,
          work,
          {
            roomId: room.id,
            model,
            spec: context,
            promptCache: room.prefs.promptCache,
            budget: requestBudget(s, 'chat', model.maxTokens, room.prefs.inputLimit),
            kind: retry ? 'retry' : 'chat',
            batchId,
            position: pos + turns.length,
          },
          (answer) => {
            turns.push({ role: 'assistant', content: setStatusTurn(bot, answer, context.turnNumber) })
            const activated = new Set(context.activatedCharacters)
            const available = displayAssets(
              { ...bot, characters: bot.characters.filter((c) => activated.has(c.id)) },
              allowsExpressions({
                ...bot,
                prompt: [bot.prompt || bot.title, roomInstructions(room)].filter(Boolean).join('\n\n'),
              }),
            )
            if (retry) {
              // Only changes that survived the rewind may override the new recording.
              edited = db.replaceAnswer(room, turns[0], { available })
              return
            }
            if (!db.roomUnchanged(room)) {
              const current = db.room(room.id)
              if (!isDeepStrictEqual(room.memory, current.memory))
                edited = { base: room.memory, saved: current.memory }
            }
            db.replaceAfter(room.id, pos, turns, {
              available,
              continuations: request.continuation ? { [pos]: true } : undefined,
            })
          },
        )
        const saved = db.room(room.id)
        const pending = completedTurns(saved.messages, saved.messages.length, saved.processed)
        const interval = memoryInterval(saved.prefs, s)
        if (interval > 0 && pending >= interval)
          await summarize(db, saved, s, roomBot(saved), work, batchId, edited)
      },
      message,
      background
        ? undefined
        : (event) => {
            if (!res.destroyed) res.write(JSON.stringify(event) + '\n')
          },
      request.continuation,
    )
    if (background) res.status(202).json(job)
    await finished
    if (!background && !res.destroyed) res.end()
  })
  const handler: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent || res.destroyed) return next(err)
    const issue = err instanceof z.ZodError ? err.issues[0] : undefined
    const validation = issue && {
      field: issue.path.join('.'),
      detail: /[가-힣]/.test(issue.message) ? issue.message : undefined,
    }
    res.status(err instanceof SaveConflict ? 409 : 400).json({ error: message(err), validation })
  }
  app.use('/api', handler)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: '경로를 찾을 수 없습니다.' })
  })
  function resetApprovals() {
    generation++
    credits.reset()
    if (
      routerTargets(db.settings).length ||
      db.settings.connections?.some((c) => c.provider === 'openrouter')
    )
      jobs.routerChanged()
    db.clearSources()
    engine.clear()
    approval.clear()
  }
  return { app, db, jobs, resetApprovals, importing }
}
