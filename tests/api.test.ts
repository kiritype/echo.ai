import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, get, type Server } from 'node:http'
import https from 'node:https'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { json } from 'node:stream/consumers'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import referenceCatalog from '../model-catalog.json' with { type: 'json' }
import { createApp } from '../server/app.ts'
import { tokens } from '../server/chat/transcript.ts'
import { connectedSettings, consentScope, googleStudioUrl } from '../shared/models/modelRoutes.ts'
import { defaultRoomModels } from '../shared/models/roomModels.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'
import { routerSearchEngines, searchChatEnabled, searchChatPatch } from '../shared/models/searchChat.ts'
import type { FeatureCatalog, SearchPrice } from '../shared/models/reference.ts'
import { characterLabels } from '../shared/characters/characterNames.ts'
import { labEnabled, roomLabs } from '../labs/registry.ts'
import { cacheModels, costUsd } from '../shared/models/modelCatalog.ts'
import { seedIds, seeds } from '../server/storage/seeds.ts'
import { phoneCall, phoneWork } from './tupleFixture.ts'
import { summarizeReceipts, type RoomReceipt, type TokenReceipt } from '../shared/chat/tokenReceipt.ts'
import type { LabEvidence } from '../shared/models/labEvidence.ts'
import type { UsageReport } from '../shared/chat/usage.ts'
import type {
  AnswerPreview,
  Context,
  Library,
  Memory,
  MemoryChanges,
  MemoryContext,
  ModelOption,
  PromptSource,
  RelationEvent,
  Room,
} from '../shared/types.ts'

const referenceUrl = 'https://catalog.echoai.cftm.net/model-catalog-v3.json'
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function assertBranchedMemory(branch: Memory, original: Memory) {
  const ids = [original, branch].flatMap((m) => [...m.facts, ...m.relations].map((item) => item.id))
  for (const id of ids) assert.match(id, uuidV4)
  assert.equal(new Set(ids).size, ids.length)
  const contents = (m: Memory) => ({
    summary: m.summary,
    facts: m.facts.map(({ id, ...fact }) => fact),
    relations: m.relations.map(({ id, ...relation }) => relation),
  })
  assert.deepEqual(contents(branch), contents(original))
}

type Call = {
  model: string
  reasoning_effort?: string
  max_tokens: number
  temperature: number
  messages: { role: string; content: string }[]
  stream: boolean
  response_format?: { type: string }
}
type Event = { delta?: string; done?: boolean; summarizing?: boolean; warning?: string; error?: string }

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port
}

async function localLibrary(t: TestContext) {
  const parent = resolve(tmpdir())
  const dir = await mkdtemp(join(parent, 'echo-library-'))
  t.after(async () => {
    assert.equal(dirname(dir), parent)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  return {
    write: (contents: string) => writeFile(join(dir, 'initial-library.json'), contents),
    open: (edit?: (db: ReturnType<typeof createApp>['db']) => void) => {
      const { db } = createApp(dir)
      try {
        edit?.(db)
        return db.library()
      } finally {
        db.db.close()
      }
    },
  }
}

test('a fresh database without a local library stays empty, even if a file appears later', async (t) => {
  const { write, open } = await localLibrary(t)
  const saved = open()
  assert.deepEqual(saved.bots, [])
  assert.equal(saved.settings.contextSize, 100_000)
  await write(JSON.stringify([{ ...seeds[0], prompt: '가'.repeat(8000) }]))
  assert.deepEqual(open(), saved)
})

test('first launch stores conditional main instructions before room choices are available', async (t) => {
  const { write, open } = await localLibrary(t)
  const prompt = '{{#when::{{getvar::season}}::is::winter}}눈{{/when}}'
  await write(JSON.stringify([{ ...seeds[0], prompt, autoImageKeys: false }]))
  const first = open()
  assert.equal(first.bots[0].prompt, prompt)
  assert.equal(first.bots[0].autoImageKeys, false)
  assert.deepEqual(open(), first)
})

test('seed stories keep distinct UUIDs and use their original aliases for cover art', () => {
  assert.equal(seeds.length, Object.keys(seedIds).length)
  assert.equal(new Set(seeds.map((bot) => bot.id)).size, seeds.length)
  for (const [sourceId, id] of Object.entries(seedIds)) {
    assert.match(id, uuidV4)
    const story = seeds.find((bot) => bot.id === id)
    assert.equal(story?.sourceId, sourceId)
    assert.equal(story?.cover, '/art/' + sourceId + '.webp')
  }
})

test('a local initial library assigns legacy IDs once and keeps existing UUIDs', async (t) => {
  const { write, open } = await localLibrary(t)
  const legacy = { ...seeds[0], id: 'local-story', sourceId: undefined, title: '새 작품' }
  const existing = { ...seeds[1], sourceId: legacy.id }
  await write('\uFEFF' + JSON.stringify([legacy, existing]))
  const saved = open((db) => {
    const { bots } = db.library()
    assert.equal(bots.length, 2)
    assert.deepEqual(db.bot(existing.id), existing)
    const id = bots.find((bot) => bot.id !== existing.id)!.id
    assert.match(id, uuidV4)
    const story = db.bot(id)
    assert.deepEqual(story, { ...legacy, id, sourceId: legacy.id })
    const history = db.history('bot:' + id)
    assert.equal(history.length, 1)
    assert.deepEqual(history[0].value, story)
    assert.equal(db.start(story).botId, id)
    db.saveBot({ ...story, title: '수정한 작품' })
  })
  await write('{')
  assert.deepEqual(open(), saved)
  await write(JSON.stringify(seeds))
  assert.deepEqual(open(), saved)
})

test('invalid initial libraries fail atomically and an explicit empty array is respected', async (t) => {
  const { write, open } = await localLibrary(t)
  const legacy = { ...seeds[0], id: 'duplicate-legacy', sourceId: undefined }
  for (const invalid of [
    '{',
    '{}',
    JSON.stringify([seeds[0], {}]),
    JSON.stringify([seeds[0], seeds[0]]),
    JSON.stringify([legacy, legacy]),
  ]) {
    await write(invalid)
    assert.throws(() => open(), /initial-library\.json/)
  }
  await write('[]')
  assert.deepEqual(open().bots, [])
  await write(JSON.stringify(seeds))
  assert.deepEqual(open().bots, [])
})

test('an imported library keeps the default chat limit and respects later edits', async (t) => {
  const { write, open } = await localLibrary(t)
  const large = { ...seeds[0], prompt: '가'.repeat(7000) }
  await write(JSON.stringify([seeds[1], large]))
  const saved = open()
  assert.equal(saved.settings.contextSize, 100_000)
  assert.equal(saved.settings.memorySize, 8192)
  assert.equal(open().settings.contextSize, 100_000)
  open((db) => db.saveSettings({ ...db.settings, contextSize: 3072 }))
  assert.equal(open().settings.contextSize, 3072)
})

test('new chat budgets skip optional profiles, include mandatory ones and respect the maximum', async (t) => {
  for (const [always, expected] of [
    [false, 100_000],
    [true, 131072],
  ] as const) {
    const { write, open } = await localLibrary(t)
    const characters = seeds[0].characters.map((c) => ({ ...c, always, description: '나'.repeat(100000) }))
    await write(JSON.stringify([{ ...seeds[0], prompt: '가'.repeat(5000), characters }]))
    assert.equal(open().settings.contextSize, expected)
  }
})

async function setup(t: TestContext, stories = seeds, options?: Parameters<typeof createApp>[1]) {
  const parent = resolve(tmpdir())
  const temp = await mkdtemp(join(parent, 'echo-api-'))
  await writeFile(join(temp, 'initial-library.json'), JSON.stringify(stories))
  const { app, db, resetApprovals } = createApp(temp, options)
  t.after(resetApprovals)
  const server = createServer(app)
  const calls: Call[] = []
  const routes: string[] = []
  const replies: (string | null | (() => Promise<string | { text: string; finish: string }>))[] = []
  const reports: object[] = []
  const model = createServer(async (req, res) => {
    if (!replies.length || (req.url !== '/v1/chat/completions' && req.url !== '/memory/v1/chat/completions'))
      return res.writeHead(404).end()
    routes.push(req.url)
    calls.push((await json(req)) as Call)
    const reply = replies.shift()
    const response = typeof reply === 'function' ? await reply() : reply
    const text = typeof response === 'object' && response ? response.text : response
    const chunk = (content: string) =>
      'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n'
    res.setHeader('Content-Type', 'text/event-stream')
    if (text == null) return res.end(chunk('미완성')) // EOF without [DONE]
    if (text.includes('<echo-events')) {
      for (const char of text) res.write(chunk(char))
    } else {
      res.write(chunk(text.slice(0, 1)))
      res.write(chunk(text.slice(1)))
    }
    if (response && typeof response === 'object')
      res.write(
        'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: response.finish }] }) + '\n\n',
      )
    const usage = reports.shift()
    if (usage) res.write('data: ' + JSON.stringify({ choices: [], usage }) + '\n\n')
    res.end('data: [DONE]\n\n')
  })
  t.after(async () => {
    await Promise.all([server[Symbol.asyncDispose](), model[Symbol.asyncDispose]()])
    db.db.close()
    assert.equal(dirname(temp), parent)
    await rm(temp, { recursive: true, maxRetries: 3 })
  })
  const base = await listen(server)
  const baseUrl = (await listen(model)) + '/v1'
  const request = (path: string, body?: unknown) =>
    fetch(
      base + '/api/' + path,
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: base },
            body: JSON.stringify(body),
          },
    )
  async function api<T = Room>(path: string, body?: unknown): Promise<T> {
    const response = await request(path, body)
    const result = await response.json()
    assert.equal(response.status, 200, result.error)
    return result
  }
  const { settings } = await api<Library>('library')
  await api<Library>('settings', {
    ...settings,
    separate: true,
    interval: 1,
    chat: { ...settings.chat, baseUrl, model: 'writer' },
    memory: { ...settings.memory, baseUrl, model: 'small' },
  })
  const initial = await api('bots/' + stories[0].id + '/rooms', {})
  const path = 'rooms/' + initial.id
  // Provider tests configure a new default and explicitly copy it to the fixture room.
  // A plain POST to /settings must never change an existing room's model.
  async function selectDefaults(draft: unknown) {
    const library = await api<Library>('settings', draft)
    const current = await api(path)
    const { prefs } = await api(path + '/prefs', {
      baseUpdated: current.updated,
      title: current.title,
      prefs: { ...current.prefs, models: defaultRoomModels(library.settings) },
    })
    initial.prefs.models = prefs.models
    return library
  }
  async function send(count: number, content: string, retry = false, roomPath = path): Promise<Event[]> {
    const response = await request(roomPath + '/send', { count, content, retry })
    assert.match(response.headers.get('content-type') ?? '', /application\/x-ndjson/)
    return (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  }
  return {
    base,
    api,
    selectDefaults,
    db,
    request,
    initial,
    path,
    send,
    replies,
    calls,
    routes,
    reports,
    resetApprovals,
    temp,
  }
}

test('tuple state survives reload, rewinds for regeneration and stays separate on a branch', async (t) => {
  const { api, initial, path, send, replies, calls } = await setup(t, [phoneWork])
  await api(path + '/prefs', {
    title: initial.title,
    prefs: { ...initial.prefs, memoryInterval: 0, historyTurns: 0 },
  })
  const saved = (await api<Library>('library')).bots.find((bot) => bot.id === phoneWork.id)
  assert.deepEqual(saved?.components[0].tuple, phoneWork.components[0].tuple)
  const first = phoneCall()
  const second = phoneCall('해변')
  const replacement = phoneCall('정원')
  replies.push(first, second, replacement)
  assert.ok((await send(initial.count, '출발')).at(-1)?.done)
  const reload = await api(path)
  assert.equal(reload.messages.at(-1)?.content, first)
  assert.ok((await send(reload.count, '계속')).at(-1)?.done)
  const sent = calls[1].messages.map((m) => m.content).join('\n')
  assert.equal(sent.split('[[3,2],[8,0]]').length, 2)
  assert.equal(sent.split('<Phone d=').length, 2)
  assert.match(sent, /강당/)
  assert.doesNotMatch(sent, /미확인|답장한다/)
  const room = await api(path)
  const branch = await api(path + '/branch', { count: room.count })
  const preview = (where: string, retry = false) =>
    api<Context>(where + '/context', { content: retry ? '' : '다음', retry })
  assert.deepEqual((await preview(path)).activatedLore, ['entry1'])
  const before = await preview(path, true)
  assert.deepEqual(before.activatedLore, ['entry0'])
  assert.doesNotMatch(before.system, /해변/)
  assert.ok((await send(room.count, '', true)).at(-1)?.done)
  assert.equal((await api(path)).messages.at(-1)?.content, replacement)
  assert.deepEqual((await preview(path)).activatedLore, ['entry2'])
  assert.deepEqual((await preview('rooms/' + branch.id)).activatedLore, ['entry1'])
  assert.equal((await api('rooms/' + branch.id)).messages.at(-1)?.content, second)
})

test('empty preview reserves the same keyword window as the next input without sending a blank message', async (t) => {
  const sample = {
    ...seeds[0],
    characters: [
      ...seeds[0].characters,
      { id: 'guest', name: '정원', description: '여행자', avatar: '', always: false, scanTurns: 1 },
    ],
    components: [
      { id: 'status', name: 'Status', code: 'function Status(){return <div/>}', description: '현재 장소' },
    ],
    lore: ['달빛역', '우체국', '정원', '별빛'].map((word, i) => ({
      id: String(i),
      title: word,
      keywords: [word],
      content: word,
      always: false,
      enabled: true,
      scanTurns: [3, undefined, 1, 2][i],
    })),
  }
  const { api, path, initial, send, replies } = await setup(t, [sample])
  await api(path + '/prefs', { title: initial.title, prefs: { ...initial.prefs, memoryInterval: 0 } })
  replies.push('도착.\n<Status place="달빛역" />', '비가 온다.', '정원에 별빛이 비친다.')
  for (const [i, content] of ['출발', '우체국', '다음'].entries()) {
    assert.ok((await send(initial.count + i * 2, content)).at(-1)?.done)
  }
  const preview = (content: string, retry = false) => api<Context>(path + '/context', { content, retry })
  const empty = await preview('')
  const filled = await preview('계속')
  assert.equal(empty.turnNumber, 4)
  assert.deepEqual(filled.activatedLore, ['3'])
  assert.deepEqual(empty.loreReport, filled.loreReport)
  assert.deepEqual(empty.activatedCharacters, filled.activatedCharacters)
  assert.ok(!empty.activatedCharacters.includes('guest'))
  assert.equal(empty.inputParts.input, 0)
  assert.deepEqual(empty.messages, filled.messages.slice(0, -1))
  const retry = await preview('', true)
  assert.equal(retry.turnNumber, 3)
  assert.deepEqual(retry.activatedLore, ['1', '0'])
})

test('hybrid recall is room scoped, validates replies and cancels stale inference before sending', async (t) => {
  const seen: { ask: string; docs: { turn: number; text: string }[] }[] = []
  let score = async () => new Map([[1, 0.93]])
  const { api, path, initial, send, replies, calls, request, resetApprovals } = await setup(t, seeds, {
    embeddings: {
      async score(ask, docs) {
        seen.push({ ask, docs })
        return score()
      },
      clear() {},
    },
  })
  assert.equal(initial.prefs.searchMode, 'hybrid')
  const prefs = { ...initial.prefs, historyTurns: 1, chunkTurns: 1, memoryInterval: 0 }
  const save = (change: Partial<Room['prefs']>) =>
    api(path + '/prefs', { title: initial.title, prefs: { ...prefs, ...change } })
  await save({})
  replies.push('시계탑 안에 있어.', '살짝 비가 와.', '강변에서 보자.')
  for (const [i, text] of ['금빛 열쇠', '오늘 날씨', '소풍 계획'].entries()) {
    await send(initial.count + i * 2, text)
  }
  const room = await api(path)
  const content = '금빛 열쇠는 어디야?'
  const preview = () => api<Context>(path + '/context', { content })
  await api(path + '/context', { retry: true, content: '' })
  assert.equal(seen.length, 0)
  const found = await preview()
  assert.equal(found.recallReport?.method, 'hybrid')
  assert.match(found.system, /시계탑/)
  assert.deepEqual(
    seen[0].docs.map((d) => d.turn),
    [1],
  )
  assert.equal(seen[0].ask, content)
  score = async () => new Map([[1, 0.42]])
  const rejected = await preview()
  assert.equal(rejected.recallReport?.method, 'hybrid')
  assert.doesNotMatch(rejected.system, /시계탑/)
  score = async () => {
    throw new Error('PRIVATE WORKER ERROR')
  }
  const fallback = await preview()
  assert.equal(fallback.recallReport?.method, 'fallback')
  assert.match(fallback.system, /시계탑/)
  assert.doesNotMatch(JSON.stringify(fallback), /PRIVATE WORKER ERROR/)
  for (const change of [
    { searchMode: 'keyword' as const },
    { historyTurns: 0 },
    { recall: { ...prefs.recall!, enabled: false } },
  ]) {
    await save(change)
    await preview()
  }
  assert.equal(seen.length, 3)
  await save({})
  for (const action of [async () => resetApprovals(), () => save({ sensitivity: 37 })]) {
    let start!: () => void
    let finish!: () => void
    const started = new Promise<void>((resolve) => {
      start = resolve
    })
    const wait = new Promise<void>((resolve) => {
      finish = resolve
    })
    score = async () => {
      start()
      await wait
      return new Map([[1, 0.99]])
    }
    const sending = request(path + '/send', { count: room.count, content, retry: false })
    await started
    await action()
    finish()
    assert.equal((await sending).status, 400)
  }
  assert.equal(calls.length, 3)
})

test('room input limits follow both the connection and model and leave previous receipts unchanged', async (t) => {
  const { api, selectDefaults, path, initial, request, send, replies, calls } = await setup(t)
  const settings = connectedSettings((await api<Library>('library')).settings)
  const route = { connectionId: settings.chat.connectionId!, model: settings.chat.model }
  const other = { ...settings.connections[0], id: 'other-local', name: '두 번째 연결' }
  const tokens = 8192
  const globalLimit = 4096
  const select = (chat = settings.chat) =>
    selectDefaults({
      ...settings,
      chat,
      interval: 0,
      contextSize: globalLimit,
      connections: [...settings.connections, other],
      modelCatalog: [{ ...route, info: { contextWindow: tokens + initial.prefs.maxTokens } }],
    })
  const prefs = (limit?: number) => ({
    title: initial.title,
    prefs: { ...initial.prefs, inputLimit: limit === undefined ? undefined : { ...route, tokens: limit } },
  })
  const preview = (room = path) => api<Context>(room + '/context', { content: '계속' })
  await select()
  assert.equal((await preview()).inputLimit, globalLimit)
  await api(path + '/prefs', prefs(tokens))
  assert.equal((await preview()).inputLimit, tokens)
  const second = await api('bots/' + initial.botId + '/rooms', {})
  assert.equal((await preview('rooms/' + second.id)).inputLimit, globalLimit)
  assert.equal((await request(path + '/prefs', prefs(tokens + 1))).status, 400)
  assert.equal((await preview()).inputLimit, tokens)

  await select({ ...settings.chat, model: 'other-writer' })
  assert.equal((await preview()).inputLimit, globalLimit)
  await select({ ...settings.chat, connectionId: other.id })
  assert.equal((await preview()).inputLimit, globalLimit)
  await select()
  const content = '가'.repeat(globalLimit + 1)
  const before = await api<Context>(path + '/context', { content })
  assert.equal(before.inputLimit, tokens)
  assert.ok(before.estimatedTokens > globalLimit)
  replies.push('답변')
  assert.ok((await send(initial.count, content)).at(-1)?.done)
  assert.deepEqual(calls[0].messages, [{ role: 'system', content: before.system }, ...before.messages])

  await api(path + '/prefs', prefs())
  assert.equal((await preview()).inputLimit, globalLimit)
  assert.equal((await request(path + '/context', { content })).status, 400)
  assert.equal((await api<TokenReceipt[]>(path + '/receipts'))[0].inputLimit, tokens)
})

test('a Gemini room writes its cache preference to chat and retry only, preserving memory defaults', async (t) => {
  const { api, selectDefaults, base, path, initial, request, send } = await setup(t)
  const settings = connectedSettings((await api<Library>('library')).settings)
  const provider = 'google' as const
  const route = { connectionId: settings.chat.connectionId!, model: 'gemini-4-carbon', provider }
  const connections = settings.connections.map((c) =>
    c.id === route.connectionId ? { ...c, provider, apiKey: 'mock', baseUrl: googleStudioUrl } : c,
  )
  const chat = { ...settings.chat, ...route, baseUrl: googleStudioUrl, reasoningEffort: 'medium' as const }
  const next = { ...settings, chat, memory: chat, connections, separate: false }
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  const preference = { ...route, mode: 'no-write' }
  const prefs = (promptCache?: object) => ({
    title: initial.title,
    prefs: { ...initial.prefs, promptCache, reasoning: { ...route, level: 'high' } },
  })
  for (const change of [
    { mode: 'prefix' },
    { mode: 'invalid' },
    { connectionId: 'other' },
    { model: 'other' },
  ]) {
    assert.equal((await request(path + '/prefs', prefs({ ...preference, ...change }))).status, 400)
  }
  await api(path + '/prefs', prefs(preference))
  assert.deepEqual((await api(path)).prefs.promptCache, preference)
  const localFetch = globalThis.fetch
  const received: [string, string | undefined][] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith(base + '/api/')) return localFetch(url, init)
    assert.ok(url.startsWith(googleStudioUrl + '/models/gemini-4-carbon:streamGenerateContent'))
    const { generationConfig: config, cacheControl } = JSON.parse(String(init.body))
    received.push([config.thinkingConfig.thinkingLevel, cacheControl?.mode])
    const text =
      config.responseSchema || config.responseJsonSchema
        ? JSON.stringify({ summary: '테스트', facts: [], relations: [] })
        : '다음 장면'
    return Response.json({
      candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      usageMetadata: {
        promptTokenCount: 20000,
        cachedContentTokenCount: 12000,
        candidatesTokenCount: 2500,
        thoughtsTokenCount: 500,
      },
    })
  })
  assert.ok((await send(initial.count, '계속')).at(-1)?.done)
  assert.ok((await send(initial.count + 2, '', true)).at(-1)?.done)
  await api(path + '/prefs', prefs())
  assert.ok((await send(initial.count + 2, '다음')).at(-1)?.done)
  assert.deepEqual(received, [
    ['HIGH', 'OFF'],
    ['MEDIUM', undefined],
    ['HIGH', 'OFF'],
    ['MEDIUM', undefined],
    ['HIGH', undefined],
    ['MEDIUM', undefined],
  ])
  const receipts = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(receipts.length, 6)
  assert.ok(receipts.every((r) => r.usage.cacheRead === 12000 && r.usage.input === 20000))
})

function heliumModels(initial: Library['settings']) {
  const settings = connectedSettings(initial)
  const route = {
    provider: 'google' as const,
    connectionId: settings.chat.connectionId!,
    model: 'gemini-4-helium',
  }
  const connections = settings.connections.map((c) =>
    c.id === route.connectionId
      ? { ...c, provider: route.provider, apiKey: 'mock', baseUrl: googleStudioUrl }
      : c,
  )
  const chat = { ...settings.chat, ...route, baseUrl: googleStudioUrl, reasoningEffort: 'low' as const }
  const memory = { ...chat, model: 'gemini-helium', reasoningEffort: 'minimal' as const, maxTokens: 1536 }
  const next = { ...settings, connections, chat, memory, separate: true }
  return { route, chat, memory, next }
}

test('Helium keeps both model IDs, room and memory thinking levels and per-request estimates', async (t) => {
  const { api, selectDefaults, base, path, initial, send } = await setup(t)
  const { route, chat, memory, next } = heliumModels((await api<Library>('library')).settings)
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  const saved = (await api<Library>('library')).settings
  assert.equal(saved.chat.reasoningEffort, 'low')
  assert.equal(saved.memory.reasoningEffort, 'minimal')
  const reasoning = { ...route, level: 'xhigh' }
  await api(path + '/prefs', { title: initial.title, prefs: { ...initial.prefs, reasoning } })
  assert.deepEqual((await api(path)).prefs.reasoning, reasoning)
  const preview = await api<Context>(path + '/context', { content: '계속' })

  const local = globalThis.fetch
  const calls: [string, number][] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith(base + '/api/')) return local(url, init)
    const { generationConfig: config } = JSON.parse(String(init.body))
    const model = config.responseJsonSchema ? memory.model : chat.model
    assert.equal(url, googleStudioUrl + '/models/' + model + ':streamGenerateContent?alt=sse')
    calls.push([config.thinkingConfig?.thinkingLevel, config.maxOutputTokens])
    const text = config.responseJsonSchema
      ? JSON.stringify({ summary: '기억', facts: [], relations: [] })
      : '답변'
    return Response.json({
      candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      usageMetadata: {
        promptTokenCount: 4000,
        cachedContentTokenCount: 1000,
        candidatesTokenCount: 300,
        thoughtsTokenCount: 200,
      },
    })
  })
  assert.ok((await send(initial.count, '계속')).at(-1)?.done)
  await api(path + '/prefs', { title: initial.title, prefs: initial.prefs })
  assert.ok((await send(initial.count + 2, '', true)).at(-1)?.done)
  assert.deepEqual(calls, [
    ['XHIGH', initial.prefs.maxTokens],
    ['MINIMAL', memory.maxTokens],
    ['LOW', initial.prefs.maxTokens],
    ['MINIMAL', memory.maxTokens],
  ])

  assert.equal(preview.estimatedInputCostUsd, (preview.estimatedTokens * 1.5) / 1e6)
  const receipts = (await api<TokenReceipt[]>(path + '/receipts')).reverse()
  assert.deepEqual(
    receipts.map((r) => r.model),
    [chat.model, memory.model, chat.model, memory.model],
  )
  const estimate = (3000 * 1.5 + 1000 * 0.075 + 500 * 7.5) / 1e6
  for (const r of receipts) assert.equal(costUsd(r.rates, r.usage), estimate)
  const { groups } = await api<UsageReport>('usage')
  assert.equal(
    groups.reduce((n, g) => n + g.totals.estimated, 0),
    4,
  )
  for (const { totals } of groups) assert.equal(totals.estimatedUsd, estimate * totals.requests)
})

test('Google thinking capability gates saved levels without guessing levels for new models', async (t) => {
  const { api, selectDefaults, base, path, initial, request, send } = await setup(t)
  const { route, chat, memory, next } = heliumModels((await api<Library>('library')).settings)
  const future = 'gemini-future-text'
  const local = globalThis.fetch
  const calls: [string, unknown][] = []
  let thinking = true
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith(base + '/api/')) return local(url, init)
    // Pricing can be unavailable while the authenticated model list still works.
    if (url === referenceUrl) return new Response(null, { status: 503 })
    if (url.startsWith('https://aistudio.google.com/docs/')) return new Response(null, { status: 503 })
    if (url === googleStudioUrl + '/models?pageSize=1000') {
      return Response.json({
        models: [chat.model, memory.model, future].map((id) => ({
          name: 'models/' + id,
          supportedGenerationMethods: ['generateContent'],
          outputTokenLimit: 65536,
          thinking: id === future || thinking,
        })),
      })
    }
    const { generationConfig: config } = JSON.parse(String(init.body))
    const model = url.match(/\/models\/([^:]+):streamGenerateContent/)?.[1]
    assert.ok(model)
    calls.push([model, config.thinkingConfig])
    const text = config.responseJsonSchema
      ? JSON.stringify({ summary: '기억', facts: [], relations: [] })
      : '답변'
    return Response.json({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] })
  })

  const refresh = async (enabled: boolean, model = chat.model) => {
    thinking = enabled
    const config = { ...chat, model, apiKey: 'mock' }
    const catalog = await api<{ options: ModelOption[] }>('models', { slot: 'chat', config, inspect: true })
    assert.deepEqual(
      catalog.options.map((o) => o.info?.thinking),
      [enabled, enabled, true],
    )
    const modelCatalog = cacheModels(next, { [route.connectionId]: catalog })
    const draft = { ...next, chat: { ...chat, model }, modelCatalog }
    await selectDefaults({ ...draft, externalConsent: consentScope(draft) })
    next.modelCatalog = (await api<Library>('library')).settings.modelCatalog
    for (const { id } of catalog.options) {
      const info = next.modelCatalog?.find((e) => e.model === id)?.info
      assert.equal(info?.maxOutput, 65536)
      assert.equal(info?.thinking, id === future || enabled)
    }
  }
  const prefs = (level: string) => ({
    title: initial.title,
    prefs: { ...initial.prefs, reasoning: { ...route, level } },
  })
  await refresh(true)
  await api(path + '/prefs', prefs('xhigh'))
  await refresh(false)
  assert.equal((await request(path + '/prefs', prefs('high'))).status, 400)
  assert.ok((await send(initial.count, '계속')).at(-1)?.done)
  const retry = async () => assert.ok((await send(initial.count + 2, '', true)).at(-1)?.done)
  await retry()
  await refresh(true)
  await retry()
  await refresh(true, future)
  await retry()
  assert.deepEqual(calls, [
    [chat.model, undefined],
    [memory.model, undefined],
    [chat.model, undefined],
    [memory.model, undefined],
    [chat.model, { thinkingLevel: 'XHIGH' }],
    [memory.model, { thinkingLevel: 'MINIMAL' }],
    [future, undefined],
    [memory.model, { thinkingLevel: 'MINIMAL' }],
  ])
})

test('refreshing local and custom endpoints does not contact the public catalog', async (t) => {
  const { api, base } = await setup(t)
  const { chat } = (await api<Library>('library')).settings
  const local = globalThis.fetch
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith(base + '/api/')) return local(url, init)
    requests.push(String(url))
    return Response.json({ data: [{ id: 'example' }] })
  })
  for (const [provider, baseUrl] of [
    ['custom', chat.baseUrl],
    ['openai', 'https://proxy.example.org/v1'],
  ]) {
    const config = { ...chat, provider, baseUrl, apiKey: 'mock' }
    const result = await api<{ models: string[]; reference?: unknown }>('models', {
      slot: 'chat',
      config,
      inspect: true,
    })
    assert.deepEqual(result.models, ['example'])
    assert.equal(result.reference, undefined)
    assert.deepEqual(requests.splice(0), [baseUrl + '/models'])
  }
})

test('Studio refresh replaces verified levels and prices without restarting or repricing old receipts', async (t) => {
  const { api, selectDefaults, base, path, initial, request, send } = await setup(t)
  const { chat, next } = heliumModels((await api<Library>('library')).settings)
  const model = 'gemini-example'
  const route = { connectionId: chat.connectionId, provider: chat.provider, model }
  const config = { ...chat, model }
  const draft = { ...next, chat: config, memory: config, separate: false }
  const first = { levels: ['low', 'high'], rates: { input: 10, output: 20 } }
  const second = { levels: ['minimal', 'medium'], rates: { input: 12, output: 24 } }
  const local = globalThis.fetch
  const sent: unknown[] = []
  const initialRevision = referenceCatalog.revision + 1
  let revision = initialRevision
  let lookups = 0
  let offline = false
  let thinking = true
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const address = String(url)
    if (address.startsWith(base + '/api/')) return local(url, init)
    if (address === referenceUrl) {
      lookups++
      if (offline) return new Response(null, { status: 503 })
      const catalog = structuredClone(referenceCatalog)
      return Response.json({
        ...catalog,
        revision,
        google: { ...catalog.google, [model]: revision === initialRevision ? first : second },
      })
    }
    if (address.startsWith('https://aistudio.google.com/docs/')) return new Response(null, { status: 503 })
    if (address === googleStudioUrl + '/models?pageSize=1000') {
      return Response.json({
        models: [{ name: 'models/' + model, supportedGenerationMethods: ['generateContent'], thinking }],
      })
    }
    assert.equal(address, googleStudioUrl + '/models/' + model + ':streamGenerateContent?alt=sse')
    sent.push(JSON.parse(String(init.body)).generationConfig.thinkingConfig)
    return Response.json({
      candidates: [{ content: { parts: [{ text: '답변' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100 },
    })
  })

  const save = async (modelCatalog: Library['settings']['modelCatalog']) => {
    await selectDefaults({ ...draft, externalConsent: consentScope(draft), modelCatalog })
    draft.modelCatalog = (await api<Library>('library')).settings.modelCatalog
    return draft.modelCatalog!.find((e) => e.model === model)!.info.reference
  }
  const refresh = async () => {
    const catalog = await api<{ options: ModelOption[]; reference: { source: string; revision: number } }>(
      'models',
      { slot: 'chat', config: { ...config, apiKey: 'mock' }, inspect: true },
    )
    assert.equal(catalog.reference.source, offline ? 'saved' : 'remote')
    assert.equal(catalog.reference.revision, revision)
    const published = catalog.options[0].info?.reference
    assert.ok(published)
    const expected = revision === initialRevision ? first : second
    assert.deepEqual(published.levels, expected.levels)
    assert.deepEqual(published.rates, expected.rates)
    assert.deepEqual(await save(cacheModels(draft, { [route.connectionId]: catalog })), published)
    const quote = await api<Context>(path + '/context', { content: '다음' })
    assert.equal(quote.estimatedInputCostUsd, (quote.estimatedTokens * expected.rates.input) / 1e6)
    return published
  }
  const prefs = (level: string) => ({
    title: initial.title,
    prefs: { ...initial.prefs, memoryInterval: 0, reasoning: { ...route, level } },
  })
  const published = await refresh()
  const forged = structuredClone(draft.modelCatalog!)
  forged[0].info.reference = { ...published, levels: ['xhigh'], rates: { input: 0, output: 0 } }
  assert.deepEqual(await save(forged), published)
  assert.equal((await request(path + '/prefs', prefs('xhigh'))).status, 400)
  await api(path + '/prefs', prefs('high'))
  assert.ok((await send(initial.count, '계속')).at(-1)?.done)
  revision++
  await refresh()
  const retry = async () => assert.ok((await send(initial.count + 2, '', true)).at(-1)?.done)
  await retry() // Neither the room's high nor the global low remains supported.
  await api(path + '/prefs', prefs('medium'))
  offline = true
  await refresh()
  await retry()
  thinking = false
  await refresh()
  await retry()
  assert.equal(lookups, 4)
  assert.deepEqual(sent, [{ thinkingLevel: 'HIGH' }, undefined, { thinkingLevel: 'MEDIUM' }, undefined])
  const receipts = (await api<TokenReceipt[]>(path + '/receipts')).reverse()
  assert.deepEqual(
    receipts.map((r) => r.rates),
    [first.rates, second.rates, second.rates, second.rates],
  )
})

async function carbonRoom(t: TestContext, trial: boolean) {
  const fixture = await setup(t, [phoneWork])
  const { api, path, selectDefaults, initial } = fixture
  const settings = connectedSettings((await api<Library>('library')).settings)
  const baseUrl = vertexUrl('example-project', 'global')
  const model = 'gemini-4-carbon'
  const provider = 'vertex' as const
  const chat = { ...settings.chat, provider, baseUrl, model, reasoningEffort: 'high' as const }
  const connectionId = chat.connectionId!
  const connections = settings.connections.map((c) =>
    c.id === connectionId ? { ...c, provider, apiKey: 'mock', baseUrl } : c,
  )
  const draft = {
    ...settings,
    chat,
    memory: chat,
    connections,
    separate: false,
    labs: { cacheOptimization: trial },
  }
  const save = async () => {
    const result = await selectDefaults({ ...draft, externalConsent: consentScope(draft) })
    draft.modelCatalog = result.settings.modelCatalog
    return result.settings
  }
  await save()
  const grant = { provider, connectionId, baseUrl, model, mode: 'interactions' as const }
  const modify = (extra: Partial<Room['prefs']> = {}) => ({
    title: initial.title,
    prefs: { ...initial.prefs, cacheOptimization: grant, memoryInterval: 0, ...extra },
  })
  const preview = (content = '장면 진행') => api<Context>(path + '/context', { content })
  return { ...fixture, chat, draft, grant, save, modify, preview }
}

test('refresh applies the complete verified feature list, never a client-supplied model or a price', async (t) => {
  const { api, base, chat, draft, save } = await carbonRoom(t, false)
  const local = globalThis.fetch
  let revision = referenceCatalog.revision + 1
  const asOf = referenceCatalog.asOf
  const flex = [{ provider: 'openrouter' as const, model: 'example/model', verifiedAt: asOf }]
  const verified = { cacheOptimization: { mode: 'interactions', verifiedAt: asOf } }
  let enabled = true
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (String(url).startsWith(base + '/api/')) return local(url, init)
    if (String(url) === referenceUrl)
      return Response.json({
        ...referenceCatalog,
        revision,
        flex: enabled ? flex : [],
        vertex: enabled ? { [chat.model]: verified, 'other-model': verified } : {},
      })
    assert.match(String(url), /^https:\/\/aiplatform\.googleapis\.com\//)
    return Response.json({ publisherModels: [{ name: 'publishers/google/models/gemini-example' }] })
  })
  const refresh = async () => {
    const result = await api<{ reference: { features: FeatureCatalog } }>('models', {
      slot: 'chat',
      config: { ...chat, apiKey: 'mock' },
      inspect: true,
    })
    draft.featureCatalog = result.reference.features
    return result.reference.features
  }
  const expected = { revision, asOf, flex, cacheOptimization: [{ model: chat.model, verifiedAt: asOf }] }
  const next = await refresh()
  assert.deepEqual(next, expected)
  next.flex[0].model = 'example/forged'
  assert.deepEqual((await save()).featureCatalog, expected)
  enabled = false
  revision++
  await refresh()
  assert.deepEqual((await save()).featureCatalog, { revision, asOf, flex: [], cacheOptimization: [] })
  draft.featureCatalog = expected
  assert.equal((await save()).featureCatalog?.revision, revision)
})

test('Carbon optimization needs an authentic catalog grant, exact global route and room choice', async (t) => {
  const { api, request, base, path, chat, grant, draft, save, modify, preview, temp, initial } =
    await carbonRoom(t, false)
  const local = globalThis.fetch
  const approval = { mode: 'interactions', verifiedAt: referenceCatalog.asOf } as const
  let revision = referenceCatalog.revision
  let entry: object | undefined
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init: RequestInit) => {
    const address = String(url)
    if (address.startsWith(base + '/api/')) return local(url, init)
    if (address === referenceUrl)
      return Response.json({ ...referenceCatalog, revision, vertex: entry ? { [chat.model]: entry } : {} })
    assert.ok(address.startsWith('https://aiplatform.googleapis.com/v1beta1/publishers/google/models?'))
    return Response.json({ publisherModels: [{ name: 'publishers/google/models/' + chat.model }] })
  })
  const refresh = async (row?: object) => {
    entry = row
    revision++
    const catalog = await api<{ options: ModelOption[]; reference: { features: FeatureCatalog } }>('models', {
      slot: 'chat',
      config: { ...chat, apiKey: 'mock' },
      inspect: true,
    })
    draft.featureCatalog = catalog.reference.features
    draft.modelCatalog = cacheModels(draft, { [grant.connectionId]: catalog })
    await save()
  }
  const mode = async () => (await preview()).route?.cacheOptimization
  assert.equal((await request(path + '/prefs', modify())).status, 400)
  await refresh({ cacheOptimization: approval })
  assert.equal((await request(path + '/prefs', modify())).status, 400)
  draft.labs.cacheOptimization = true
  await save()
  assert.equal(await mode(), undefined)
  for (const bad of [
    { baseUrl: vertexUrl('example-project', 'us-east1') },
    { baseUrl: vertexUrl('other-project', 'global') },
    { model: 'gemini-4-argon' },
    { connectionId: 'different' },
  ]) {
    assert.equal(
      (await request(path + '/prefs', modify({ cacheOptimization: { ...grant, ...bad } }))).status,
      400,
    )
  }
  await api(path + '/prefs', modify())
  assert.equal(await mode(), 'interactions')
  const { db } = createApp(temp)
  try {
    assert.deepEqual(db.roomSettings(initial.id).prefs.cacheOptimization, grant)
    assert.deepEqual(db.settings.modelCatalog?.[0].info.reference?.cacheOptimization, approval)
  } finally {
    db.db.close()
  }
  await api(path + '/prefs', modify(searchChatPatch(chat, true)))
  assert.equal(await mode(), undefined)
  await api(path + '/prefs', modify(searchChatPatch(chat, false)))
  assert.equal(await mode(), 'interactions')
  await refresh()
  assert.equal(await mode(), undefined)
  await refresh({ cacheOptimization: false })
  draft.modelCatalog![0].info.reference!.cacheOptimization = approval
  draft.labs.cacheOptimization = true
  await save()
  assert.equal(draft.modelCatalog![0].info.reference?.cacheOptimization, false)
  assert.equal(await mode(), undefined)
})

test('bundled Carbon supports opt-in before a hit, splits chat and retry, preserves lore and never resends failures', async (t) => {
  const { api, base, request, path, initial, chat, grant, draft, save, modify, preview, send } =
    await carbonRoom(t, true)
  const evidence = () => api<LabEvidence[]>('labs/evidence')
  assert.deepEqual(await evidence(), [])
  const original = await preview()
  assert.equal(original.route?.cacheOptimization, undefined)
  await api(path + '/prefs', modify({ memoryInterval: 1 }))
  const active = await preview()
  assert.equal(active.route?.cacheOptimization, 'interactions')
  for (const key of [
    'inputParts',
    'system',
    'messages',
    'activatedLore',
    'loreReport',
    'memoryUsage',
  ] as const)
    assert.deepEqual(active[key], original[key])
  type Wire = {
    system_instruction: string
    input: { type: string; content: { text: string }[] }[]
    store: boolean
    previous_interaction_id?: string
  }
  const outgoing: Wire[] = []
  const ordinary: string[] = []
  const local = globalThis.fetch
  let fail = false
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith(base + '/api/')) return local(url, init)
    const payload = JSON.parse(String(init.body))
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer mock')
    assert.equal(init.redirect, 'error')
    if (!url.endsWith('/interactions')) {
      assert.equal(url, chat.baseUrl + '/models/' + chat.model + ':streamGenerateContent?alt=sse')
      const memory = !!payload.generationConfig.responseJsonSchema
      ordinary.push(memory ? 'memory' : 'chat')
      const text = memory ? JSON.stringify({ summary: '기록', facts: [], relations: [] }) : '일반 답변'
      return Response.json({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] })
    }
    assert.equal(
      url,
      'https://aiplatform.googleapis.com/v1beta1/projects/example-project/locations/global/interactions',
    )
    outgoing.push(payload)
    const text = outgoing.length === 1 ? phoneCall('해변') : phoneCall('정원')
    const usage = {
      total_input_tokens: 11000,
      total_cached_tokens: 7300,
      total_output_tokens: 250,
      total_thought_tokens: 39,
    }
    const frames = [
      { event_type: 'step.start', step: { type: 'model_output' }, index: 0 },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text } },
      { event_type: 'step.stop', index: 0 },
      { event_type: 'interaction.completed', interaction: { status: 'completed', usage } },
    ]
    const body = frames
      .slice(0, fail ? 2 : 4)
      .map((frame) => 'data: ' + JSON.stringify(frame) + '\n\n')
      .join('')
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  })
  assert.ok((await send(initial.count, '장면 진행')).at(-1)?.done)
  const first = outgoing[0]
  assert.equal(first.store, false)
  assert.equal(first.previous_interaction_id, undefined)
  assert.equal(first.system_instruction + first.input.at(-2)!.content[0].text, active.system)
  assert.equal(first.input.at(-1)?.content[0].text, '장면 진행')
  const count = initial.count + 2
  const branch = await api(path + '/branch', { count })
  const retry = await request(path + '/send', {
    count,
    retry: true,
    retryGuidance: '한 문단으로',
    content: '',
  })
  assert.match(await retry.text(), /"done":true/)
  assert.equal(outgoing[1].system_instruction, first.system_instruction)
  assert.match(outgoing[1].input.at(-2)!.content[0].text, /한 문단으로/)
  assert.doesNotMatch(JSON.stringify(outgoing[1]), /해변/)
  const receipts = (await api<TokenReceipt[]>(path + '/receipts')).reverse()
  assert.deepEqual(
    receipts.map((r) => r.cacheOptimization),
    ['interactions', undefined, 'interactions', undefined],
  )
  assert.deepEqual(receipts[0].usage, {
    input: 11000,
    cacheRead: 7300,
    output: 289,
    reasoning: 39,
    visible: 250,
  })
  assert.deepEqual(receipts[0].loreReport, active.loreReport)
  const confirmed = await evidence()
  assert.deepEqual(confirmed, [
    {
      feature: 'cacheOptimization',
      connectionId: grant.connectionId,
      provider: 'vertex',
      model: chat.model,
      firstAt: receipts[0].at,
      lastAt: receipts[2].at,
    },
  ])
  assert.deepEqual(ordinary, ['memory', 'memory'])
  await api(path + '/edit', { pos: count - 1, content: '수정된 답변' })
  const edited = await preview('계속')
  assert.equal(edited.messages.at(-2)?.content, '수정된 답변')
  const branched = await api<Context>('rooms/' + branch.id + '/context', { content: '계속' })
  assert.match(branched.messages.at(-2)!.content, /해변/)
  fail = true
  const interrupted = await send(count, '계속')
  assert.ok(interrupted.at(-1)?.error)
  assert.match(JSON.stringify(outgoing[2].input), /수정된 답변/)
  assert.doesNotMatch(JSON.stringify(outgoing[2].input), /한 문단으로/)
  assert.equal(outgoing.length, 3)
  assert.deepEqual(ordinary, ['memory', 'memory'])
  assert.equal((await api(path)).count, count)
  draft.labs.cacheOptimization = false
  await save()
  assert.equal((await preview()).route?.cacheOptimization, undefined)
  assert.deepEqual((await api(path)).prefs.cacheOptimization, grant)
  await api(path + '/prefs', modify({ cacheOptimization: undefined }))
  assert.ok((await send(count, '마침')).at(-1)?.done)
  assert.deepEqual(ordinary, ['memory', 'memory', 'chat'])
  assert.deepEqual(await evidence(), confirmed)
})

test('Vertex catalog refresh enables, reprices and revokes SearchChat on a new model without an app update', async (t) => {
  const { api, selectDefaults, base, path, initial, request, send, temp } = await setup(t)
  const settings = connectedSettings((await api<Library>('library')).settings)
  const provider = 'vertex' as const
  const baseUrl = vertexUrl('example-project', 'global')
  const model = 'gemini-new-example'
  const chat = { ...settings.chat, provider, baseUrl, model }
  const id = chat.connectionId!
  const connections = settings.connections.map((c) =>
    c.id === id ? { ...c, provider, apiKey: 'mock', baseUrl } : c,
  )
  const draft = { ...settings, connections, chat, memory: chat, separate: false }
  const preview = async () => (await api<Context>(path + '/context', { content: '계속' })).route?.searchChat
  const first = { billing: 'query', unitUsd: 0.012 } as const
  const second = { billing: 'request', unitUsd: 0.03 } as const
  let revision = referenceCatalog.revision
  let searchChat: SearchPrice | false = first
  const sent: unknown[] = []
  const local = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init: RequestInit) => {
    const address = String(url)
    if (address.startsWith(base + '/api/')) return local(url, init)
    if (address === referenceUrl) {
      return Response.json({ ...referenceCatalog, revision, vertex: { [model]: { searchChat } } })
    }
    if (address.startsWith('https://aiplatform.googleapis.com/v1beta1/publishers/google/models?')) {
      return Response.json({ publisherModels: [{ name: 'publishers/google/models/' + model }] })
    }
    assert.equal(address, baseUrl + '/models/' + model + ':streamGenerateContent?alt=sse')
    const { tools } = JSON.parse(String(init.body))
    sent.push(tools)
    const groundingMetadata = tools ? { webSearchQueries: ['first', 'second'] } : undefined
    return Response.json({
      candidates: [{ content: { parts: [{ text: '답변' }] }, finishReason: 'STOP', groundingMetadata }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100 },
    })
  })
  const save = async (modelCatalog: Library['settings']['modelCatalog']) => {
    await selectDefaults({ ...draft, externalConsent: consentScope(draft), modelCatalog })
    draft.modelCatalog = (await api<Library>('library')).settings.modelCatalog
    return draft.modelCatalog?.find((e) => e.model === model)?.info.reference
  }
  const refresh = async (value: SearchPrice | false) => {
    searchChat = value
    revision++
    const catalog = await api<{ options: ModelOption[] }>('models', {
      slot: 'chat',
      config: { ...chat, apiKey: 'mock' },
      inspect: true,
    })
    assert.deepEqual(catalog.options[0].info?.reference?.searchChat, value)
    const applied = await save(cacheModels(draft, { [id]: catalog }))
    assert.deepEqual(applied?.searchChat, value)
  }
  const verifyStored = (enabled: boolean) => {
    const { db } = createApp(temp)
    try {
      const prefs = db.roomSettings(initial.id).prefs
      assert.deepEqual(prefs.vertexSearchChat, { connectionId: id, baseUrl })
      assert.equal(searchChatEnabled(db.settings, prefs), enabled)
    } finally {
      db.db.close()
    }
  }
  await save([])
  const enable = {
    title: initial.title,
    prefs: { ...initial.prefs, memoryInterval: 0, ...searchChatPatch(chat, true) },
  }
  assert.equal((await request(path + '/prefs', enable)).status, 400)
  await refresh(first)
  assert.equal(await preview(), undefined)
  await api(path + '/prefs', enable)
  assert.equal(await preview(), true)
  verifyStored(true)
  assert.ok((await send(initial.count, '계속')).at(-1)?.done)
  await refresh(second)
  const retry = async () => assert.ok((await send(initial.count + 2, '', true)).at(-1)?.done)
  await retry()
  await refresh(false)
  const forged = structuredClone(draft.modelCatalog!)
  forged[0].info.reference!.searchChat = first
  assert.equal((await save(forged))?.searchChat, false)
  assert.equal(await preview(), undefined)
  verifyStored(false)
  await retry()
  const tools = [{ googleSearch: {} }]
  assert.deepEqual(sent, [tools, tools, undefined])
  const receipts = (await api<TokenReceipt[]>(path + '/receipts')).reverse()
  assert.deepEqual(
    receipts.map((entry) => entry.searchChat),
    [{ ...first, queries: 2 }, { ...second, queries: 2 }, undefined],
  )
})

test('OpenRouter SearchChat saves each engine and isolates tool, citations and provider totals', async (t) => {
  const { api, selectDefaults, base, path, initial, request, send, temp } = await setup(t)
  const settings = connectedSettings((await api<Library>('library')).settings)
  const provider = 'openrouter' as const
  const chat = { ...settings.chat, provider, baseUrl: '', model: 'sample/stories' }
  const connections = settings.connections.map((c) =>
    c.id === chat.connectionId ? { ...c, provider, apiKey: 'mock', baseUrl: '' } : c,
  )
  const next = { ...settings, chat, memory: chat, connections, separate: false }
  const prefs = (grant?: unknown) => ({
    title: initial.title,
    prefs: { ...initial.prefs, memoryInterval: 1, openRouterSearchChat: grant },
  })
  const patch = (engine: string, connectionId = chat.connectionId) => prefs({ connectionId, engine })
  const preview = () => api<Context>(path + '/context', { content: '다음' })
  const local = globalThis.fetch
  const seen: string[] = []
  const url = 'https://example.org/quote'
  const source = {
    type: 'url_citation',
    url_citation: { url, title: 'source-title', content: 'private-excerpt' },
  }
  const annotations = [
    source,
    source,
    { type: 'file' },
    { type: 'url_citation', url_citation: { url: 'javascript:alert(1)' } },
  ]
  const privateMetadata = /source-title|example\.org|private-excerpt|private-query/
  t.mock.method(globalThis, 'fetch', async (dest: string, init: RequestInit) => {
    if (String(dest).startsWith(base + '/api/')) return local(dest, init)
    assert.equal(String(dest), 'https://openrouter.ai/api/v1/chat/completions')
    const body = JSON.parse(String(init.body))
    assert.equal(body.model, chat.model)
    assert.equal(body.plugins, undefined)
    assert.doesNotMatch(String(init.body), privateMetadata)
    const memory = !!body.response_format
    const engine = body.tools?.[0].parameters.engine
    if (engine) {
      assert.equal(memory, false)
      assert.deepEqual(body.tools, [{ type: 'openrouter:web_search', parameters: { engine } }])
      assert.match(body.messages[0].content, /\[서치챗\].*웹 검색/)
    } else {
      assert.equal(body.tools, undefined)
      assert.doesNotMatch(body.messages[0].content, /\[서치챗\]/)
    }
    seen.push(memory ? 'memory' : (engine ?? 'chat'))
    const content = memory ? JSON.stringify({ summary: '기억', facts: [], relations: [] }) : '답변'
    const usage = {
      cost: 0.019,
      prompt_tokens: 100,
      completion_tokens: 15,
      ...(engine &&
        engine !== 'parallel' && {
          server_tool_use_details: {
            web_search_requests: engine === 'native' ? 0 : 2,
            tool_calls_requested: 2,
            tool_calls_executed: 2,
          },
        }),
    }
    if (engine === 'exa') {
      const delta = { annotations }
      const frames = [
        { choices: [{ delta: { content } }] },
        { choices: [{ delta, finish_reason: 'stop' }], usage },
        { choices: [{ delta }] },
        { choices: [], usage },
      ]
      return new Response(
        frames.map((frame) => 'data: ' + JSON.stringify(frame) + '\n\n').join('') + 'data: [DONE]\n\n',
      )
    }
    const message = { content, ...(engine && engine !== 'native' && { annotations }) }
    return Response.json({ choices: [{ message, finish_reason: 'stop' }], usage })
  })
  assert.equal((await request(path + '/prefs', patch('auto'))).status, 400)
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  assert.equal((await preview()).route?.searchChat, undefined)
  for (const bad of [
    patch('made-up'),
    patch('auto', 'other'),
    prefs({ connectionId: chat.connectionId, engine: 'auto', allow_uncapped_native: true }),
  ]) {
    assert.equal((await request(path + '/prefs', bad)).status, 400)
  }
  let count = initial.count
  for (const engine of routerSearchEngines) {
    await api(path + '/prefs', patch(engine))
    const saved = await api(path + '/prefs', prefs())
    assert.deepEqual(saved.prefs.openRouterSearchChat, { engine, connectionId: chat.connectionId })
    assert.equal((await preview()).route?.routerSearchEngine, engine)
    assert.equal((await api<MemoryContext>(path + '/memory-context')).route?.searchChat, undefined)
    const retry = count !== initial.count
    assert.ok((await send(count, retry ? '' : '계속', retry)).at(-1)?.done)
    const room = await api(path)
    count = room.count
    if (engine === 'native') assert.equal(room.searchAttributions, undefined)
    else
      assert.deepEqual(room.searchAttributions?.[room.messageIds!.at(-1)!], {
        sources: [{ title: 'source-title', uri: url }],
      })
    assert.doesNotMatch(JSON.stringify(room.messages), privateMetadata)
  }
  const { db } = createApp(temp)
  try {
    const saved = db.roomSettings(initial.id).prefs
    assert.equal(searchChatEnabled(db.settings, saved), true)
    assert.equal(searchChatEnabled({ chat: { ...chat, connectionId: 'other' } }, saved), false)
  } finally {
    db.db.close()
  }
  await api(path + '/prefs', prefs(false))
  assert.ok((await send(count, '', true)).at(-1)?.done)
  assert.equal((await api(path)).searchAttributions, undefined)
  assert.deepEqual(
    seen,
    [...routerSearchEngines, 'chat'].flatMap((engine) => [engine, 'memory']),
  )
  const receipts = (await api<TokenReceipt[]>(path + '/receipts')).reverse()
  assert.doesNotMatch(JSON.stringify(receipts), privateMetadata)
  assert.deepEqual(
    receipts.flatMap((r) => (r.searchChat ? [r.searchChat] : [])),
    routerSearchEngines.map((routerEngine) => ({
      routerEngine,
      ...(routerEngine !== 'parallel' && { queries: routerEngine === 'native' ? 0 : 2 }),
    })),
  )
  assert.ok(receipts.every((r) => r.usage.costUsd === 0.019))
})

for (const location of ['studio', 'global', 'asia-northeast3']) {
  test(`Gemini SearchChat (${location}) keeps room sources out of memory, receipts and replacement answers`, (t) =>
    exerciseRoomSearch(t, location))
}

async function exerciseRoomSearch(t: TestContext, location: string) {
  const { api, selectDefaults, base, path, initial, request, send } = await setup(t)
  const settings = connectedSettings((await api<Library>('library')).settings)
  const provider = location === 'studio' ? ('google' as const) : ('vertex' as const)
  const baseUrl = provider === 'google' ? googleStudioUrl : vertexUrl('example-project', location)
  const chat = { ...settings.chat, provider, model: 'gemini-4-carbon', baseUrl }
  const prefs = (searchChat?: boolean) => ({
    title: initial.title,
    prefs: {
      ...initial.prefs,
      memoryInterval: 1,
      ...(searchChat !== undefined && searchChatPatch(chat, searchChat)),
    },
  })
  const preview = (room = path) => api<Context>(room + '/context', { content: '계속' })
  assert.equal((await request(path + '/prefs', prefs(true))).status, 400) // unsupported local route
  const connections = settings.connections.map((c) =>
    c.id === chat.connectionId ? { ...c, provider, apiKey: 'mock', baseUrl } : c,
  )
  const next = { ...settings, chat, memory: chat, connections, separate: false }
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  assert.equal((await preview()).route?.searchChat, undefined)
  for (const patch of [
    { vertexSearchChat: { connectionId: 'other', baseUrl: vertexUrl('example-project', 'global') } },
    {
      vertexSearchChat: {
        connectionId: chat.connectionId,
        baseUrl: vertexUrl('different-project', 'global'),
      },
    },
    ...(provider === 'vertex' ? [{ searchChat: true }] : []),
  ]) {
    assert.equal(
      (await request(path + '/prefs', { title: initial.title, prefs: { ...prefs().prefs, ...patch } }))
        .status,
      400,
    )
  }
  await api(path + '/prefs', prefs(true))
  const retained = (await api(path + '/prefs', prefs())).prefs // older client
  if (provider === 'vertex')
    assert.deepEqual(retained.vertexSearchChat, { connectionId: chat.connectionId, baseUrl })
  else assert.equal(retained.searchChat, true)
  const other = await api('bots/' + initial.botId + '/rooms', {})
  assert.equal((await preview('rooms/' + other.id)).route?.searchChat, undefined)
  const active = await preview()
  assert.equal(active.route?.searchChat, true)
  assert.match(active.system, /\[서치챗\].*Google 검색/)
  assert.equal((await api<MemoryContext>(path + '/memory-context')).route?.searchChat, undefined)
  await selectDefaults({ ...settings, externalConsent: consentScope(settings) })
  const inactive = await preview()
  assert.equal(inactive.route?.searchChat, undefined)
  assert.doesNotMatch(inactive.system, /\[서치챗\]/)
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  assert.equal((await preview()).route?.searchChat, true)

  const web = { title: 'source-title', uri: 'https://example.org/source-link' }
  const suggestions = '<div>search-suggestion</div>'
  const metadata = /private-query|source-title|source-link|search-suggestion/
  const groundingMetadata = {
    webSearchQueries: ['private-query-a', 'private-query-b', ' private-query-a ', ''],
    groundingChunks: [{ web }],
    searchEntryPoint: { renderedContent: suggestions },
  }
  const local = globalThis.fetch
  const calls: string[] = []
  let grounded = true
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith(base + '/api/')) return local(url, init)
    assert.equal(url, baseUrl + '/models/gemini-4-carbon:streamGenerateContent?alt=sse')
    assert.doesNotMatch(String(init.body), metadata)
    const { generationConfig, tools, systemInstruction } = JSON.parse(String(init.body))
    const memory = !!generationConfig.responseJsonSchema
    if (memory || !tools) {
      assert.equal(tools, undefined)
      assert.doesNotMatch(systemInstruction.parts[0].text, /\[서치챗\]/)
    } else {
      assert.deepEqual(tools, [provider === 'vertex' ? { googleSearch: {} } : { google_search: {} }])
      assert.match(systemInstruction.parts[0].text, /\[서치챗\]/)
    }
    calls.push(memory ? 'memory' : tools ? 'search' : 'chat')
    const text = memory ? JSON.stringify({ summary: '기억', facts: [], relations: [] }) : '답변'
    const attribution = tools && grounded ? { groundingMetadata } : {}
    // The same grounding data can arrive in both a text and a terminal frame.
    const frames = [
      { candidates: [{ content: { parts: [{ text }] }, ...attribution }] },
      {
        candidates: [{ finishReason: 'STOP', ...attribution }],
        usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 40 },
      },
    ]
    return new Response(frames.map((frame) => 'data: ' + JSON.stringify(frame) + '\n\n').join(''), {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  })

  assert.ok((await send(initial.count, '계속')).at(-1)?.done)
  const room = await api(path)
  const answerId = room.messageIds!.at(-1)!
  const attribution = provider === 'vertex' ? { sources: [web] } : { sources: [web], suggestions }
  assert.deepEqual(room.searchAttributions, { [answerId]: attribution })
  assert.doesNotMatch(JSON.stringify(room.messages), metadata)
  assert.doesNotMatch(JSON.stringify(await preview()), metadata)
  assert.equal((await api('rooms/' + other.id)).searchAttributions, undefined)
  await selectDefaults({ ...settings, externalConsent: consentScope(settings) })
  assert.deepEqual((await api(path)).searchAttributions?.[answerId], attribution)
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  grounded = false
  assert.ok((await send(room.count, '', true)).at(-1)?.done)
  assert.equal((await api(path)).searchAttributions, undefined)
  grounded = true
  assert.ok((await send(room.count, '', true)).at(-1)?.done)
  assert.deepEqual((await api(path)).searchAttributions?.[answerId], attribution)
  await api(path + '/prefs', prefs(false))
  assert.equal((await preview()).route?.searchChat, undefined)
  assert.ok((await send(room.count, '', true)).at(-1)?.done)
  assert.equal((await api(path)).searchAttributions, undefined)
  assert.deepEqual(calls, ['search', 'memory', 'search', 'memory', 'search', 'memory', 'chat', 'memory'])
  const receipts = (await api<TokenReceipt[]>(path + '/receipts')).reverse()
  assert.doesNotMatch(JSON.stringify(receipts), metadata)
  const usage = { billing: 'query', unitUsd: 0.014, queries: 2 }
  assert.deepEqual(
    receipts.map((entry) => entry.searchChat),
    [usage, undefined, { ...usage, queries: 0 }, undefined, usage, undefined, undefined, undefined],
  )
  await api(path + '/prefs', prefs(true))
  assert.ok((await send(room.count, '', true)).at(-1)?.done)
  assert.ok((await api(path)).searchAttributions?.[answerId])
  const edited = await api(path + '/edit', { pos: room.count - 1, content: '수정본' })
  assert.equal(edited.searchAttributions, undefined)
  assert.ok((await send(room.count, '', true)).at(-1)?.done)
  const latest = await api(path)
  assert.ok(latest.searchAttributions?.[answerId])
  await api(path + '/delete-pair', {
    inputId: latest.messageIds!.at(-2)!,
    answerId,
    baseUpdated: latest.updated,
  })
  assert.equal((await api(path)).searchAttributions, undefined)
}

test('Gemini room Flex is independent for answers, retries and automatic or manual memory', async (t) => {
  const { api, selectDefaults, base, path, initial, request, send } = await setup(t)
  const settings = connectedSettings((await api<Library>('library')).settings)
  const chat = {
    provider: 'google' as const,
    connectionId: settings.chat.connectionId!,
    model: 'gemini-4-carbon',
  }
  const memory = { ...chat, model: 'gemini-3.8-flash' }
  const future = { ...chat, model: 'gemini-future-text' }
  const connections = settings.connections.map((c) =>
    c.id === chat.connectionId
      ? { ...c, provider: chat.provider, apiKey: 'mock', baseUrl: googleStudioUrl }
      : c,
  )
  const next = {
    ...settings,
    connections,
    separate: true,
    chat: { ...settings.chat, ...chat, baseUrl: googleStudioUrl },
    memory: { ...settings.memory, ...memory, baseUrl: googleStudioUrl },
    labs: { flex: true },
  }
  const calls: string[] = []
  let reportStandard = false
  let expectedChat = chat.model
  let approved: (typeof chat)[] = []
  let revision = referenceCatalog.revision + 1
  function packet(url: string, body: string, flex: boolean) {
    const { generationConfig, service_tier } = JSON.parse(body)
    assert.equal(service_tier, flex ? 'flex' : undefined)
    const recording = generationConfig.responseJsonSchema || generationConfig.responseSchema
    const model = recording ? memory.model : expectedChat
    assert.ok(url.startsWith(googleStudioUrl + '/models/' + model + ':streamGenerateContent'))
    calls.push((recording ? 'memory' : 'chat') + '/' + (service_tier ?? 'standard'))
    const text = recording ? JSON.stringify({ summary: '다음 장면', facts: [], relations: [] }) : '대답'
    return {
      candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      usageMetadata: {
        serviceTier: flex && !reportStandard ? 'FLEX' : 'STANDARD',
        promptTokenCount: 20000,
        cachedContentTokenCount: 12000,
        candidatesTokenCount: 2500,
        thoughtsTokenCount: 500,
      },
    }
  }
  const localFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith(base + '/api/')) return localFetch(url, init)
    if (url === referenceUrl)
      return Response.json({
        ...referenceCatalog,
        revision,
        flex: approved.map(({ provider, model }) => ({ provider, model, officialAt: referenceCatalog.asOf })),
      })
    if (url.startsWith('https://aistudio.google.com/docs/')) return new Response(null, { status: 503 })
    if (url === googleStudioUrl + '/models?pageSize=1000')
      return Response.json({
        models: [chat, memory].map(({ model }) => ({
          name: 'models/' + model,
          supportedGenerationMethods: ['generateContent'],
        })),
      })
    return Response.json(packet(url, String(init.body), false))
  })
  t.mock.method(
    https,
    'request',
    (url: string, options: https.RequestOptions, reply: (r: Readable) => void) => {
      assert.equal(options.method, 'POST')
      return Object.assign(new EventEmitter(), {
        end(body: string) {
          const stream = Readable.from([Buffer.from(JSON.stringify(packet(url, body, true)))])
          reply(Object.assign(stream, { statusCode: 200, rawHeaders: ['Content-Type', 'application/json'] }))
        },
      })
    },
  )

  const prefs = (flex?: object, memoryInterval = 1) => ({
    title: initial.title,
    prefs: { ...initial.prefs, flex, memoryInterval },
  })
  const preview = async (room = path) => (await api<Context>(room + '/context', { content: '계속' })).route
  await selectDefaults({ ...next, labs: { flex: false }, externalConsent: consentScope(next) })
  assert.equal((await request(path + '/prefs', prefs({ chat }))).status, 400)
  assert.equal((await request(path + '/prefs', prefs({ memory }))).status, 400)
  const refresh = async () => {
    const result = await api<{ reference: { features: FeatureCatalog } }>('models', {
      slot: 'chat',
      config: { ...next.chat, apiKey: 'mock' },
      inspect: true,
    })
    return result.reference.features
  }
  next.featureCatalog = await refresh()
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  assert.equal((await request(path + '/prefs', prefs({ chat }))).status, 400)
  approved = [chat, memory, future]
  revision++
  next.featureCatalog = await refresh()
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  assert.equal((await preview())?.requestedTier, 'standard')
  for (const invalid of [{ chat: memory }, { memory: chat }, { chat: { ...chat, connectionId: 'other' } }])
    assert.equal((await request(path + '/prefs', prefs(invalid))).status, 400)
  await api(path + '/prefs', prefs({ chat }))
  assert.deepEqual((await api(path + '/prefs', prefs())).prefs.flex, { chat }) // older client
  assert.equal((await preview())?.requestedTier, 'flex')
  const other = await api('bots/' + initial.botId + '/rooms', {})
  assert.equal((await preview('rooms/' + other.id))?.requestedTier, 'standard')
  const disabled = { ...next, labs: { flex: false }, externalConsent: consentScope(next) }
  await selectDefaults(disabled)
  assert.deepEqual((await api(path + '/prefs', prefs())).prefs.flex, { chat })
  assert.equal((await request(path + '/prefs', prefs({ chat, memory }))).status, 400)
  const blocked = await request(path + '/send', { count: initial.count, content: '계속', retry: false })
  assert.equal(blocked.status, 400)
  assert.match((await blocked.json()).error, /Flex.*일반/)
  assert.equal((await request(path + '/context', { content: '계속' })).status, 400)
  assert.deepEqual(calls, [])
  const evidence = () => api<LabEvidence[]>('labs/evidence')
  assert.deepEqual(await evidence(), [])
  const changed = { ...next, chat: next.memory }
  await selectDefaults({ ...changed, externalConsent: consentScope(changed) })
  assert.equal((await preview())?.requestedTier, 'standard')
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  assert.ok((await send(initial.count, '계속')).at(-1)?.done)
  await api(path + '/prefs', prefs({ memory }))
  assert.ok((await send(initial.count + 2, '', true)).at(-1)?.done)
  await api(path + '/prefs', prefs({ memory }, 0))
  assert.ok((await send(initial.count + 2, '다음')).at(-1)?.done)
  assert.equal((await api<MemoryContext>(path + '/memory-context')).route?.requestedTier, 'flex')
  await selectDefaults(disabled)
  assert.equal((await request(path + '/memory-context')).status, 400)
  assert.equal((await request(path + '/summarize', {})).status, 400)
  assert.deepEqual((await api(path)).prefs.flex, { memory })
  assert.equal(calls.length, 5)
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  reportStandard = true // A reported tier overrides the requested tier for pricing.
  await api(path + '/summarize', {})
  assert.deepEqual(calls, [
    'chat/flex',
    'memory/standard',
    'chat/standard',
    'memory/flex',
    'chat/standard',
    'memory/flex',
  ])
  assert.equal((await api(path + '/prefs', prefs({}))).prefs.flex, undefined)
  assert.equal((await api<MemoryContext>(path + '/memory-context')).route?.requestedTier, 'standard')
  const receipts = (await api<TokenReceipt[]>(path + '/receipts')).reverse()
  assert.deepEqual(
    receipts.map((r) => (r.kind === 'retry' ? 'chat' : r.kind) + '/' + r.requestedTier),
    calls,
  )
  const [answer, , retry, automatic, , manual] = receipts
  const confirmed = (route: typeof chat, at: number) => ({
    ...route,
    feature: 'flex',
    firstAt: at,
    lastAt: at,
  })
  assert.deepEqual(await evidence(), [confirmed(memory, automatic.at), confirmed(chat, answer.at)])
  assert.equal(retry.kind, 'retry')
  assert.equal(answer.serviceTier, 'flex')
  assert.equal(answer.rates?.input, 2)
  assert.equal(answer.standardRates?.input, 4)
  assert.equal(retry.rates?.input, 4)
  assert.equal(automatic.serviceTier, 'flex')
  assert.equal(manual.serviceTier, 'standard')
  assert.equal(manual.standardRates, undefined)
  assert.ok(automatic.rates?.input && manual.rates?.input)
  assert.equal(automatic.rates.input * 2, manual.rates.input)

  // The approved catalog also covers an ID with no price or provider lookup yet.
  expectedChat = future.model
  reportStandard = false
  const unpriced = { ...next, chat: { ...next.chat, ...future } }
  await selectDefaults({ ...unpriced, externalConsent: consentScope(unpriced) })
  await api(path + '/prefs', prefs({ chat: future }, 0))
  assert.equal((await preview())?.requestedTier, 'flex')
  assert.ok((await send(initial.count + 4, '다음')).at(-1)?.done)
  assert.equal(calls.at(-1), 'chat/flex')
  const [receipt] = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(receipt.serviceTier, 'flex')
  assert.equal(receipt.rates, undefined)
  const beforeWithdrawal = await evidence()
  assert.deepEqual(beforeWithdrawal.at(-1), confirmed(future, receipt.at))

  approved = []
  revision++
  await selectDefaults({
    ...unpriced,
    featureCatalog: await refresh(),
    externalConsent: consentScope(unpriced),
  })
  assert.deepEqual((await api(path)).prefs.flex, { chat: future })
  const retryRequest = { count: initial.count + 6, content: '', retry: true }
  assert.equal((await request(path + '/send', retryRequest)).status, 400)
  assert.deepEqual(await evidence(), beforeWithdrawal)
  assert.equal(calls.length, 7)
  assert.equal((await api(path + '/prefs', prefs({}, 0))).prefs.flex, undefined)
  assert.equal((await request(path + '/prefs', prefs({ chat: future }))).status, 400)
  assert.ok((await send(initial.count + 6, '', true)).at(-1)?.done)
  assert.equal(calls.at(-1), 'chat/standard')
})

test('Google refresh protects a verified Flex quote and blocks a withdrawn provider offer', async (t) => {
  const { api, selectDefaults, base, path, initial, request, send } = await setup(t)
  const settings = connectedSettings((await api<Library>('library')).settings)
  const connectionId = settings.chat.connectionId!
  const model = 'gemini-future-text'
  const route = { connectionId, provider: 'google' as const, model }
  const chat = { ...settings.chat, ...route, baseUrl: googleStudioUrl }
  const connections = settings.connections.map((c) =>
    c.id === connectionId ? { ...c, provider: route.provider, apiKey: 'mock', baseUrl: googleStudioUrl } : c,
  )
  const next = { ...settings, connections, chat, memory: chat, separate: false, labs: { flex: true } }
  const save = async (modelCatalog: Library['settings']['modelCatalog']) =>
    (await selectDefaults({ ...next, externalConsent: consentScope(next), modelCatalog })).settings
  const prefs = (flex: object) => ({
    title: initial.title,
    prefs: { ...initial.prefs, flex, memoryInterval: 0 },
  })
  const stored = await save([
    {
      connectionId,
      model,
      info: {
        flex: {
          provider: 'google',
          supported: true,
          checkedAt: '2026-12-19',
          rates: { input: 0, output: 0 },
        },
      },
    },
  ])
  assert.equal(stored.modelCatalog?.[0]?.info.flex, undefined)
  const enabled = prefs({ chat: route })
  assert.equal((await request(path + '/prefs', enabled)).status, 400)

  let supported = true
  const support = () =>
    [
      '## Supported models {#supported-models}',
      '| Model | Flex inference |',
      '| --- | :---: |',
      '| [Other](/docs/models/gemini-anchor) | ✔️ |',
      '| [Future](/docs/models/' + model + ') | ' + (supported ? '✔️' : '❌') + ' |',
    ].join('\n')
  const rates = { input: 1.3, output: 7, cacheRead: 0.2 }
  const standard = { input: 2.5, output: 14, cacheRead: 0.2 }
  const table = (tier: string, price: typeof rates) => `${tier}

<table>
<tr><th>Feature</th><th>Paid Tier, per 1M tokens in USD</th></tr>
<tr><th>Input price</th><th>$${price.input}</th></tr>
<tr><td>Output price</td><td>$${price.output}</td></tr>
<tr><td>Context caching price</td><td>$${price.cacheRead}</td></tr>
</table>`
  const pricing = [
    '## Other {#gemini-anchor}',
    table('Flex', { input: 1, output: 2, cacheRead: 0.1 }),
    '## Future {#' + model + '}',
    table('Standard', standard),
    table('Flex', rates),
  ].join('\n')
  const calls: string[] = []
  const markdown: string[] = []
  function packet(url: string, body: string, flex: boolean) {
    assert.ok(url.startsWith(googleStudioUrl + '/models/' + model + ':streamGenerateContent'))
    const tier = JSON.parse(body).service_tier
    calls.push(tier ?? 'standard')
    assert.equal(tier, flex ? 'flex' : undefined)
    return {
      candidates: [{ content: { parts: [{ text: '다음 장면' }] }, finishReason: 'STOP' }],
      usageMetadata: {
        serviceTier: flex ? 'FLEX' : 'STANDARD',
        promptTokenCount: 10000,
        cachedContentTokenCount: 4000,
        candidatesTokenCount: 1000,
      },
    }
  }
  const localFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const address = String(url)
    if (address.startsWith(base + '/api/')) return localFetch(url, init)
    if (address === referenceUrl)
      return Response.json({
        ...referenceCatalog,
        revision: referenceCatalog.revision + 1,
        flex: [{ provider: 'google', model, verifiedAt: referenceCatalog.asOf }],
      })
    const headers = new Headers(init.headers)
    if (address.startsWith('https://aistudio.google.com/docs/')) {
      assert.equal(init.method ?? 'GET', 'GET')
      assert.equal(init.redirect, 'error')
      assert.equal(init.credentials, 'omit')
      assert.equal(headers.get('accept'), 'text/markdown')
      assert.equal(headers.has('x-goog-api-key') || headers.has('authorization'), false)
      markdown.push(address)
      return new Response(address.endsWith('/pricing.md') ? pricing : support(), {
        headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
      })
    }
    assert.equal(headers.get('x-goog-api-key'), 'mock')
    if (init.method === 'POST') return Response.json(packet(address, String(init.body), false))
    assert.equal(address, googleStudioUrl + '/models?pageSize=1000')
    return Response.json({
      models: [{ name: 'models/' + model, supportedGenerationMethods: ['generateContent'] }],
    })
  })
  t.mock.method(
    https,
    'request',
    (url: string, options: https.RequestOptions, reply: (r: Readable) => void) => {
      assert.equal(options.method, 'POST')
      return Object.assign(new EventEmitter(), {
        end(body: string) {
          const stream = Readable.from([Buffer.from(JSON.stringify(packet(url, body, true)))])
          reply(Object.assign(stream, { statusCode: 200, rawHeaders: ['Content-Type', 'application/json'] }))
        },
      })
    },
  )

  const refresh = async () => {
    const catalog = await api<{
      options: ModelOption[]
      partial: boolean
      reference: { features: FeatureCatalog }
    }>('models', { slot: 'chat', config: stored.chat, inspect: true })
    next.featureCatalog = catalog.reference.features
    assert.equal(catalog.partial, false)
    assert.equal(catalog.options[0]?.info?.flex?.supported, supported)
    return cacheModels(next, { [connectionId]: catalog })
  }
  const verified = await refresh()
  assert.deepEqual(verified[0].info.flex?.rates, rates)
  assert.deepEqual(verified[0].info.flex?.standard, standard)
  const saved = await save(verified)
  assert.deepEqual(saved.modelCatalog?.[0].info.flex, verified[0].info.flex)
  const forged = structuredClone(verified)
  forged[0].info.flex!.rates = { input: 0, output: 0, cacheRead: 0 }
  assert.deepEqual((await save(forged)).modelCatalog?.[0].info.flex?.rates, rates)
  await api(path + '/prefs', enabled)
  const preview = await api<Context>(path + '/context', { content: '계속' })
  assert.equal(preview.route?.requestedTier, 'flex')
  assert.equal(preview.estimatedInputCostUsd, (preview.estimatedTokens * rates.input) / 1e6)
  assert.ok((await send(initial.count, '계속')).at(-1)?.done)
  const [answer] = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(answer.serviceTier, 'flex')
  assert.deepEqual(answer.rates, rates)
  assert.deepEqual(answer.standardRates, standard)

  supported = false
  await save(await refresh())
  assert.equal((await save(verified)).modelCatalog?.[0].info.flex?.supported, false)
  // An older editor may omit model metadata entirely. Losing the explicit
  // denial must not silently re-enable a previously selected tier.
  await save([])
  assert.equal((await request(path + '/context', { content: '확인' })).status, 400)
  const blocked = await request(path + '/send', { count: initial.count + 2, content: '다음', retry: false })
  assert.equal(blocked.status, 400)
  assert.match((await blocked.json()).error, /Flex.*일반/)
  assert.deepEqual(calls, ['flex'])
  await api(path + '/prefs', prefs({}))
  assert.equal((await request(path + '/prefs', enabled)).status, 400)
  assert.ok((await send(initial.count + 2, '다음')).at(-1)?.done)
  assert.deepEqual(calls, ['flex', 'standard'])
  assert.deepEqual(
    markdown.sort(),
    ['flex-inference', 'flex-inference', 'pricing', 'pricing'].map(
      (id) => 'https://aistudio.google.com/docs/' + id + '.md',
    ),
  )
})

test('a room overrides reasoning for answers and retries without changing shared memory or other rooms', async (t) => {
  const { api, selectDefaults, path, initial, request, send, replies, calls } = await setup(t)
  const settings = connectedSettings((await api<Library>('library')).settings)
  const provider = 'openai' as const
  const route = { connectionId: settings.chat.connectionId!, model: 'gpt-5', provider }
  const connections = settings.connections.map((c) =>
    c.id === route.connectionId ? { ...c, provider, apiKey: 'mock' } : c,
  )
  await selectDefaults({
    ...settings,
    chat: { ...settings.chat, ...route, reasoningEffort: 'high' },
    memory: { ...settings.memory, ...route },
    connections,
    separate: false,
  })
  const reasoning = { ...route, level: 'low' }
  const prefs = (choice?: object) => ({
    title: initial.title,
    prefs: { ...initial.prefs, reasoning: choice },
  })
  for (const change of [
    { level: 'max' },
    { provider: 'google' },
    { model: 'gpt-5-mini' },
    { connectionId: 'other' },
  ]) {
    assert.equal((await request(path + '/prefs', prefs({ ...reasoning, ...change }))).status, 400)
  }
  await api(path + '/prefs', prefs(reasoning))
  assert.deepEqual((await api(path)).prefs.reasoning, reasoning)
  const memory = '{"summary":"다음 장면","facts":[],"relations":[]}'
  replies.push('첫 응답', memory, '새 응답', memory)
  assert.ok((await send(initial.count, '계속')).at(-1)?.done)
  assert.ok((await send(initial.count + 2, '', true)).at(-1)?.done)
  assert.deepEqual(
    calls.map((c) => c.reasoning_effort),
    ['low', 'high', 'low', 'high'],
  )
  const second = await api('bots/' + initial.botId + '/rooms', {})
  replies.push('두 번째 방', memory, '다시 기본값', memory)
  assert.ok((await send(second.count, '계속', false, 'rooms/' + second.id)).at(-1)?.done)
  await api(path + '/prefs', prefs())
  assert.ok((await send(initial.count + 2, '다음')).at(-1)?.done)
  assert.deepEqual(
    calls.slice(4).map((c) => c.reasoning_effort),
    ['high', 'high', 'high', 'high'],
  )
  assert.equal((await api<Library>('library')).settings.chat.reasoningEffort, 'high')
})

test('room receipts keep the sent input breakdown, provider counts and the separate memory call', async (t) => {
  const { api, path, initial, send, replies, reports } = await setup(t)
  const content = '주파수 테스트 123'
  const before = await api<Context>(path + '/context', { content })
  assert.ok(before.inputParts.lore > 0 && before.inputParts.room > 0)
  replies.push('라디오를 켜 봐.', '{"summary":"신호","facts":[],"relations":[]}')
  reports.push(
    { prompt_tokens: 834, completion_tokens: 71, completion_tokens_details: { reasoning_tokens: 32 } },
    { prompt_tokens: 511, completion_tokens: 55 },
  )
  assert.ok((await send(initial.count, content)).at(-1)?.done)
  const receipts = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(receipts.length, 2)
  const [summary, answer] = receipts
  assert.equal(answer.kind, 'chat')
  assert.equal(answer.position, initial.count + 1)
  assert.equal(answer.model, 'writer')
  assert.deepEqual(answer.usage, { input: 834, output: 71, reasoning: 32, visible: 39 })
  assert.deepEqual(answer.inputParts, before.inputParts)
  assert.equal(answer.estimatedInput, before.estimatedTokens)
  assert.deepEqual((await api(path)).lastAnswerTokens, { count: 39, estimated: false })
  assert.equal(summary.kind, 'memory')
  assert.equal(summary.model, 'small')
  assert.deepEqual(summary.usage, { input: 511, output: 55 })
  assert.doesNotMatch(JSON.stringify(receipts), /주파수|라디오|신호|127\.0\.0\.1/)
})

test('separate chat and recording routes preserve prices, limits and per-answer lore across a guided retry', async (t) => {
  const rule = {
    id: 'station',
    title: '대합실',
    enabled: true,
    always: false,
    keywords: ['비공개검색어'],
    content: '비공개로어본문',
  }
  const tooLong = { ...rule, id: 'long', title: '운행표', content: '비공개제외본문'.repeat(20) }
  const story = { ...seeds[0], greeting: '', lore: [rule, tooLong] }
  const { api, selectDefaults, path, initial, request, send, calls, routes, replies, reports } = await setup(
    t,
    [story],
  )
  const settings = connectedSettings((await api<Library>('library')).settings)
  const writer = { connectionId: settings.chat.connectionId!, model: 'writer' }
  const recorder = { connectionId: 'recording', model: 'small' }
  const endpoint = {
    id: recorder.connectionId,
    name: '기억용 서버',
    provider: 'strata' as const,
    apiKey: '',
    baseUrl: settings.chat.baseUrl.replace(/\/v1$/, '/memory/v1'),
  }
  const chatRates = { input: 2, output: 6, request: 0.002 }
  const memoryRates = { input: 0.25, output: 1 }
  const config = {
    ...settings,
    separate: true,
    interval: 1,
    contextSize: 6000,
    memorySize: 4096,
    chat: { ...settings.chat, maxTokens: 3072 },
    connections: [...settings.connections, endpoint],
    memory: {
      ...settings.memory,
      ...recorder,
      provider: endpoint.provider,
      baseUrl: endpoint.baseUrl,
      maxTokens: 768,
    },
    modelCatalog: [
      { ...writer, info: { contextWindow: 12000, rates: chatRates, checkedAt: '2026-11-02' } },
      { ...recorder, info: { maxInput: 4096, maxOutput: 768, rates: memoryRates, checkedAt: '2026-12-01' } },
    ],
  }
  await selectDefaults(config)
  await api(path + '/prefs', {
    title: initial.title,
    prefs: { ...initial.prefs, inputLimit: { ...writer, tokens: 7168 }, maxTokens: 1536, loreBudget: 30 },
  })
  const chatRoute = { ...writer, role: 'chat', provider: 'lmstudio', maxTokens: 1536, local: true }
  const memoryRoute = { ...recorder, role: 'memory', provider: 'strata', maxTokens: 768, local: true }
  const content = '비공개검색어 비공개대사'
  const before = await api<Context>(path + '/context', { content })
  assert.deepEqual(before.route, chatRoute)
  assert.equal(before.inputLimit, 7168)
  assert.equal(before.estimatedInputCostUsd, (before.estimatedTokens * 2) / 1e6)
  assert.equal(before.estimatedCostUsd, (before.estimatedTokens * 2 + 1536 * 6) / 1e6 + 0.002)
  assert.deepEqual(before.activatedLore, ['station'])
  assert.match(before.system, /비공개로어본문/)
  assert.doesNotMatch(before.system, /비공개제외본문/)
  replies.push('비공개첫응답', '{"summary":"비공개자동요약"}', '비공개새응답', '{"summary":"비공개수동요약"}')
  reports.push(
    { prompt_tokens: 1000, completion_tokens: 100, completion_tokens_details: { reasoning_tokens: 10 } },
    { prompt_tokens: 400, completion_tokens: 30 },
    { prompt_tokens: 1100, completion_tokens: 200, completion_tokens_details: { reasoning_tokens: 15 } },
    { prompt_tokens: 480, completion_tokens: 40 },
  )
  assert.ok((await send(initial.count, content)).at(-1)?.done)
  const room = await api(path)
  assert.equal(room.memory.summary, '비공개자동요약')
  const first = await api<TokenReceipt[]>(path + '/receipts')
  const [automatic, answer] = first
  assert.deepEqual(calls[0].messages, [{ role: 'system', content: before.system }, ...before.messages])
  assert.equal(answer.messageId, room.messageIds!.at(-1))
  assert.equal(answer.estimatedInput, before.estimatedTokens)
  assert.deepEqual(answer.loreReport, before.loreReport)
  assert.deepEqual(
    answer.loreReport!.included.map((i) => [i.title, i.trigger]),
    [['대합실', 'input']],
  )
  assert.deepEqual(
    answer.loreReport!.excluded.map((i) => [i.title, i.reason]),
    [['운행표', 'loreBudget']],
  )
  assert.deepEqual(room.lastAnswerLore, { count: 1, linked: 0, excluded: 1 })
  assert.deepEqual(room.lastAnswerTokens, { count: 90, estimated: false })

  // The retry sees today's settings and lore, while the old answer's receipt stays frozen.
  const revisedRates = { input: 3, output: 8 }
  await api('settings', {
    ...config,
    interval: 0,
    modelCatalog: [
      { ...writer, info: { rates: revisedRates, checkedAt: '2026-12-09' } },
      config.modelCatalog[1],
    ],
  })
  await api('bots', { ...story, lore: [{ ...rule, title: '승강장', content: '비공개수정본문' }] })
  const retry = {
    retry: true,
    content: '',
    retryGuidance: '비공개지침',
    retryMessageId: answer.messageId,
    count: room.count,
    baseUpdated: room.updated,
  }
  const again = await api<Context>(path + '/context', retry)
  assert.deepEqual(again.route, chatRoute)
  assert.equal(again.estimatedCostUsd, (again.estimatedTokens * 3 + 1536 * 8) / 1e6)
  const response = await request(path + '/send', retry)
  assert.match(await response.text(), /"done":true/)
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[2].messages, [{ role: 'system', content: again.system }, ...again.messages])

  const recording = await api<MemoryContext>(path + '/memory-context')
  assert.deepEqual(recording.route, memoryRoute)
  assert.equal(recording.inputLimit, 4096)
  assert.equal(recording.consumed, 2)
  assert.ok(!('loreReport' in recording))
  const saved = await api(path + '/summarize', {})
  assert.equal(saved.memory.summary, '비공개수동요약')
  assert.deepEqual(saved.lastAnswerLore, { count: 1, linked: 0, excluded: 0 })
  assert.deepEqual(saved.lastAnswerTokens, { count: 185, estimated: false })
  assert.deepEqual(calls[3].messages, [{ role: 'system', content: recording.system }, ...recording.messages])
  const entries = await api<TokenReceipt[]>(path + '/receipts')
  const [manual, replacement] = entries
  assert.deepEqual(entries.slice(2), first)
  const labeled = await api<RoomReceipt[]>(path + '/receipts?view=versions')
  assert.deepEqual(
    labeled.map((entry) => entry.replyVersion),
    [undefined, { ordinal: 2, total: 2, status: 'saved' }, undefined, { ordinal: 1, total: 2 }],
  )
  assert.deepEqual(
    labeled.map(({ replyVersion, ...usage }) => usage),
    entries,
  )
  assert.deepEqual(
    entries.map((e) => e.kind),
    ['memory', 'retry', 'memory', 'chat'],
  )
  assert.equal(replacement.messageId, answer.messageId)
  assert.deepEqual(replacement.loreReport, again.loreReport)
  assert.equal(replacement.loreReport!.included[0].title, '승강장')
  assert.equal(recording.estimatedTokens, manual.estimatedInput)
  assert.equal(recording.estimatedInputCostUsd, (manual.estimatedInput * 0.25) / 1e6)
  assert.equal(recording.estimatedCostUsd, (manual.estimatedInput * 0.25 + 768) / 1e6)
  assert.deepEqual(answer.rates, chatRates)
  assert.deepEqual(replacement.rates, revisedRates)
  assert.equal(answer.pricedAt, '2026-11-02')
  assert.equal(replacement.pricedAt, '2026-12-09')
  for (const [i, e] of [answer, automatic, replacement, manual].entries()) {
    const memory = i % 2 === 1
    const route = memory ? memoryRoute : chatRoute
    assert.equal(routes[i], memory ? '/memory/v1/chat/completions' : '/v1/chat/completions')
    assert.equal(calls[i].model, route.model)
    assert.equal(calls[i].max_tokens, route.maxTokens)
    assert.equal(e.model, route.model)
    assert.equal(e.provider, route.provider)
    assert.equal(e.connectionId, route.connectionId)
    assert.equal(e.maxTokens, route.maxTokens)
    assert.equal(e.inputLimit, memory ? 4096 : 7168)
    if (memory) {
      assert.deepEqual(e.rates, memoryRates)
      assert.equal(e.pricedAt, '2026-12-01')
      assert.equal(e.messageId, undefined)
      assert.equal(e.inputParts, undefined)
      assert.equal(e.loreReport, undefined)
      assert.equal(e.turnNumber, undefined)
      assert.doesNotMatch(JSON.stringify(calls[i]), /비공개(지침|로어본문|제외본문|수정본문)/)
    }
  }
  assert.doesNotMatch(JSON.stringify(calls[3]), /비공개(첫응답|자동요약)/)
  assert.doesNotMatch(JSON.stringify(entries), /비공개|127\.0\.0\.1|baseUrl|apiKey/)
  const totals = summarizeReceipts(entries)
  assert.equal(totals.input.value, 2980)
  assert.equal(totals.output.value, 370)
  assert.equal(totals.parts.lore, before.inputParts.lore + again.inputParts.lore)
  assert.deepEqual(
    entries.map((e) => costUsd(e.rates, e.usage)),
    [160 / 1e6, 4900 / 1e6, 130 / 1e6, 2600 / 1e6 + 0.002],
  )

  // Edit the older version so selecting the newest receipt by message ID alone would be wrong.
  replies.push('unexpected model call')
  const select = (current: Room, target: TokenReceipt) =>
    api(path + '/answers/' + answer.messageId + '/select', {
      baseUpdated: current.updated,
      inputId: current.messageIds!.at(-2),
      expectedVersionId: current.answerVersions![answer.messageId!].id,
      versionId: target.answerVersionId,
    })
  const original = await select(saved, answer)
  assert.deepEqual(original.lastAnswerLore, room.lastAnswerLore)
  const edited = await api(path + '/edit', { pos: original.count - 1, content: '직접 편집한 답변' })
  assert.deepEqual(edited.lastAnswerLore, room.lastAnswerLore)
  assert.equal(edited.lastAnswerTokens, undefined)
  const rerolled = await select(edited, replacement)
  assert.deepEqual(rerolled.lastAnswerLore, saved.lastAnswerLore)
  assert.deepEqual(rerolled.lastAnswerTokens, saved.lastAnswerTokens)
  const preview = (n: number) =>
    api<AnswerPreview>(path + '/answers/' + answer.messageId + '/versions?ordinal=' + n)
  assert.deepEqual((await preview(1)).version.lore, room.lastAnswerLore)
  assert.deepEqual((await preview(2)).version.lore, saved.lastAnswerLore)
  const restored = await select(rerolled, answer)
  assert.equal(restored.last, '직접 편집한 답변')
  assert.deepEqual(restored.lastAnswerLore, room.lastAnswerLore)
  assert.equal(restored.lastAnswerTokens, undefined)
  assert.deepEqual(await api(path + '/receipts'), entries)
  assert.equal(calls.length, 4)
})

test('same-name models use their own connection and role budgets, including a switch to shared recording', async (t) => {
  const { api, selectDefaults, path, initial, calls } = await setup(t)
  const settings = connectedSettings((await api<Library>('library')).settings)
  const { chat } = settings
  const second = { ...settings.connections[0], id: 'second-local', name: '다른 연결' }
  const common = {
    ...settings,
    connections: [...settings.connections, second],
    memory: { ...chat, connectionId: second.id, maxTokens: 512 },
    modelCatalog: [
      { connectionId: chat.connectionId, model: chat.model, info: { rates: { input: 3, output: 4 } } },
      { connectionId: second.id, model: chat.model, info: { rates: { input: 1, output: 2 } } },
    ],
  }
  await selectDefaults(common)
  await api(path + '/prefs', { title: initial.title, prefs: { ...initial.prefs, maxTokens: 2048 } })
  const preview = await api<Context>(path + '/context', { content: '계속' })
  const separate = await api<MemoryContext>(path + '/memory-context')
  assert.equal(preview.route?.connectionId, chat.connectionId)
  assert.equal(preview.route?.maxTokens, 2048)
  assert.equal(separate.route?.model, chat.model)
  assert.equal(separate.route?.connectionId, second.id)
  assert.equal(separate.route?.maxTokens, 512)
  await selectDefaults({ ...common, separate: false })
  const shared = await api<MemoryContext>(path + '/memory-context')
  assert.deepEqual(shared.route, { ...preview.route, role: 'memory', maxTokens: chat.maxTokens })
  assert.equal(shared.inputLimit, settings.memorySize)
  assert.ok(Math.abs(shared.estimatedInputCostUsd! - separate.estimatedInputCostUsd! * 3) < 1e-12)
  assert.equal(calls.length, 0)
})

test('empty replies with charged reasoning are recorded without adding a turn', async (t) => {
  const { api, path, initial, send, replies, reports } = await setup(t)
  replies.push('')
  reports.push({
    prompt_tokens: 237,
    completion_tokens: 99,
    completion_tokens_details: { reasoning_tokens: 99 },
  })
  assert.ok((await send(initial.count, '안녕')).at(-1)?.error)
  assert.equal((await api(path)).count, initial.count)
  const entries = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(entries.length, 1)
  assert.equal(entries[0].failed, true)
  assert.deepEqual(entries[0].usage, { input: 237, output: 99, reasoning: 99, visible: 0 })
})

test('a retry keeps the original cost, marks estimates, and does not charge a new branch', async (t) => {
  const { api, path, initial, send, replies, reports } = await setup(t, [{ ...seeds[0], lore: [] }])
  const { settings } = await api<Library>('library')
  await api('settings', { ...settings, interval: 0 })
  replies.push('abc', '가나다')
  reports.push({
    prompt_tokens: 300,
    completion_tokens: 2,
    completion_tokens_details: { reasoning_tokens: 0 },
  })
  await send(initial.count, '처음')
  await send(initial.count + 2, '', true)
  const entries = await api<TokenReceipt[]>(path + '/receipts')
  assert.deepEqual(
    entries.map((e) => e.kind),
    ['retry', 'chat'],
  )
  assert.deepEqual(entries[0].usage, {})
  assert.equal(entries[0].estimatedVisible, 3)
  assert.deepEqual((await api(path)).lastAnswerTokens, { count: 3, estimated: true })
  const total = summarizeReceipts(entries)
  assert.deepEqual(total.visible, { value: 5, estimated: 1, missing: 0 })
  assert.deepEqual(total.reasoning, { value: 0, estimated: 0, missing: 1 })
  assert.deepEqual(total.output, { value: 2, estimated: 0, missing: 1 })
  assert.equal(total.input.value, 300 + entries[0].estimatedInput)
  assert.equal(total.parts.lore, entries[0].inputParts!.lore + entries[1].inputParts!.lore)
  const branch = await api(path + '/branch', { count: initial.count + 2 })
  assert.deepEqual(await api('rooms/' + branch.id + '/receipts'), [])
  assert.equal(branch.lastAnswerLore, undefined)
  const edited = await api(path + '/edit', { pos: initial.count + 1, content: '수정한 본문' })
  assert.equal(edited.lastAnswerTokens, undefined)
  assert.deepEqual(edited.lastAnswerLore, { count: 0, linked: 0, excluded: 0 })
  assert.deepEqual(await api(path + '/receipts'), entries)
  await api(path + '/delete', { baseUpdated: (await api(path)).updated })
  assert.deepEqual(await api(path + '/receipts'), [])
})

test('context, send, recording and retry use this persona and work, while pins and storage keep source', async (t) => {
  const { api, initial, path, request, send, replies, calls } = await setup(t)
  const { settings } = await api<Library>('library')
  await api('settings', { ...settings, interval: 0 })
  await api(path + '/prefs', {
    title: '방 제목',
    prefs: { ...initial.prefs, userName: '아침', note: '방 노트 {{user}} · {{char}}' },
  })
  const input = '안녕, {{User}}. {{CHAR}}'
  const answer = '{{char}}의 {{user}}'
  const preview = await api<Context>(path + '/context', { content: input })
  assert.deepEqual(preview.messages, [{ role: 'user', content: '안녕, 아침. 자정의 주파수' }])
  assert.match(preview.system, /방 노트 아침 · 자정의 주파수/)
  replies.push(answer, '다시 쓴 답변')
  await send(initial.count, input)
  assert.deepEqual(calls[0].messages, [{ role: 'system', content: preview.system }, ...preview.messages])
  const saved = await api(path)
  assert.deepEqual(
    saved.messages.slice(-2).map((m) => m.content),
    [input, answer],
  )
  const memory = await api<MemoryContext>(path + '/memory-context')
  assert.deepEqual(JSON.parse(memory.messages[0].content).turns.slice(-2), [
    ...preview.messages,
    { role: 'assistant', content: '자정의 주파수의 아침' },
  ])
  const history = await api<Context>(path + '/context', { content: '계속' })
  assert.deepEqual(history.messages.slice(0, 2), JSON.parse(memory.messages[0].content).turns.slice(-2))
  const pinned = await api(path + '/turn-recall', {
    mode: 'pin',
    answerId: saved.messageIds!.at(-1),
    baseUpdated: saved.updated,
  })
  const next = await api<Context>(path + '/context', { content: '계속 {{user}}' })
  assert.deepEqual(next.messages, [...saved.messages.slice(-2), { role: 'user', content: '계속 아침' }])
  const retry = { retry: true, count: pinned.count, content: '', retryGuidance: '{{USER}} · {{char}}' }
  const spec = await api<Context>(path + '/context', retry)
  assert.match(spec.system, /"아침 · 자정의 주파수"/)
  assert.deepEqual(spec.messages, preview.messages)
  assert.match(await (await request(path + '/send', retry)).text(), /"done":true/)
  assert.deepEqual(calls[1].messages, [{ role: 'system', content: spec.system }, ...spec.messages])
  assert.equal((await api(path)).messages.at(-2)?.content, input)
})

test('editing a displayed alternative changes only that version and rejects stale edits', async (t) => {
  const { api, path, initial, send, replies, request, calls } = await setup(t)
  await api(path + '/prefs', { title: initial.title, prefs: { ...initial.prefs, memoryInterval: 0 } })
  replies.push('first candidate', 'selected candidate')
  await send(initial.count, 'question')
  await send(initial.count + 2, '', true)
  const before = await api(path)
  const answerId = before.messageIds!.at(-1)!
  const preview = () => api<AnswerPreview>(path + '/answers/' + answerId + '/versions?ordinal=1')
  const first = await preview()
  const edit = {
    baseUpdated: before.updated,
    pos: first.position,
    content: 'edited first',
    answerSelection: {
      answerId,
      inputId: first.inputId,
      expectedVersionId: first.current.id,
      versionId: first.version.id,
    },
  }
  const after = await api(path + '/edit', edit)
  assert.deepEqual(after.messages, before.messages)
  assert.deepEqual(after.memory, before.memory)
  assert.deepEqual(after.answerVersions, before.answerVersions)
  assert.equal((await preview()).version.content, edit.content)
  assert.equal((await preview()).version.edited, true)
  assert.equal((await request(path + '/edit', edit)).status, 409)
  assert.equal(
    (await request(path + '/edit', { ...edit, pos: edit.pos - 1, baseUpdated: after.updated })).status,
    409,
  )
  assert.equal(calls.length, 2)
})

test('answer versions survive rerolls, manual edits, switching and branching without extra calls', async (t) => {
  const { api, path, initial, send, request, replies, calls, reports, temp } = await setup(t)
  await api(path + '/prefs', { title: initial.title, prefs: { ...initial.prefs, memoryInterval: 0 } })
  const count = initial.count + 2
  replies.push('answer-A', 'answer-B', 'answer-C', 'answer-D', 'next reply')
  reports.push(
    ...[10, 20, 30, 40, 50].map((n) => ({
      prompt_tokens: 200,
      completion_tokens: n,
      completion_tokens_details: { reasoning_tokens: 0 },
    })),
  )
  await send(initial.count, 'first')
  const room = await api(path)
  const answerId = room.messageIds!.at(-1)!
  const inputId = room.messageIds!.at(-2)!
  const answers = path + '/answers/' + answerId
  const preview = (ordinal: number) => api<AnswerPreview>(answers + '/versions?ordinal=' + ordinal)
  const change = (p: AnswerPreview) => ({
    baseUpdated: p.updated,
    inputId,
    expectedVersionId: p.current.id,
    versionId: p.version.id,
  })
  assert.equal((await preview(1)).version.id, answerId)
  for (let i = 0; i < 2; i++) assert.ok((await send(count, '', true)).at(-1)?.done)
  const current = await api(path)
  assert.equal(current.last, 'answer-C')
  assert.equal(current.answerVersions?.[answerId].total, 3)
  assert.equal(current.answerVersions?.[answerId].ordinal, 3)
  const b = await preview(2)
  assert.equal(b.version.content, 'answer-B')
  assert.equal(b.version.model, 'writer')
  assert.deepEqual(await api(path), current)
  assert.equal(calls.length, 3)
  const a = await preview(1)
  const active = await api(answers + '/select', change(a))
  assert.equal(active.last, 'answer-A')
  assert.equal(active.lastAnswerTokens?.count, 10)
  assert.equal(active.answerVersions?.[answerId].ordinal, 1)
  assert.equal((await request(answers + '/select', change(b))).status, 409)
  assert.equal(
    (await request(answers + '/select', { ...change(await preview(2)), expectedVersionId: randomUUID() }))
      .status,
    409,
  )
  assert.equal(
    (await request(answers + '/select', { ...change(await preview(2)), versionId: randomUUID() })).status,
    400,
  )
  const other = await api('bots/' + initial.botId + '/rooms', {})
  assert.equal((await request('rooms/' + other.id + '/answers/' + answerId + '/versions')).status, 400)
  assert.ok((await send(count, '', true)).at(-1)?.done)
  assert.deepEqual(await Promise.all([1, 2, 3, 4].map(async (n) => (await preview(n)).version.content)), [
    'answer-A',
    'answer-B',
    'answer-C',
    'answer-D',
  ])
  const { db } = createApp(temp)
  try {
    assert.equal(db.room(room.id).answerVersions?.[answerId].ordinal, 4)
    assert.equal(db.room(room.id).last, 'answer-D')
    assert.equal(db.receipts(room.id).length, 4)
    assert.equal(new Set(db.receipts(room.id).map((r) => r.answerVersionId)).size, 4)
  } finally {
    db.db.close()
  }
  await api(path + '/edit', { pos: count - 1, content: 'edited D' })
  assert.equal((await preview(4)).version.edited, true)
  assert.equal((await api(path)).lastAnswerTokens, undefined)
  await api(path + '/edit', { pos: count - 2, content: 'edited input' })
  assert.equal((await preview(2)).version.priorInput, true)
  await api(path + '/turn-recall', { answerId, mode: 'pin', baseUpdated: (await api(path)).updated })
  assert.ok((await send(count, 'next')).at(-1)?.done)
  const old = await preview(2)
  assert.equal((await request(answers + '/select', change(old))).status, 409)
  const parent = await api(path)
  const { baseUpdated, ...target } = change(old)
  const stale = {
    baseUpdated,
    content: '다음',
    count: parent.count,
    retry: false,
    answerSelection: { answerId, ...target },
  }
  for (const route of ['/context', '/send']) assert.equal((await request(path + route, stale)).status, 409)
  const overwrite = {
    baseUpdated,
    pos: old.position,
    answerSelection: { answerId, ...target },
    content: 'changed historical candidate',
  }
  assert.equal((await request(path + '/edit', overwrite)).status, 409)
  assert.deepEqual(await preview(2), old)
  const confirmed = await api(path + '/branch', { count, answerId, baseUpdated })
  const branch = await api(path + '/branch', { count, answerId, ...change(old) })
  assert.equal(confirmed.parentPosition, count)
  assert.equal(branch.parentPosition, count)
  assert.deepEqual(confirmed.branchPoint, { turn: 1, ordinal: 4, total: 4 })
  assert.deepEqual(branch.branchPoint, { turn: 1, ordinal: 2, total: 4 })
  assert.equal(confirmed.last, 'edited D')
  assert.equal(branch.last, 'answer-B')
  assert.equal(branch.messages.at(-2)?.content, 'edited input')
  assert.equal(branch.count, count)
  assert.equal(branch.answerVersions, undefined)
  assert.equal(branch.turnRecall?.[branch.messageIds!.at(-1)!], 'pin')
  assert.deepEqual(await api('rooms/' + branch.id + '/receipts'), [])
  assert.deepEqual(await api(path), parent)
  assert.equal(calls.length, 5)
  assert.equal((await api<TokenReceipt[]>(path + '/receipts')).length, 5)
})

test('branch labels freeze the source turn and chosen version even without an opening', async (t) => {
  const { api, path, initial, send, replies } = await setup(t, [{ ...seeds[0], greeting: '' }])
  await api(path + '/prefs', { title: initial.title, prefs: { ...initial.prefs, memoryInterval: 0 } })
  assert.equal(initial.count, 0)
  replies.push('first', 'second A', 'second B', 'second C', 'second D', 'child reply')
  await send(0, 'one')
  await send(2, 'two')
  await send(4, '', true)
  await send(4, '', true)
  const parent = await api(path)
  const answerId = parent.messageIds![3]
  const a = await api<AnswerPreview>(path + '/answers/' + answerId + '/versions?ordinal=1')
  const selected = await api(path + '/branch', { count: 4, answerId })
  const other = await api(path + '/branch', {
    count: 4,
    answerId,
    baseUpdated: a.updated,
    inputId: a.inputId,
    expectedVersionId: a.current.id,
    versionId: a.version.id,
  })
  assert.deepEqual(await api(path), parent)
  assert.deepEqual([selected.last, other.last], ['second C', 'second A'])
  assert.deepEqual([selected.parentPosition, other.parentPosition], [4, 4])
  await send(4, '', true)
  await send(4, '', true, 'rooms/' + other.id)
  assert.equal((await api(path)).last, 'second D')
  assert.equal((await api('rooms/' + other.id)).last, 'child reply')
  const { rooms } = await api<Library>('library?view=cards')
  assert.deepEqual(rooms.find((r) => r.id === selected.id)?.branchPoint, { turn: 2, ordinal: 3, total: 3 })
  assert.deepEqual(rooms.find((r) => r.id === other.id)?.branchPoint, { turn: 2, ordinal: 1, total: 3 })
})

test('sending from another version commits it with the next reply, never on failure or stop', async (t) => {
  const { api, path, initial, send, request, replies, calls } = await setup(t)
  await api(path + '/prefs', { title: initial.title, prefs: { ...initial.prefs, memoryInterval: 0 } })
  replies.push('answer A', 'answer B', null)
  await send(initial.count, 'first')
  await send(initial.count + 2, '', true)
  const room = await api(path)
  const answerId = room.messageIds!.at(-1)!
  const answerSelection = {
    answerId,
    inputId: room.messageIds!.at(-2)!,
    expectedVersionId: room.answerVersions![answerId].id,
    versionId: answerId,
  }
  const next = {
    content: 'continue',
    continuation: true,
    retry: false,
    count: room.count,
    baseUpdated: room.updated,
    answerSelection,
  }
  for (const route of ['/context', '/send']) {
    for (const invalid of [
      { baseUpdated: undefined },
      { baseUpdated: room.updated - 1 },
      { retry: true, continuation: undefined },
      { answerSelection: { ...answerSelection, inputId: randomUUID() } },
      { answerSelection: { ...answerSelection, expectedVersionId: randomUUID() } },
      { answerSelection: { ...answerSelection, versionId: randomUUID() } },
    ]) {
      assert.ok([400, 409].includes((await request(path + route, { ...next, ...invalid })).status))
    }
  }
  const preview = await api<Context>(path + '/context', next)
  assert.match(JSON.stringify(preview.messages), /answer A/)
  assert.doesNotMatch(JSON.stringify(preview.messages), /answer B/)
  assert.deepEqual(await api(path), room)
  assert.equal(calls.length, 2)
  const failed = await request(path + '/send', next)
  assert.match(await failed.text(), /"error":/)
  assert.deepEqual(await api(path), room)
  const model = new EventEmitter()
  const started = once(model, 'started')
  replies.push(async () => {
    model.emit('started')
    await once(model, 'finish')
    return 'stopped'
  })
  const jobId = randomUUID()
  const stopping = request(path + '/send', { ...next, jobId })
  await started
  try {
    assert.deepEqual(await api(path), room)
    await api(path + '/stop', { jobId })
  } finally {
    model.emit('finish')
  }
  assert.match(await (await stopping).text(), /"error":/)
  assert.deepEqual(await api(path), room)
  replies.push(async () => {
    await api(path + '/memory', {
      baseUpdated: room.updated,
      memory: { ...room.memory, summary: '전송 중 메모' },
      processed: room.processed,
    })
    return 'next answer'
  })
  const sent = await request(path + '/send', next)
  assert.match(await sent.text(), /"done":true/)
  const saved = await api(path)
  assert.equal(saved.answerVersions![answerId].ordinal, 1)
  assert.equal(saved.answerVersions![answerId].total, 2)
  assert.deepEqual(
    saved.messages.slice(-3).map((m) => m.content),
    ['answer A', 'continue', 'next answer'],
  )
  assert.ok(saved.continuations?.[room.count])
  assert.equal(saved.memory.summary, '전송 중 메모')
  assert.equal(calls.length, 5)
  for (const call of calls.slice(2)) {
    assert.deepEqual(call.messages, [{ role: 'system', content: preview.system }, ...preview.messages])
  }
})

test('a preview during a retry is read-only, failed retries and deleted turns leave no phantom versions', async (t) => {
  const { api, path, initial, replies, send, request, calls } = await setup(t)
  await api(path + '/prefs', { title: initial.title, prefs: { ...initial.prefs, memoryInterval: 0 } })
  let finish!: (reply: string) => void
  let start!: () => void
  const waiting = new Promise<string>((resolve) => {
    finish = resolve
  })
  const started = new Promise<void>((resolve) => {
    start = resolve
  })
  replies.push(
    'A',
    'B',
    async () => {
      start()
      return waiting
    },
    null,
    'next',
  )
  await send(initial.count, 'first')
  const count = initial.count + 2
  await send(count, '', true)
  const room = await api(path)
  const answerId = room.messageIds!.at(-1)!
  const inputId = room.messageIds!.at(-2)!
  const answers = path + '/answers/' + answerId
  const pending = send(count, '', true)
  await started
  try {
    const preview = await api<AnswerPreview>(answers + '/versions?ordinal=1')
    assert.equal(preview.version.content, 'A')
    const res = await request(answers + '/select', {
      inputId,
      versionId: preview.version.id,
      expectedVersionId: preview.current.id,
      baseUpdated: room.updated,
    })
    assert.equal(res.status, 400)
  } finally {
    finish('C')
  }
  await pending
  assert.ok((await send(count, '', true)).at(-1)?.error)
  const latest = await api(path)
  assert.equal(latest.answerVersions?.[answerId].total, 3)
  assert.equal(latest.last, 'C')
  await api(path + '/delete-pair', { inputId, answerId, baseUpdated: latest.updated })
  await send(initial.count, 'new')
  assert.equal((await request(answers + '/versions')).status, 400)
  assert.equal((await api(path)).answerVersions, undefined)
  assert.equal(calls.length, 5)
})

test('switching an answer rewinds its recording, preserves direct edits and excludes discarded guests', async (t) => {
  const { api, path, initial, send, request, replies, calls } = await setup(t)
  await api(path + '/prefs', {
    title: initial.title,
    prefs: { ...initial.prefs, autoRegisterCharacters: true, memoryInterval: 1 },
  })
  const record = (name: string) =>
    JSON.stringify({
      chunks: [
        {
          turn: 1,
          summary: name + '의 사건',
          keywords: [name],
          characters: [name],
          facts: [
            { subject: name, attribute: '위치', content: name + '의 항구', keywords: [name], previous: 0 },
          ],
          relations: [{ from: name, to: initial.prefs.userName, label: '신뢰', detail: name + '를 만났다' }],
        },
      ],
    })
  replies.push('등대지기 은솔이 인사했다.', record('은솔'), '등대지기 해람이 인사했다.', record('해람'))
  await send(initial.count, '문을 연다')
  const first = await api(path)
  const answerId = first.messageIds!.at(-1)!
  await send(first.count, '', true)
  const second = await api(path)
  assert.equal(second.chunks?.[0].summary, '해람의 사건')
  assert.ok(second.prefs.guestCharacters?.some((c) => c.name === '해람'))
  assert.ok(second.memory.facts.some((f) => f.content.includes('해람')))
  await api(path + '/memory', {
    memory: { ...second.memory, summary: '수동으로 적은 공통 메모' },
    processed: second.processed,
  })
  const answers = path + '/answers/' + answerId
  const view = await api<AnswerPreview>(answers + '/versions?ordinal=1')
  const before = await api(path)
  const history = await api(path + '/history')
  const target = { inputId: view.inputId, expectedVersionId: view.current.id, versionId: view.version.id }
  const preview = await api<Context>(path + '/context', {
    content: '다음',
    baseUpdated: view.updated,
    answerSelection: { answerId, ...target },
  })
  assert.deepEqual(await api(path), before)
  assert.deepEqual(await api(path + '/history'), history)
  const switched = await api(answers + '/select', { ...target, baseUpdated: view.updated })
  assert.equal(switched.memory.summary, '수동으로 적은 공통 메모')
  assert.doesNotMatch(
    JSON.stringify([switched.messages, switched.memory, switched.chunks, switched.prefs.guestCharacters]),
    /해람/,
  )
  assert.match(switched.last, /은솔/)
  assert.ok(switched.processed < switched.count)
  const next = await api<Context>(path + '/context', { content: '다음' })
  assert.doesNotMatch(JSON.stringify(next), /해람/)
  assert.deepEqual(preview, next)
  assert.equal(calls.length, 4)

  // Once the next answer is saved, a separate recording failure cannot undo the choice.
  const selection = {
    answerId,
    inputId: view.inputId,
    expectedVersionId: view.version.id,
    versionId: view.current.id,
  }
  const requestBody = {
    content: '항구를 본다',
    retry: false,
    count: switched.count,
    baseUpdated: switched.updated,
    answerSelection: selection,
  }
  const planned = await api<Context>(path + '/context', requestBody)
  replies.push('배가 다가온다.', null)
  const sent = await request(path + '/send', requestBody)
  const events = await sent.text()
  assert.match(events, /"done":true/)
  assert.match(events, /"warning":/)
  const saved = await api(path)
  assert.equal(saved.answerVersions![answerId].id, selection.versionId)
  assert.equal(saved.last, '배가 다가온다.')
  assert.equal(saved.memory.summary, '수동으로 적은 공통 메모')
  assert.deepEqual(calls[4].messages, [{ role: 'system', content: planned.system }, ...planned.messages])
  assert.match(JSON.stringify(calls[5].messages), /해람/)
  assert.doesNotMatch(JSON.stringify(calls[5].messages), /은솔/)
})

test('guided retry preview rewinds the answer and summary and the instruction is used only once', async (t) => {
  const { api, initial, path, request, send, replies, calls } = await setup(t)
  replies.push('교체될 답변', '{"summary":"교체될 요약"}', '새 답변', '{"summary":"새 요약"}')
  await send(initial.count, '원래 입력')
  const saved = await api(path)
  const retry = {
    retry: true,
    content: '보내지 않을 임시 글',
    retryGuidance: '비밀지침표식',
    retryMessageId: saved.messageIds?.at(-1),
    count: saved.count,
    baseUpdated: saved.updated,
  }
  for (const route of ['/context', '/send']) {
    for (const invalid of [
      { retry: false, retryMessageId: undefined },
      { retryGuidance: '가'.repeat(1001) },
      { retryMessageId: randomUUID() },
      { baseUpdated: saved.updated - 1 },
    ]) {
      assert.equal((await request(path + route, { ...retry, ...invalid })).status, 400)
    }
  }
  const preview = await api<Context>(path + '/context', retry)
  assert.equal(preview.turnNumber, 1)
  assert.equal(preview.historyAvailable, 0)
  assert.match(preview.system, /비밀지침표식/)
  assert.doesNotMatch(JSON.stringify(preview), /교체될|임시 글/)
  assert.deepEqual(preview.messages, [{ role: 'user', content: '원래 입력' }])
  assert.deepEqual(await api(path), saved)
  assert.equal(calls.length, 2)
  const response = await request(path + '/send', retry)
  assert.match(await response.text(), /"done":true/)
  assert.deepEqual(calls[2].messages, [{ role: 'system', content: preview.system }, ...preview.messages])
  const updated = await api(path)
  assert.equal(updated.count, saved.count)
  assert.equal(updated.last, '새 답변')
  assert.equal(updated.memory.summary, '새 요약')
  const receipts = await api<TokenReceipt[]>(path + '/receipts')
  const receipt = receipts.find((r) => r.kind === 'retry')
  assert.deepEqual(receipt?.inputParts, preview.inputParts)
  assert.equal(receipt?.turnNumber, preview.turnNumber)
  assert.equal(receipt?.historyAvailable, preview.historyAvailable)
  assert.equal(receipt?.historyIncluded, preview.historyIncluded)
  const again = await api<Context>(path + '/context', { retry: true, content: '' })
  const next = await api<Context>(path + '/context', { content: '계속' })
  assert.equal(again.turnNumber, 1)
  assert.equal(next.turnNumber, 2)
  assert.doesNotMatch(JSON.stringify([updated, receipts, calls[3], again, next]), /비밀지침표식/)
})

test('batched memory stores a chunk per pair, remaps fact links on branches and invalidates stale summaries', async (t) => {
  const { api, path, initial, send, replies } = await setup(t)
  assert.equal(initial.prefs.chunkTurns, 6)
  assert.equal(initial.prefs.sensitivity, 50)
  const prefs = { ...initial.prefs, historyTurns: 1, chunkTurns: 1, memoryInterval: 2 }
  await api(path + '/prefs', { title: initial.title, prefs })
  const first = {
    turn: 1,
    summary: '열쇠를 숨겼다',
    keywords: ['열쇠'],
    characters: [],
    facts: [{ subject: '열쇠', attribute: '위치', content: '금고', keywords: ['열쇠'], previous: 0 }],
    relations: [],
  }
  const second = { ...first, turn: 2, summary: '산책을 마쳤다', facts: [], keywords: ['산책'] }
  replies.push('비밀장소', '집에 돌아왔다', JSON.stringify({ chunks: [first, second] }))
  const count = initial.count
  await send(count, '열쇠 보관')
  const pending = await api(path)
  assert.equal(pending.chunks?.[0].source, 'local')
  assert.match(pending.chunks![0].summary, /비밀장소/)
  await send(count + 2, '산책')
  const room = await api(path)
  assert.deepEqual(
    room.chunks?.map((c) => [c.turn, c.source, c.summary]),
    [
      [1, 'model', first.summary],
      [2, 'model', second.summary],
    ],
  )
  assert.equal(room.memory.summary, '')
  assert.deepEqual(room.chunks![0].factIds, [room.memory.facts[0].id])
  const receipts = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(receipts[0].memoryUpdate?.chunkCount, 2)
  assert.doesNotMatch(JSON.stringify(receipts), /열쇠|산책|금고/)
  const next = await api<Context>(path + '/context', { content: '계속' })
  assert.deepEqual(
    next.recallReport?.included.map((m) => [m.turn, m.source]),
    [[1, 'chunk']],
  )
  assert.match(next.system, /열쇠를 숨겼다/)
  assert.doesNotMatch(next.system, /비밀장소|산책을 마쳤다/)
  const branch = await api(path + '/branch', { count: room.count })
  assert.notEqual(branch.memory.facts[0].id, room.memory.facts[0].id)
  assert.deepEqual(branch.chunks![0].factIds, [branch.memory.facts[0].id])
  replies.push(null)
  assert.ok((await send(room.count, '', true)).at(-1)?.error)
  assert.deepEqual((await api(path)).chunks, room.chunks)
  const replacement = { ...second, summary: '공원으로 갔다' }
  replies.push('공원 도착', JSON.stringify({ chunks: [first, replacement] }))
  await send(room.count, '', true)
  const retried = await api(path)
  assert.equal(retried.chunks![1].summary, replacement.summary)
  const deleted = await api(path + '/delete-pair', {
    inputId: retried.messageIds!.at(-2),
    answerId: retried.messageIds!.at(-1),
    baseUpdated: retried.updated,
  })
  assert.equal(deleted.chunks?.length, 1)
  const edited = await api(path + '/edit', { pos: count + 1, content: '다른장소' })
  assert.equal(edited.chunks?.[0].source, 'local')
  assert.match(edited.chunks![0].summary, /다른장소/)
  assert.deepEqual((await api('rooms/' + branch.id)).chunks, branch.chunks)
})

test('recall keeps six full pairs, searches older turns and only sends those chunks to the writer', async (t) => {
  const { api, path, initial, send, replies, calls } = await setup(t)
  assert.equal(initial.prefs.historyTurns, 6)
  assert.equal(initial.prefs.recall?.limit, 8)
  await api(path + '/prefs', {
    title: initial.title,
    prefs: { ...initial.prefs, chunkTurns: 0, sensitivity: 100, searchMode: 'keyword' },
  })
  const pairs = [
    ['기상관측소 도착', '칠보단추 발견'],
    ['회중시계 수리', '자개함에 보관'],
    ...Array.from({ length: 5 }, (_, i) => ['산책 ' + i, '바람이 잔잔하다 ' + i]),
    ['언덕에 올랐다', '멀리 기상관측소 건물이 보인다'],
  ]
  for (const [i, [input, answer]] of pairs.entries()) {
    replies.push(
      answer,
      JSON.stringify({
        chunks: [
          { turn: 1, summary: input + ' ' + answer, keywords: [], characters: [], facts: [], relations: [] },
        ],
      }),
    )
    assert.ok((await send(initial.count + 2 * i, input)).at(-1)?.done)
  }
  const room = await api(path)
  const content = '회중시계 어디 있어?'
  const preview = await api<Context>(path + '/context', { content })
  assert.equal(preview.turnNumber, 9)
  assert.equal(preview.historyAvailable, 8)
  assert.equal(preview.historyIncluded, 6)
  assert.deepEqual(preview.messages, [...room.messages.slice(-12), { role: 'user', content }])
  const report = preview.recallReport
  assert.ok(report?.enabled)
  assert.equal(report.matches, 2)
  assert.ok(preview.inputParts.recall > 0)
  assert.deepEqual(Object.fromEntries(report.included.map((m) => [m.turn, m.source])), {
    1: 'recent',
    2: 'input',
  })
  assert.deepEqual(preview.recallTerms?.flatMap((item) => item.keywords).sort(), ['기상관측소', '회중시계'])
  for (const text of pairs.slice(0, 2).flat()) assert.ok(preview.system.includes(text), text)

  replies.push('잘 찾아보자', '{"summary":"탐색 중"}')
  await send(room.count, content)
  assert.deepEqual(calls.at(-2)!.messages, [{ role: 'system', content: preview.system }, ...preview.messages])
  const memory = calls.at(-1)!
  assert.equal(memory.model, 'small')
  assert.doesNotMatch(JSON.stringify(memory), /칠보단추|자개함/)
  assert.deepEqual(JSON.parse(memory.messages[1].content).turns, [
    { role: 'user', content },
    { role: 'assistant', content: '잘 찾아보자' },
  ])
  const [update, answer] = await api<TokenReceipt[]>(path + '/receipts')
  assert.deepEqual(answer.recallReport, report)
  assert.equal(answer.inputParts?.recall, preview.inputParts.recall)
  assert.equal(update.recallReport, undefined)
  assert.doesNotMatch(JSON.stringify([update, answer]), /recallTerms|기상관측소|회중시계|칠보단추|자개함/)
  await api(path + '/prefs', {
    title: room.title,
    prefs: { ...room.prefs, recall: { enabled: false, limit: 5, budget: 4096 } },
  })
  const disabled = await api<Context>(path + '/context', { content })
  assert.equal(disabled.inputParts.recall, 0)
  assert.doesNotMatch(disabled.system, /칠보단추|자개함/)
})

test('manual recall validates scope, overrides exclusion once, and respects limits before calling a model', async (t) => {
  const { api, request, path, initial, send, replies, calls } = await setup(t)
  const count = initial.count
  const prefs = {
    ...initial.prefs,
    historyTurns: 1,
    chunkTurns: 0,
    memoryInterval: 0,
    recall: { enabled: true, limit: 1, budget: 512 },
  }
  await api(path + '/prefs', { title: initial.title, prefs })
  replies.push('첫번째보석', '두번째보석', '세번째보석')
  await send(count, '등대지기 방문')
  await send(count + 2, '해시계 기록')
  await send(count + 4, '바다 산책')
  const room = await api(path)
  const [input, first, , second, , last] = room.messageIds!.slice(count)
  const rule = path + '/turn-recall'
  const firstPair = room.messages.slice(count, count + 2)
  const originalTokens = firstPair.reduce((sum, message) => sum + tokens(message.content) + 6, 0)
  const both = { count: room.count, content: '계속', baseUpdated: room.updated, onceIds: [first, second] }
  const overLimit = await request(path + '/send', { ...both, retry: false, allowNoHistory: true })
  assert.equal(overLimit.status, 400)
  assert.match((await overLimit.json()).error, /이번 응답에 선택한 턴/)
  const pin = { answerId: first, mode: 'pin', baseUpdated: room.updated }
  const pinned = await api(rule, pin)
  assert.deepEqual(pinned.turnRecall, { [first]: 'pin' })
  assert.deepEqual(pinned.messages, room.messages)
  assert.deepEqual(pinned.memory, room.memory)
  assert.ok(!(await request(rule, pin)).ok)
  const excluded = await api(rule, { answerId: second, mode: 'exclude', baseUpdated: pinned.updated })
  const baseUpdated = excluded.updated
  const persistent = await api<Context>(path + '/context', { content: '해시계' })
  assert.deepEqual(persistent.messages.slice(0, 2), firstPair)
  assert.doesNotMatch(persistent.system, /첫번째보석|두번째보석/)
  assert.equal(persistent.recallReport?.excludedCount, 1)
  assert.deepEqual(persistent.recallReport?.selected, [
    { turn: 1, mode: 'pin', outcome: 'included', originalTokens },
  ])
  const branch = await api(path + '/branch', { count: count + 2 })
  const other = branch.messageIds!.at(-1)!
  assert.notEqual(first, other)
  assert.deepEqual(branch.turnRecall, { [other]: 'pin' })
  for (const answerId of [input, other, room.messageIds![0]]) {
    assert.ok(!(await request(rule, { ...pin, baseUpdated, answerId })).ok)
  }
  const body = { count: excluded.count, content: '계속', retry: false, baseUpdated, onceIds: [second] }
  for (const invalid of [
    { onceIds: [first, first] },
    { onceIds: [input] },
    { onceIds: [other] },
    { baseUpdated: room.updated },
    { baseUpdated: undefined },
    { retry: true, onceIds: [last] },
  ])
    assert.ok(!(await request(path + '/send', { ...body, ...invalid })).ok)
  assert.equal(calls.length, 3)
  const preview = await api<Context>(path + '/context', body)
  assert.equal(preview.recallReport?.included[0].source, 'once')
  assert.deepEqual(preview.recallReport?.selected, [
    { turn: 2, mode: 'once', outcome: 'included' },
    { turn: 1, mode: 'pin', outcome: 'included', originalTokens },
  ])
  assert.deepEqual(preview.messages, [
    ...firstPair,
    ...room.messages.slice(-2),
    { role: 'user', content: '계속' },
  ])
  assert.doesNotMatch(preview.system, /첫번째보석/)
  assert.match(preview.system, /두번째보석/)
  assert.deepEqual((await api(path)).turnRecall, excluded.turnRecall)
  replies.push('완료')
  // If a stale one-off selection also names the pin, that pair still goes once, in full.
  const response = await request(path + '/send', { ...body, onceIds: [first, second] })
  assert.equal(response.status, 200)
  assert.ok(JSON.parse((await response.text()).trim().split('\n').at(-1)!).done)
  assert.deepEqual(calls.at(-1)!.messages, [{ role: 'system', content: preview.system }, ...preview.messages])
  const [receipt] = await api<TokenReceipt[]>(path + '/receipts')
  assert.deepEqual(receipt.recallReport, preview.recallReport)
  assert.doesNotMatch(JSON.stringify(receipt), /등대지기 방문|첫번째보석|해시계|두번째보석|onceIds/)
  assert.ok(!JSON.stringify(receipt).includes(first))
  assert.ok(!JSON.stringify(receipt).includes(second))
  const next = await api<Context>(path + '/context', { content: '해시계' })
  assert.deepEqual(next.messages.slice(0, 2), firstPair)
  assert.doesNotMatch(next.system, /첫번째보석|두번째보석/)
  const current = await api(path)
  const cleared = await api(rule, { ...pin, mode: 'auto', baseUpdated: current.updated })
  assert.deepEqual(cleared.turnRecall, { [second]: 'exclude' })
  const unpinned = await api<Context>(path + '/context', { content: '계속' })
  assert.deepEqual(unpinned.messages, [...cleared.messages.slice(-2), { role: 'user', content: '계속' }])
  assert.deepEqual((await api('rooms/' + branch.id)).turnRecall, branch.turnRecall)
})

test('an oversized pin blocks generation before any model call, even when skipping history is allowed', async (t) => {
  const { api, request, path, initial, send, replies, calls } = await setup(t)
  const { settings } = await api<Library>('library')
  await api('settings', { ...settings, platformPrompt: '', interval: 0 })
  await api(path + '/prefs', {
    title: initial.title,
    prefs: { ...initial.prefs, historyTurns: 1, chunkTurns: 1, searchMode: 'keyword' },
  })
  const long = '가'.repeat(1200) + ' 생략되면 안 되는 단서 ' + '나'.repeat(1200)
  replies.push(long, '최근 답변', '원문 확인')
  await send(initial.count, '긴 이야기')
  await send(initial.count + 2, '다음 장면')
  const room = await api(path)
  const recalled = await api(path + '/turn-recall', {
    answerId: room.messageIds![initial.count + 1],
    mode: 'pin',
    baseUpdated: room.updated,
  })
  const pinned = await api(path + '/prefs', {
    title: recalled.title,
    prefs: { ...recalled.prefs, models: { ...recalled.prefs.models, contextSize: 2048 } },
    baseUpdated: recalled.updated,
  })
  const draft = { retry: false, count: pinned.count, content: '이어서', baseUpdated: pinned.updated }
  const preview = await api<Context>(path + '/context', draft)
  assert.ok(preview.pinShortfall! > 0)
  assert.equal(preview.recallReport?.selected?.[0].outcome, 'budget')
  assert.doesNotMatch(preview.system + JSON.stringify(preview.messages), /긴 이야기|가가가|나나나|단서/)
  for (const allowNoHistory of [false, true]) {
    const blocked = await request(path + '/send', { ...draft, background: true, allowNoHistory })
    assert.equal(blocked.status, 409)
    const problem = await blocked.json()
    assert.match(problem.error, /고정/)
    assert.equal(problem.pinShortfall, preview.pinShortfall)
  }
  assert.equal(calls.length, 2)
  assert.deepEqual(await api(path), pinned)
  const original = await api(path + '/prefs', {
    title: pinned.title,
    prefs: recalled.prefs,
    baseUpdated: pinned.updated,
  })
  draft.baseUpdated = original.updated
  const restored = await api<Context>(path + '/context', draft)
  assert.ok(!restored.pinShortfall)
  assert.equal(restored.messages[1].content, long)
  assert.doesNotMatch(restored.system, /긴 이야기|가가가|나나나|단서/)
  assert.ok((await send(pinned.count, draft.content)).at(-1)?.done)
  assert.deepEqual(calls.at(-1)!.messages, [
    { role: 'system', content: restored.system },
    ...restored.messages,
  ])
})

test('a turn rule tracks edits and retry replacements but never a deleted and reused turn number', async (t) => {
  const { api, path, initial, send, replies } = await setup(t)
  await api(path + '/prefs', {
    title: initial.title,
    prefs: { ...initial.prefs, historyTurns: 1, memoryInterval: 0 },
  })
  replies.push('옛답변', '대체답변', '새로운대화')
  await send(initial.count, '첫질문')
  const room = await api(path)
  const answerId = room.messageIds!.at(-1)!
  await api(path + '/turn-recall', { answerId, mode: 'pin', baseUpdated: room.updated })
  const retry = await api<Context>(path + '/context', { content: '', retry: true })
  assert.equal(retry.recallReport?.selected, undefined)
  assert.doesNotMatch(JSON.stringify(retry), /옛답변/)
  await send(room.count, '', true)
  assert.deepEqual((await api(path)).turnRecall, { [answerId]: 'pin' })
  const edited = await api(path + '/edit', { pos: room.count - 1, content: '편집한내용' })
  assert.deepEqual(edited.turnRecall, { [answerId]: 'pin' })
  const preview = await api<Context>(path + '/context', { content: '이어서' })
  assert.deepEqual(preview.recallReport?.selected, [
    {
      turn: 1,
      mode: 'pin',
      outcome: 'history',
      originalTokens: tokens('첫질문') + tokens('편집한내용') + 12,
    },
  ])
  assert.equal(preview.messages.at(-2)?.content, '편집한내용')
  const deleted = await api(path + '/delete-pair', {
    inputId: room.messageIds!.at(-2),
    answerId,
    baseUpdated: edited.updated,
  })
  assert.equal(deleted.turnRecall, undefined)
  await send(deleted.count, '새질문')
  const fresh = await api(path)
  assert.notEqual(fresh.messageIds!.at(-1), answerId)
  assert.equal(fresh.turnRecall, undefined)
})

test('recall follows the live branch through failed and successful retries, edits and last-pair deletion', async (t) => {
  const { api, path, initial, send, replies } = await setup(t)
  await api(path + '/prefs', {
    title: initial.title,
    prefs: { ...initial.prefs, historyTurns: 1, chunkTurns: 0, memoryInterval: 0 },
  })
  const lookup = (route = path) => api<Context>(route + '/context', { content: '천문대' })
  async function deleteLast() {
    const room = await api(path)
    return api(path + '/delete-pair', {
      inputId: room.messageIds!.at(-2),
      answerId: room.messageIds!.at(-1),
      baseUpdated: room.updated,
    })
  }
  const count = initial.count
  replies.push('노랑리본', '잔잔한 바다')
  await send(count, '천문대 방문')
  await send(count + 2, '해변 산책')
  const branch = await api(path + '/branch', { count: count + 4 })
  assert.match((await lookup()).system, /노랑리본/)
  const original = await deleteLast()
  replies.push(null, '잔잔한 바다')
  assert.ok((await send(original.count, '', true)).at(-1)?.error)
  assert.deepEqual((await api(path)).messages, original.messages)
  await send(original.count, '해변 산책')
  assert.match((await lookup()).system, /노랑리본/)
  await deleteLast()
  replies.push('보랏빛유리', '잔잔한 바다')
  await send(original.count, '', true)
  await send(original.count, '해변 산책')
  const rerolled = await lookup()
  assert.match(rerolled.system, /보랏빛유리/)
  assert.doesNotMatch(rerolled.system, /노랑리본/)
  await api(path + '/edit', { pos: count + 1, content: '은빛거울' })
  const edited = await lookup()
  assert.match(edited.system, /은빛거울/)
  assert.doesNotMatch(edited.system, /보랏빛유리|노랑리본/)
  await deleteLast()
  await deleteLast()
  replies.push('사과나무', '잔잔한 바다')
  await send(count, '과수원 방문')
  await send(count + 2, '해변 산책')
  const replaced = await lookup()
  assert.doesNotMatch(replaced.system, /은빛거울|보랏빛유리|노랑리본/)
  assert.equal(replaced.inputParts.recall, 0)
  assert.match((await lookup('rooms/' + branch.id)).system, /노랑리본/)
})

test('fact changes survive branch, reroll and tail deletion without replaying inactive records', async (t) => {
  const { api, path, initial, send, replies, calls } = await setup(t)
  const place = (value: string) =>
    JSON.stringify({
      summary: '이동 완료',
      facts: [
        { subject: '열쇠', attribute: '위치', content: value, keywords: ['열쇠'], previous: 0, turn: 1 },
      ],
      relations: [],
    })
  const count = initial.count
  replies.push('맡겼다', place('부두'), '옮겼다', place('수납장'))
  await send(count, '열쇠 보관')
  await send(count + 2, '열쇠 이동')
  const room = await api(path)
  const [first, second] = room.memory.facts
  assert.equal(first.validFrom, 1)
  assert.equal(first.validUntil, 2)
  assert.equal(second.validFrom, 2)
  assert.equal(second.validUntil, undefined)
  const [saved] = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(saved.memoryUpdate?.throughTurn, 2)
  assert.equal(saved.memoryUpdate?.pendingTurns, 0)
  const route = path + '/receipts/memory/' + saved.memoryUpdate!.revision
  const delta = await api<MemoryChanges>(route)
  assert.deepEqual(delta.endedFacts, ['부두'])
  assert.deepEqual(delta.facts, ['수납장'])
  const preview = await api<Context>(path + '/context', { content: '열쇠' })
  assert.match(preview.system, /수납장/)
  assert.doesNotMatch(preview.system, /부두/)
  const branch = await api(path + '/branch', { count: room.count })
  replies.push('다시 옮겼다', place('대기실'))
  await send(room.count, '', true)
  assert.match(calls.at(-2)!.messages[0].content, /부두/)
  assert.doesNotMatch(JSON.stringify(calls.slice(-2)), /수납장/)
  const revised = await api(path)
  assert.deepEqual(
    revised.memory.facts.map((f) => f.content),
    ['부두', '대기실'],
  )
  assert.equal((await api<MemoryChanges>(route)).invalidated, true)
  const deleted = await api(path + '/delete-pair', {
    inputId: revised.messageIds!.at(-2),
    answerId: revised.messageIds!.at(-1),
    baseUpdated: revised.updated,
  })
  assert.deepEqual(
    deleted.memory.facts.map((f) => [f.content, f.validUntil]),
    [['부두', undefined]],
  )
  assert.equal((await api('rooms/' + branch.id)).memory.facts.at(-1)?.content, '수납장')
  const pinned = { ...deleted.memory.facts[0], pinned: true }
  await api(path + '/memory', {
    processed: deleted.processed,
    memory: { ...deleted.memory, facts: [pinned] },
  })
  replies.push('이동했다', place('제안장소'))
  await send(deleted.count, '열쇠 이동')
  const protectedRoom = await api(path)
  assert.equal(protectedRoom.memory.facts[1].pending, true)
  assert.equal(protectedRoom.memory.facts[1].replaces, pinned.id)
  const suggestion = (await api<TokenReceipt[]>(path + '/receipts'))[0]
  const changes = await api<MemoryChanges>(path + '/receipts/memory/' + suggestion.memoryUpdate!.revision)
  assert.deepEqual(changes.pendingFacts, ['제안장소'])
  assert.deepEqual(changes.facts, [])
  assert.doesNotMatch(JSON.stringify(suggestion), /제안장소|부두/)
  assert.doesNotMatch((await api<Context>(path + '/context', { content: '열쇠' })).system, /제안장소/)
  const split = await api(path + '/branch', { count: protectedRoom.count })
  assert.notEqual(split.memory.facts[0].id, pinned.id)
  assert.equal(split.memory.facts[1].replaces, split.memory.facts[0].id)
})

test('partial recording receipts count actual completed turns and preserve backlog across batches', async (t) => {
  const { api, selectDefaults, path, initial, send, replies } = await setup(t)
  const { settings } = await api<Library>('library')
  await selectDefaults({ ...settings, interval: 3, memorySize: 2400, contextSize: 8192 })
  for (let i = 0; i < 3; i++) {
    replies.push('길'.repeat(1100))
    if (i === 2) replies.push('{"summary":"진행 중"}')
    await send(initial.count + i * 2, '장면 ' + i)
  }
  const [update, chat] = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(chat.turnNumber, 3)
  assert.equal(update.batchId, chat.batchId)
  assert.equal(update.memoryUpdate?.throughTurn, 1)
  assert.equal(update.memoryUpdate?.pendingTurns, 2)
  assert.equal(update.memoryUpdate?.remaining, 4)
  replies.push('{"summary":"진행 중"}')
  await api(path + '/summarize', {})
  const [later] = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(later.memoryUpdate?.throughTurn, 2)
  assert.equal(later.memoryUpdate?.pendingTurns, 1)
})

test('a missing last exchange requires confirmation before a send or retry starts', async (t) => {
  const { api, path, request, initial, send, replies, calls } = await setup(t)
  const { settings } = await api<Library>('library')
  await api('settings', { ...settings, interval: 0 })
  replies.push('긴'.repeat(settings.contextSize), '다음 답변', '교체 답변')
  await send(initial.count, '긴 대화')
  for (const retry of [false, true]) {
    const room = await api(path)
    const draft = { retry, count: room.count, content: retry ? '' : '다음', baseUpdated: room.updated }
    const preview = await api<Context>(path + '/context', draft)
    assert.equal(preview.turnNumber, 2)
    assert.equal(preview.historyIncluded, 0)
    assert.equal(preview.historyAvailable, 1)
    assert.ok(preview.historyShortfall! > 0)
    const blocked = await request(path + '/send', { ...draft, background: true })
    assert.equal(blocked.status, 409)
    const result = await blocked.json()
    assert.equal(result.historyShortfall, preview.historyShortfall)
    assert.match(result.error, /직전 대화/)
    assert.deepEqual(await api(path), room)
    assert.equal(calls.length, retry ? 2 : 1)
    const sent = await request(path + '/send', { ...draft, allowNoHistory: true })
    assert.match(await sent.text(), /"done":true/)
    assert.deepEqual(calls.at(-1)?.messages, [
      { role: 'system', content: preview.system },
      ...preview.messages,
    ])
  }
})

test('a first chat uses 100,000 input and 8,000 total output in the preview, request and receipt', async (t) => {
  const prompt = '가'.repeat(40_000)
  const { api, path, initial, send, replies, calls } = await setup(t, [{ ...seeds[0], prompt }])
  const draft = '나'.repeat(4096)
  const preview = await api<Context>(path + '/context', { content: draft })
  assert.ok(preview.system.includes(prompt))
  assert.match(preview.system, /\[첫 대사\]/)
  assert.deepEqual(preview.messages, [{ role: 'user', content: draft }])
  assert.equal(preview.inputLimit, 100_000)
  assert.equal(preview.route?.maxTokens, 8000)
  assert.ok(preview.estimatedTokens <= preview.inputLimit)
  replies.push('시작합니다.', '{"summary":"시작","facts":[],"relations":[]}')
  assert.ok((await send(initial.count, draft)).at(-1)?.done)
  assert.deepEqual(calls[0].messages, [{ role: 'system', content: preview.system }, ...preview.messages])
  assert.equal(calls[0].max_tokens, 8000)
  assert.equal(calls[1].max_tokens, 1536)
  const receipts = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(receipts.find((r) => r.kind === 'chat')?.inputLimit, 100_000)
  assert.equal(receipts.find((r) => r.kind === 'chat')?.maxTokens, 8000)
  assert.equal(receipts.find((r) => r.kind === 'memory')?.inputLimit, 8192)
})

test('bot saves require a UUID, accept shared source IDs and preserve the original source on edit', async (t) => {
  const { api, request } = await setup(t)
  const original = seeds[0]
  assert.equal((await request('bots', { ...original, id: 'legacy-alias' })).status, 400)
  const copy = { ...original, id: randomUUID(), title: '같은 출처의 다른 작품' }
  const saved = await api<Library>('bots', copy)
  assert.deepEqual(
    new Set(saved.bots.filter((bot) => bot.sourceId === original.sourceId).map((bot) => bot.id)),
    new Set([copy.id, original.id]),
  )
  const edited = await api<Library>('bots', { ...copy, title: '변경한 제목', sourceId: 'changed' })
  const found = edited.bots.find((bot) => bot.id === copy.id)!
  assert.equal(found.title, '변경한 제목')
  assert.equal(found.sourceId, original.sourceId)
  assert.equal(edited.bots.find((bot) => bot.id === original.id)?.title, original.title)
  assert.equal((await api('bots/' + copy.id + '/rooms', {})).botId, copy.id)
  const local = { ...original, id: randomUUID(), sourceId: undefined }
  await api<Library>('bots', local)
  const updated = await api<Library>('bots', { ...local, sourceId: original.sourceId })
  assert.equal(updated.bots.find((bot) => bot.id === local.id)!.sourceId, undefined)
})

test('bot saves accept JSX up to 100,000 characters and reject longer or empty code', async (t) => {
  const { api, request } = await setup(t)
  const story = (code: string) => ({
    ...seeds[0],
    components: [{ id: 'component', name: 'Example', code, description: '' }],
  })
  const code = 'function Example() { return null }'.padEnd(100000)
  const saved = await api<Library>('bots', story(code))
  assert.equal(saved.bots.find((b) => b.id === seeds[0].id)?.components[0].code.length, 100000)
  assert.equal((await request('bots', story(code + ' '))).status, 400)
  assert.equal((await request('bots', story(' '))).status, 400)
})

test('global prompt overrides apply to existing rooms, in order, only on the intended model calls', async (t) => {
  const { api, path, send, replies, calls, request, initial } = await setup(t)
  const { settings } = await api<Library>('library')
  const changes = {
    ...settings,
    platformPrompt: '공통 지침 {{USER}}와 {{char}}',
    memoryPrompt: '{{user}}의 약속을 {{length}}자 내로 요약.',
    relationPrompt: '{{char}}가 신뢰를 얻은 근거만 기록.',
    interval: 0,
  }
  await api('settings', changes)
  assert.deepEqual((await api<Library>('library')).settings, changes)
  const preview = await api<Context>(path + '/context', { content: '안녕' })
  assert.ok(preview.system.startsWith('공통 지침 여행자와 자정의 주파수\n\n몰입감 있는'))
  assert.match(preview.system, /\[사칭 방지\] 여행자 역할은 사용자 전용/)
  assert.doesNotMatch(preview.system, /약속을 500자|신뢰를 얻은 근거|이전 기록과 첫 대사/)
  replies.push('어서 와', '{"summary":"인사를 나눴다.","facts":[],"relations":[]}')
  await send(initial.count, '안녕')
  assert.equal(calls[0].messages[0].content, preview.system)
  const recording = await api<MemoryContext>(path + '/memory-context')
  assert.equal(recording.consumed, 3)
  assert.equal(calls.length, 1)
  assert.match(
    recording.system,
    /^여행자의 약속을 300자 내로 요약.\n자정의 주파수가 신뢰를 얻은 근거만 기록./,
  )
  assert.doesNotMatch(recording.system, /공통 지침|몰입감 있는|\[누적 줄거리\]|\[관계 기록\]|사칭 방지/)
  await api(path + '/summarize', {})
  assert.equal(
    (await request(path + '/memory', { memory: initial.memory, processed: 0, baseUpdated: initial.updated }))
      .status,
    409,
  )
  assert.deepEqual(calls[1].messages, [{ role: 'system', content: recording.system }, ...recording.messages])
  assert.equal((await api<MemoryContext>(path + '/memory-context')).consumed, 0)
  await api('settings', { ...changes, platformPrompt: '', memoryPrompt: '', relationPrompt: '' })
  assert.match((await api<Context>(path + '/context', { content: '' })).system, /^몰입감 있는/)
  await api(path + '/prefs', { title: initial.title, prefs: { ...initial.prefs, noImpersonation: false } })
  assert.doesNotMatch((await api<Context>(path + '/context', { content: '' })).system, /사칭 방지/)
  const cleared = await api<MemoryContext>(path + '/memory-context')
  assert.match(cleared.system, /^한국어 JSON 객체/)
  assert.deepEqual(cleared.sources, { memory: 'omitted', relation: 'omitted', summaryGuide: false })
  assert.equal((await request('settings', { ...changes, memoryPrompt: '가'.repeat(30001) })).status, 400)
})

test('only new rooms inherit a changed global assignment, including shared memory and sampling', async (t) => {
  const { api, initial, path, send, replies, calls } = await setup(t)
  const other = await api('bots/' + seedIds.north + '/rooms', {})
  const { settings } = await api<Library>('library')
  const prefs = { ...initial.prefs, temperature: 0.45, maxTokens: 768 }
  const edited = await api(path + '/prefs', {
    title: initial.title,
    prefs: { ...prefs, model: 'obsolete-room-override' },
  })
  assert.deepEqual(edited.prefs, prefs)
  assert.ok(!('model' in edited.prefs))
  for (const separate of [false, true]) {
    const writer = separate ? 'writer-next' : 'writer-shared'
    const reader = separate ? 'archivist' : writer
    await api('settings', {
      ...settings,
      chat: { ...settings.chat, model: writer },
      memory: { ...settings.memory, model: 'archivist' },
      separate,
    })
    const fresh = await api('bots/' + initial.botId + '/rooms', {})
    for (const room of [edited, other, fresh]) {
      replies.push('응답', '{"summary":"새 장면"}')
      const roomPath = 'rooms/' + room.id
      const { count } = await api(roomPath)
      const events = await send(count, '인사', false, roomPath)
      assert.ok(events.at(-1)?.done && !events.some((e) => e.warning))
      const [chat, summary] = calls.slice(-2)
      assert.equal(chat.model, room === fresh ? writer : 'writer')
      assert.equal(chat.temperature, room.prefs.temperature)
      assert.equal(chat.max_tokens, room.prefs.maxTokens)
      assert.equal(summary.model, room === fresh ? reader : 'small')
    }
  }
})

test('a room switch during generation affects the next retry and manual recording, never the active job', async (t) => {
  const { api, initial, path, request, send, replies, calls } = await setup(t)
  const { settings } = await api<Library>('library')
  const models = defaultRoomModels({
    ...settings,
    chat: { ...settings.chat, model: 'new-writer' },
    memory: { ...settings.memory, model: 'new-recorder', temperature: 0.23, maxTokens: 1200 },
    contextSize: 16000,
    memorySize: 7000,
  })
  const change = {
    baseUpdated: initial.updated,
    title: initial.title,
    prefs: { ...initial.prefs, models },
  }
  for (const attack of [
    { ...models, chat: { ...models.chat, apiKey: 'private-key' } },
    { ...models, memory: { ...models.memory, baseUrl: 'https://example.org' } },
    { ...models, binding: 'stale' },
    { ...models, chat: { ...models.chat, connectionId: 'missing' } },
  ]) {
    const response = await request(path + '/prefs', { ...change, prefs: { ...change.prefs, models: attack } })
    assert.equal(response.status, 400)
  }
  const recorded = '{"summary":"등대","facts":[],"relations":[]}'
  replies.push(async () => {
    await api(path + '/prefs', change)
    return '처음'
  }, recorded)
  assert.ok((await send(initial.count, '인사')).at(-1)?.done)
  assert.deepEqual(
    calls.map((call) => call.model),
    ['writer', 'small'],
  )
  assert.equal((await request(path + '/prefs', change)).status, 409)
  assert.deepEqual((await api(path)).prefs.models, models)
  const before = await api<Context>(path + '/context', { content: '', retry: true })
  assert.equal(before.route?.model, 'new-writer')
  assert.equal(before.inputLimit, 16000)
  const current = await api(path)
  await api(path + '/prefs', {
    baseUpdated: current.updated,
    title: current.title,
    prefs: { ...current.prefs, memoryInterval: 0 },
  })
  replies.push('새로운 응답', recorded)
  assert.ok((await send(current.count, '', true)).at(-1)?.done)
  const manual = await api<MemoryContext>(path + '/memory-context')
  assert.equal(manual.route?.model, 'new-recorder')
  assert.equal(manual.inputLimit, 7000)
  await api(path + '/summarize', {})
  assert.deepEqual(
    calls.map((call) => call.model),
    ['writer', 'small', 'new-writer', 'new-recorder'],
  )
  assert.equal(calls[3].temperature, 0.23)
  assert.equal(calls[3].max_tokens, 1200)
  const receipts = await api<TokenReceipt[]>(path + '/receipts')
  assert.deepEqual(
    receipts.map((r) => r.model),
    calls.map((c) => c.model).reverse(),
  )
  const fork = await api(path + '/branch', { count: current.count })
  assert.deepEqual(fork.prefs.models, models)
  assert.equal((await api<Library>('library')).settings.chat.model, 'writer')
})

test('room schedules override both manual and automatic defaults, branch, and revert independently', async (t) => {
  const { api, initial, path, request, send, replies, calls } = await setup(t)
  const { settings } = await api<Library>('library')
  const other = await api('bots/' + initial.botId + '/rooms', {})
  const edit = (memoryInterval?: number) => ({
    title: initial.title,
    prefs: { ...initial.prefs, memoryInterval },
  })
  for (const value of [-1, 101, 1.5]) assert.equal((await request(path + '/prefs', edit(value))).status, 400)
  await api(path + '/prefs', edit(2))
  replies.push('첫 답변', '별도 방 답변', '{"summary":"별도 방 요약"}', '둘째 답변', '{"summary":"두 쌍"}')
  await send(initial.count, '처음')
  assert.equal(calls.length, 1)
  await send(other.count, '다른 방', false, 'rooms/' + other.id)
  assert.equal((await api('rooms/' + other.id)).memory.summary, '별도 방 요약')
  await send(initial.count + 2, '두 번째')
  const saved = await api(path)
  assert.equal(saved.memory.summary, '두 쌍')
  assert.equal(JSON.parse(calls.at(-1)!.messages[1].content).turns.length, initial.count + 4)
  const branch = await api(path + '/branch', { count: saved.count })
  assert.equal(branch.prefs.memoryInterval, 2)
  await api(path + '/prefs', edit(0))
  replies.push('수동으로', '갱신 시작', '{"summary":"따로 저장"}', '전역으로')
  await send(saved.count, '세 번째')
  assert.equal((await api(path)).processed, saved.count)
  await api('settings', { ...settings, interval: 0 })
  await api(path + '/prefs', edit(1))
  await send(saved.count + 2, '네 번째')
  assert.equal((await api(path)).memory.summary, '따로 저장')
  assert.equal(JSON.parse(calls.at(-1)!.messages[1].content).turns.length, 4)
  assert.equal((await api(path + '/prefs', edit())).prefs.memoryInterval, undefined)
  await send(saved.count + 4, '다섯 번째')
  assert.equal((await api(path)).processed, saved.count + 4)
  assert.equal((await api('rooms/' + branch.id)).prefs.memoryInterval, 2)
  assert.deepEqual(
    calls.map((c) => c.model),
    ['writer', 'writer', 'small', 'writer', 'small', 'writer', 'writer', 'small', 'writer'],
  )
  const updates = (await api<TokenReceipt[]>(path + '/receipts')).filter((e) => e.memoryUpdate)
  assert.deepEqual(
    updates.map((e) => e.memoryUpdate!.interval),
    [1, 2],
  )
})

test('the sixth exchange records facts and relationships together for the next chat turn', async (t) => {
  const { api, initial, path, send, replies, calls } = await setup(t)
  const { settings } = await api<Library>('library')
  await api('settings', { ...settings, interval: 6 })
  const fact = { content: '도서관 열쇠를 맡겼다.', keywords: ['열쇠'] }
  const edge = { from: '이루나', to: initial.prefs.userName, label: '신뢰', detail: '보관을 부탁했다.' }
  for (let i = 0; i < 6; i++) {
    replies.push('여기 있어.')
    if (i === 5) replies.push(JSON.stringify({ summary: '책을 빌렸다.', facts: [fact], relations: [edge] }))
    const events = await send(initial.count + i * 2, i === 5 ? '내가 열쇠를 맡을게.' : '다음 책은?')
    assert.equal(
      events.some((e) => e.summarizing),
      i === 5,
    )
    if (i === 4) assert.deepEqual((await api(path)).memory, initial.memory)
  }
  const saved = await api(path)
  assert.equal(saved.processed, initial.count + 12)
  assert.equal(saved.memory.facts[0].content, fact.content)
  assert.equal(saved.memory.relations[0].label, edge.label)
  assert.equal(calls.filter((c) => c.model === 'small').length, 1)
  replies.push('네가 맡고 있잖아.')
  await send(saved.count, '열쇠는 어디 있지?')
  const chat = calls.at(-1)!
  assert.equal(chat.model, 'writer')
  assert.ok(chat.messages[0].content.includes(fact.content))
  assert.ok(chat.messages[0].content.includes(edge.from + ' → ' + edge.to + ' · ' + edge.label))
})

test('session notes reach chat and an independent summary becomes the next context', async (t) => {
  const { api, initial, path, send, replies, calls, request } = await setup(t)
  const prefs = {
    ...initial.prefs,
    persona: '음향 기사',
    userName: '유진',
    note: '라디오 수리 중',
    guidance: '삼인칭 시점',
    summaryGuide: '사건 순서 강조',
    notes: [
      { id: 'a', title: '소품', content: '진공관', enabled: true },
      { id: 'b', title: '숨김', content: '미사용 노트', enabled: false },
    ],
  }
  await api(path + '/prefs', { title: '연습', prefs })
  replies.push(
    '첫 답변',
    JSON.stringify({
      summary: '전파를 수신했다.',
      facts: [{ content: '반지를 받았다.', keywords: ['반지'] }],
      relations: [{ from: '유진', to: '이루나', label: '동료' }],
    }),
  )
  assert.deepEqual(await send(1, '주파수는?'), [
    { delta: '첫' },
    { delta: ' 답변' },
    { summarizing: true },
    { done: true },
  ])
  assert.deepEqual(
    calls.map((c) => c.model),
    ['writer', 'small'],
  )
  assert.equal(calls[0].response_format, undefined)
  assert.equal(calls[1].response_format?.type, 'json_schema')
  assert.equal((await api<RelationEvent[]>(path + '/relations'))[0].current?.label, '동료')
  assert.ok(calls.every((c) => c.stream))
  for (const text of ['음향 기사', '라디오 수리 중', '삼인칭 시점', '진공관', '사라진 방송국']) {
    assert.ok(calls[0].messages[0].content.includes(text), text)
  }
  assert.doesNotMatch(JSON.stringify(calls), /미사용 노트/)
  assert.match(calls[1].messages[0].content, /사건 순서 강조/)
  const first = await api(path)
  assert.equal(first.processed, 3)
  const [update, answer] = await api<TokenReceipt[]>(path + '/receipts')
  assert.ok(answer.batchId)
  assert.equal(update.batchId, answer.batchId)
  assert.equal(update.memoryUpdate?.consumed, 3)
  assert.equal(update.memoryUpdate?.remaining, 0)
  assert.doesNotMatch(JSON.stringify(update), /반지를 받았다|전파를 수신했다|동료/)
  const changes = (receipt: TokenReceipt) => '/receipts/memory/' + receipt.memoryUpdate!.revision
  const delta = await api<MemoryChanges>(path + changes(update))
  assert.equal(delta.summary, first.memory.summary)
  assert.deepEqual(delta.facts, ['반지를 받았다.'])
  assert.deepEqual(
    delta.relations.map((item) => item.label),
    ['동료'],
  )
  assert.equal(delta.invalidated, false)
  const preview = await api<Context>(path + '/context', { content: '반지' })
  assert.deepEqual(preview.memoryUsage, { summary: true, facts: 1, relations: 1 })
  assert.deepEqual(preview.activatedFacts, [first.memory.facts[0].id])
  for (const text of ['전파를 수신했다.', '반지를 받았다.', '유진 → 이루나 · 동료'])
    assert.ok(preview.system.includes(text))
  replies.push('둘째 답변', '{"summary":"두 번째 사건"}', '새 답변', '{"summary":"바뀐 사건"}')
  await send(3, '반지')
  assert.deepEqual(calls[2].messages, [{ role: 'system', content: preview.system }, ...preview.messages])
  assert.deepEqual(
    JSON.parse(calls[3].messages[1].content).turns.map((m: { content: string }) => m.content),
    ['반지', '둘째 답변'],
  )
  await send(5, '', true)
  assert.deepEqual(calls[4].messages, calls[2].messages)
  const retried = await api(path)
  assert.equal(retried.count, 5)
  assert.equal(retried.last, '새 답변')
  assert.equal(retried.memory.summary, '바뀐 사건')
  const branch = await api(path + '/branch', { count: 3 })
  assert.equal((await request('rooms/' + branch.id + changes(update))).status, 404)
  const [fresh, replacement, oldUpdate, previous] = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(fresh.batchId, replacement.batchId)
  assert.notEqual(replacement.batchId, previous.batchId)
  const stale = await api<MemoryChanges>(path + changes(oldUpdate))
  assert.equal(stale.invalidated, true)
  assert.equal(stale.summary, '두 번째 사건')
  const revised = await api<MemoryChanges>(path + changes(fresh))
  assert.equal(revised.summary, '바뀐 사건')
  assert.deepEqual([revised.facts, revised.relations], [[], []])
  assertBranchedMemory(branch.memory, first.memory)
  assert.deepEqual(branch.prefs, prefs)
  const edited = await api(path + '/edit', { pos: 1, content: '달라진 질문' })
  assert.equal(edited.processed, 0)
  assert.equal(edited.messages[1].content, '달라진 질문')
  assert.deepEqual((await api(path + '/branch', { count: 3 })).memory, initial.memory)
  assert.deepEqual((await api('rooms/' + branch.id)).messages, first.messages)
})

test('memory limits report explicit stops and preserve pending work until a valid manual update', async (t) => {
  const { api, selectDefaults, request, base, path, initial, send } = await setup(t)
  const settings = connectedSettings((await api<Library>('library')).settings)
  const provider = 'vertex' as const
  const baseUrl = vertexUrl('example-project', 'global')
  const chat = { ...settings.chat, provider, baseUrl, model: 'gemini-4-carbon', maxTokens: 3072 }
  const connections = settings.connections.map((c) =>
    c.id === chat.connectionId ? { ...c, provider, apiKey: 'fake-memory-token', baseUrl } : c,
  )
  const next = { ...settings, chat, memory: chat, connections, separate: false, interval: 1 }
  await selectDefaults({ ...next, externalConsent: consentScope(next) })
  const original = await api(path + '/memory', {
    processed: 0,
    memory: { ...initial.memory, summary: '기존 기록' },
  })
  const partial = '{"chunks":[{"turn":1,"summary":"private-output'
  const replies = [
    [partial, 'MAX_TOKENS'],
    [partial, 'STOP'],
    ['{"chunks":[{"turn":1,"summary":" "}]}', 'STOP'],
    ['{"chunks":[{"turn":2,"summary":"invalid"}]}', 'STOP'],
    ['', 'MAX_TOKENS'],
    ['{"chunks":[{"turn":1,"summary":"도착했다"}]}', 'MAX_TOKENS'],
  ]
  let memoryCalls = 0
  const local = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (dest: string, init: RequestInit) => {
    if (String(dest).startsWith(base + '/api/')) return local(dest, init)
    assert.equal(String(dest), baseUrl + '/models/gemini-4-carbon:streamGenerateContent?alt=sse')
    const memory = !!JSON.parse(String(init.body)).generationConfig.responseJsonSchema
    const [text, finishReason] = memory ? replies[memoryCalls++] : ['private-chat', 'STOP']
    const usageMetadata = { promptTokenCount: 300, thoughtsTokenCount: 2956, candidatesTokenCount: 116 }
    const packets = [
      { candidates: [{ content: { parts: [{ text }] } }] },
      { candidates: [{ finishReason }], usageMetadata },
      { usageMetadata },
    ]
    return new Response(packets.map((item) => 'data: ' + JSON.stringify(item) + '\n\n').join(''), {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  })
  const events = await send(original.count, 'private-input')
  assert.equal(events.at(-1)?.done, true)
  const warning = events.find((event) => event.warning)?.warning
  assert.match(warning ?? '', /대화는 저장.*한도 3,072.*추론 2,956.*MAX_TOKENS.*JSON/)
  const pending = await api(path)
  assert.equal(pending.count, original.count + 2)
  assert.deepEqual(pending.memory, original.memory)
  assert.deepEqual(pending.prefs.guestCharacters, original.prefs.guestCharacters)
  assert.equal(pending.processed, original.processed)
  const failures = ['json', 'json', 'summary', 'turn', 'empty']
  for (const [i, failure] of failures.entries()) {
    if (i) {
      const response = await request(path + '/summarize', {})
      assert.equal(response.status, 400)
      const issue = (await response.json()).error
      if (i < 4) assert.doesNotMatch(issue, /출력 한도/)
      else assert.match(issue, /출력 한도.*MAX_TOKENS/)
    }
    assert.equal(memoryCalls, i + 1)
    assert.deepEqual(await api(path), pending)
    const jobs = await api<{ memoryFailure?: string }[]>('jobs')
    assert.equal(jobs[0].memoryFailure, failure)
    const receipts = await api<TokenReceipt[]>(path + '/receipts')
    assert.equal(receipts.length, i + 2)
    assert.equal(receipts[0].failed, true)
    assert.equal(receipts[0].memoryFailure, failure)
    assert.equal(receipts[0].memoryFinish, replies[i][1])
    assert.equal(receipts[0].usage.reasoning, 2956)
    assert.equal(receipts[0].usage.output, 3072)
    assert.doesNotMatch(JSON.stringify({ receipts, jobs }), /private-(output|chat|input)|fake-memory-token/)
  }
  const completed = await api(path + '/summarize', {})
  assert.equal(memoryCalls, replies.length)
  assert.equal(completed.processed, completed.count)
  const receipts = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(receipts.length, replies.length + 1)
  assert.equal(receipts[0].failed, undefined)
  assert.equal(receipts[0].memoryFailure, undefined)
  assert.equal(receipts[0].memoryFinish, 'MAX_TOKENS')
  assert.equal(receipts[0].memoryUpdate?.chunkCount, 1)
})

test('incomplete streams roll back, malformed memory preserves chat and can be retried independently', async (t) => {
  const { api, initial, path, request, send, replies } = await setup(t)
  replies.push(null, '정상 응답', 'not JSON', '{"summary":"복구됨"}', null)
  assert.ok((await send(1, '실패')).at(-1)?.error)
  assert.deepEqual(await api(path), initial)
  const events = await send(1, '성공')
  assert.ok(events.some((e) => e.warning) && events.at(-1)?.done)
  const saved = await api(path)
  assert.equal(saved.last, '정상 응답')
  assert.equal(saved.processed, 0)
  const restored = await api(path + '/summarize', {})
  assert.equal(restored.memory.summary, '복구됨')
  assert.equal(restored.processed, 3)
  assert.ok((await send(3, '', true)).at(-1)?.error)
  assert.deepEqual(await api(path), restored)
  assert.equal(
    (await request(path + '/send', { count: 1, content: '오래된 화면', retry: false })).status,
    400,
  )
})

test('local API blocks foreign hosts and origins and accepts only valid images for WebP conversion', async (t) => {
  const { base } = await setup(t)
  const library = base + '/api/library'
  const [response] = await once(get(library, { headers: { Host: 'foreign.invalid' } }), 'response')
  response.resume()
  assert.equal(response.statusCode, 403)
  assert.equal((await fetch(library, { headers: { Origin: 'https://foreign.invalid' } })).status, 403)
  const upload = (body: Uint8Array<ArrayBuffer>) =>
    fetch(base + '/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body,
    })
  assert.equal((await upload(new Uint8Array([1, 2, 3]))).status, 400)
  const png = await sharp({ create: { width: 2, height: 3, channels: 3, background: '#123456' } })
    .png()
    .toBuffer()
  const { url } = await (await upload(new Uint8Array(png))).json()
  assert.match(url, /^\/uploads\/[\w-]+\.webp$/)
  const image = await fetch(base + url)
  assert.equal(image.headers.get('content-type'), 'image/webp')
  const metadata = await sharp(await image.arrayBuffer()).metadata()
  assert.deepEqual([metadata.format, metadata.width, metadata.height], ['webp', 2, 3])
})

test('room memory and relationship instructions independently override, suppress or inherit current defaults', async (t) => {
  const { api, initial, path, replies, calls, send } = await setup(t)
  const { settings } = await api<Library>('library')
  const other = await api('bots/' + initial.botId + '/rooms', {})
  const preview = (room = path) => api<MemoryContext>(room + '/memory-context')
  const edit = (memoryPromptOverride: string | null, relationPromptOverride: string | null) =>
    api(path + '/prefs', {
      title: initial.title,
      prefs: {
        ...initial.prefs,
        userName: '서하',
        summaryLength: 200,
        summaryGuide: '{{user}}의 약속을 우선 기록',
        memoryPromptOverride,
        relationPromptOverride,
      },
    })
  const memory = '개별 기억 · {{user}} · {{length}}자'
  const relation = '개별 관계 · {{char}}'
  const roomMemory = '개별 기억 · 서하 · 200자'
  const roomRelation = '개별 관계 · 자정의 주파수'
  await api('settings', { ...settings, memoryPrompt: '기본 기억', relationPrompt: '기본 관계' })
  const mixed = await edit(memory, null)
  assert.match((await preview()).system, /^개별 기억 · 서하 · 200자\n기본 관계\n/)
  assert.doesNotMatch((await preview('rooms/' + other.id)).system, /개별|서하|추가 요약 기준/)

  const latest = { ...settings, memoryPrompt: '수정한 기억', relationPrompt: '수정한 관계' }
  // Pause automatic recording so each preview and manual request see exactly the same pending messages.
  await api('settings', { ...latest, interval: 0 })
  const inherited = await preview('rooms/' + other.id)
  assert.match(inherited.system, /^수정한 기억\n수정한 관계/)
  assert.deepEqual(inherited.sources, { memory: 'global', relation: 'global', summaryGuide: false })
  const instructions = /(?:기본|수정한|개별) (?:기억|관계)|추가 요약 기준|약속을 우선 기록/
  const lines = (call: Call) =>
    call.messages.flatMap((m) => m.content.split('\n')).filter((s) => instructions.test(s))
  function verifyCalls(start: number, ...selected: string[]) {
    const sent = calls.slice(start)
    assert.deepEqual(
      sent.map((call) => call.model),
      ['writer', 'small'],
    )
    const [chat, recorder] = sent
    assert.deepEqual(lines(chat), [])
    assert.deepEqual(lines(recorder), [
      ...selected.filter(Boolean),
      '[추가 요약 기준]',
      '서하의 약속을 우선 기록',
    ])
    assert.ok(!('sources' in recorder))
    assert.ok(!('sources' in JSON.parse(recorder.messages[1].content)))
    return recorder.messages
  }
  async function verifyManual(room: Room, memory: PromptSource, relation: PromptSource) {
    const start = calls.length
    replies.push('반가워', '{"summary":"인사","facts":[],"relations":[]}')
    assert.ok((await send(room.count, '안녕')).at(-1)?.done)
    const recording = await preview()
    assert.ok(recording.consumed > 0)
    assert.deepEqual(recording.sources, { memory, relation, summaryGuide: true })
    assert.match(recording.system, /서하의 약속을 우선 기록\n한국어 JSON 객체/)
    await api(path + '/summarize', {})
    const memoryText = { global: latest.memoryPrompt, room: roomMemory, omitted: '' }[memory]
    const relationText = { global: latest.relationPrompt, room: roomRelation, omitted: '' }[relation]
    assert.deepEqual(verifyCalls(start, memoryText, relationText), [
      { role: 'system', content: recording.system },
      ...recording.messages,
    ])
  }
  await verifyManual(mixed, 'room', 'global')
  await verifyManual(await edit(null, relation), 'global', 'room')
  await verifyManual(await edit(memory, relation), 'room', 'room')
  await verifyManual(await edit('', relation), 'omitted', 'room')
  await verifyManual(await edit(memory, '  '), 'room', 'omitted')
  await verifyManual(await edit('', ''), 'omitted', 'omitted')
  await verifyManual(await edit(null, null), 'global', 'global')

  // Automatic recording uses the same replacements while the writer never receives them.
  await api('settings', latest)
  const room = await edit(memory, relation)
  const auto = await preview()
  const start = calls.length
  replies.push('잘 들려', '{"summary":"방송","facts":[],"relations":[]}')
  const events = await send(room.count, '들려?')
  assert.ok(
    events.some((event) => event.summarizing) &&
      events.at(-1)?.done &&
      !events.some((event) => event.warning),
  )
  assert.equal(verifyCalls(start, roomMemory, roomRelation)[0].content, auto.system)
  assert.deepEqual((await api<Library>('library')).settings, latest)
})

test('the selected opening survives the first send and regeneration, even after the work changes', async (t) => {
  const { api, send, replies, calls, initial } = await setup(t)
  const { settings, bots } = await api<Library>('library')
  await api('settings', { ...settings, interval: 0 })
  const bot = bots.find((b) => b.id === initial.botId)!
  const template = '첫 대사 · 여기는 송신탑. {{USER}} · {{CHAR}}\n\n<Signal />'
  await api('bots', { ...bot, openings: [{ id: 'tower', title: '옥상', content: template }] })
  const room = await api('bots/' + bot.id + '/rooms', { openingId: 'tower' })
  const content = '첫 대사 · 여기는 송신탑. ' + room.prefs.userName + ' · ' + bot.title + '\n\n<Signal />'
  assert.equal(room.messages[0].content, content)
  await api('bots', { ...bot, title: '새 작품명', greeting: '변경한 기본 장면' })
  const path = 'rooms/' + room.id
  await api(path + '/prefs', { title: '바뀐 방 이름', prefs: { ...room.prefs, userName: '새 이름' } })
  replies.push('답변', '새 답변')
  for (const [retry, reply] of [
    [false, '답변'],
    [true, '새 답변'],
  ] as const) {
    const events = await send(retry ? 3 : 1, '누구세요?', retry, path)
    assert.ok(events.at(-1)?.done)
    const opening = calls.at(-1)!.messages[0].content
    assert.ok(opening.includes('[첫 대사] ' + JSON.stringify(content)))
    assert.doesNotMatch(opening, /변경한 기본 장면/)
    assert.deepEqual((await api(path)).messages, [
      { role: 'assistant', content },
      { role: 'user', content: '누구세요?' },
      { role: 'assistant', content: reply },
    ])
  }
})

test('alternate openings belong to a single room and remain in the transcript after changes and branches', async (t) => {
  const { api, request, initial } = await setup(t)
  const { settings, bots } = await api<Library>('library')
  const bot = bots.find((b) => b.id === initial.botId)!
  const path = 'bots/' + bot.id + '/rooms'
  const openings = [
    { id: 'morning', title: '새벽', content: '동이 튼다.' },
    { id: 'night', title: '심야', content: '**{{CHAR}}** | "{{user}}, 잘 들려?"' },
  ]
  await api<Library>('settings', { ...settings, userName: '하늘' })
  const saved = await api<Library>('bots', { ...bot, openings })
  assert.deepEqual(saved.bots.find((b) => b.id === bot.id)?.openings, openings)
  const night = await api(path, { openingId: 'night' })
  assert.deepEqual(night.messages, [{ role: 'assistant', content: '**자정의 주파수** | "하늘, 잘 들려?"' }])
  assert.equal(night.last, night.messages[0].content)
  assert.equal((await api(path, { openingId: 'morning' })).last, '동이 튼다.')
  assert.equal((await api(path, {})).last, bot.greeting.replaceAll('{{user}}', '하늘').slice(0, 160))
  assert.deepEqual((await api('rooms/' + initial.id)).messages, initial.messages)
  const changed = await api<Library>('bots', { ...bot, greeting: '다른 인사', openings: [] })
  assert.equal((await request(path, { openingId: 'night' })).status, 400)
  assert.equal((await request(path, { openingId: '../invalid' })).status, 400)
  assert.equal((await api<Library>('library')).rooms.length, changed.rooms.length)
  const branch = await api('rooms/' + night.id + '/branch', { count: 1 })
  assert.deepEqual(branch.messages, night.messages)
  assert.deepEqual((await api('rooms/' + night.id)).messages, night.messages)
  assert.equal((await api(path, {})).last, '다른 인사')
  assert.equal((await request('bots', { ...bot, openings: [openings[0], openings[0]] })).status, 400)
})

test('memory saves require UUIDs for both facts and relations and leave invalid edits unsaved', async (t) => {
  const { api, request, initial, path } = await setup(t)
  const fact = { id: randomUUID(), content: '방송은 자정에 시작한다.', keywords: [], pinned: true }
  const relation = { id: randomUUID(), from: '이루나', to: '제로', label: '라이벌', detail: '' }
  const memory = { ...initial.memory, facts: [fact], relations: [relation] }
  await api(path + '/memory', { processed: 0, memory })
  for (const invalid of [
    { facts: [{ ...fact, id: 'fact' }] },
    { relations: [{ ...relation, id: 'edge' }] },
  ]) {
    const response = await request(path + '/memory', { processed: 0, memory: { ...memory, ...invalid } })
    assert.equal(response.status, 400)
  }
  assert.deepEqual((await api(path)).memory, {
    ...memory,
    relations: [{ ...relation, fromId: 'lead', toId: 'second' }],
  })
})

test('initial relationships use cast IDs, seed independent rooms and preserve branch history', async (t) => {
  const { api, request, initial, path } = await setup(t)
  const source = (await api<Library>('library')).bots.find((b) => b.id === initial.botId)!
  const [a, b] = source.characters
  const forward = { fromId: a.id, toId: b.id, label: '동료', detail: '첫 방송부터 함께했다.' }
  const reverse = { fromId: b.id, toId: a.id, label: '친구', detail: '' }
  const initialRelations = [forward, reverse]
  const story = {
    ...source,
    initialRelations,
    openings: [{ id: 'other', title: '다른 날', content: '저녁이 되었다.' }],
  }
  const saved = await api<Library>('bots', story)
  assert.deepEqual(saved.bots.find((bot) => bot.id === story.id)?.initialRelations, initialRelations)
  const start = 'bots/' + story.id + '/rooms'
  const room = await api(start, {})
  const alternate = await api(start, { openingId: 'other' })
  const relations = room.memory.relations
  assert.deepEqual(
    relations.map(({ from, to, label, detail }) => [from, to, label, detail]),
    [
      [a.name, b.name, forward.label, forward.detail],
      [b.name, a.name, reverse.label, reverse.detail],
    ],
  )
  assert.equal(new Set([...relations, ...alternate.memory.relations].map((r) => r.id)).size, 4)
  assert.deepEqual((await api(path)).memory.relations, [])
  const current = 'rooms/' + room.id
  const context = await api<Context>(current + '/context', { content: '안녕' })
  assert.ok(context.system.includes(forward.detail))
  const changed = [{ ...relations[0], label: '경쟁자' }, relations[1]]
  await api(current + '/memory', { memory: { ...room.memory, relations: changed }, processed: 0 })
  await api('bots', { ...story, initialRelations: [] })
  assert.deepEqual((await api(start, {})).memory.relations, [])
  const branch = await api(current + '/branch', { count: room.count })
  assertBranchedMemory(branch.memory, { ...room.memory, relations: changed })
  const history = await api<RelationEvent[]>('rooms/' + branch.id + '/relations')
  assert.equal(history.length, 3)
  assert.deepEqual(history[0].previous, { ...relations[0], id: branch.memory.relations[0].id })
  assert.deepEqual(history[0].current, branch.memory.relations[0])
  assert.ok(history.slice(1).every((e) => e.note === '첫 장면' && e.position === 0 && e.previous === null))
  assert.deepEqual((await api('rooms/' + alternate.id)).memory, alternate.memory)
  for (const invalid of [
    { fromId: 'missing' },
    { toId: 'missing' },
    { toId: a.id },
    { label: ' ' },
    { label: 'x'.repeat(101) },
    { detail: 'x'.repeat(3001) },
  ]) {
    const response = await request('bots', { ...story, initialRelations: [{ ...forward, ...invalid }] })
    assert.equal(response.status, 400)
  }
  const duplicate = [forward, { ...forward, label: '다른 관계' }]
  assert.equal((await request('bots', { ...story, initialRelations: duplicate })).status, 400)
})

function namesakeStory() {
  const [a, b] = seeds[0].characters.map((person) => ({ ...person, name: '해솔', always: true }))
  return {
    ...seeds[0],
    greeting: '해솔에게서 편지가 도착했다.',
    characters: [a, b],
    initialRelations: [{ fromId: a.id, toId: b.id, label: '사촌', detail: '함께 자람' }],
  }
}

test('a room cannot override a global-only lab', async (t) => {
  const { api, request, path, initial } = await setup(t)
  const body = { title: initial.title, prefs: { ...initial.prefs, labs: { namesakes: true } } }
  assert.equal((await request(path + '/prefs', body)).status, 400)
  assert.equal((await api(path)).prefs.labs, undefined)
})

const sessionConfig = {
  variables: [
    {
      id: 'p',
      key: 'potion',
      label: '회복 물약',
      kind: 'integer' as const,
      initial: 3,
      value: 3,
      min: 0,
      maxDelta: 1,
    },
    { id: 'a', key: 'affinity', label: '호감도', kind: 'integer' as const, initial: 45, value: 45, max: 100 },
  ],
  rules: [
    {
      id: 'gift',
      enabled: true,
      event: '유나에게 물약을 건넸다',
      effects: [
        { variableId: 'p', delta: -1 },
        { variableId: 'a', delta: 5 },
      ],
    },
  ],
  links: [],
  outputTemplate: '물약 {{getvar::potion}}개',
}

test('session variables are isolated to the selected room and invalid or stale edits cannot replace them', async (t) => {
  const { api, path, initial, request } = await setup(t)
  const other = await api('bots/' + initial.botId + '/rooms', {})
  const save = (config: object, baseUpdated = initial.updated) =>
    request(path + '/prefs', {
      title: initial.title,
      baseUpdated,
      prefs: { ...initial.prefs, labs: { sessionVariables: true }, sessionVariables: config },
    })
  assert.equal((await save(sessionConfig)).status, 200)
  const saved = await api(path)
  assert.deepEqual(saved.prefs.sessionVariables, sessionConfig)
  assert.equal((await api('rooms/' + other.id)).prefs.sessionVariables, undefined)
  assert.equal((await save({ ...sessionConfig, rules: [] })).status, 409)
  for (const patch of [
    { variables: [sessionConfig.variables[0], sessionConfig.variables[0]] },
    { variables: [{ ...sessionConfig.variables[0], value: -1 }, sessionConfig.variables[1]] },
    { inputTemplate: '{{getvar::missing}}' },
    { rules: [{ ...sessionConfig.rules[0], effects: [{ variableId: 'p', delta: -3 }] }] },
    { links: [{ loreId: 'absent', mode: 'add', conditions: [{ variableId: 'a', op: 'gte', value: 50 }] }] },
  ])
    assert.equal((await save({ ...sessionConfig, ...patch }, saved.updated)).status, 400)
  const oldClient = await api(path + '/prefs', { title: saved.title, prefs: initial.prefs })
  assert.deepEqual(oldClient.prefs.sessionVariables, sessionConfig)
})

test('room preferences preserve dangling references without authorizing new links to removed material', async (t) => {
  const person = seeds[0].characters[0]
  const lore = {
    id: 'instruction',
    title: '기준',
    content: '설명',
    enabled: true,
    always: true,
    keywords: [],
  }
  const story = { ...seeds[0], lore: [lore] }
  const { api, initial, path, request } = await setup(t, [story])
  const config = {
    ...sessionConfig,
    variables: [sessionConfig.variables[0], { ...sessionConfig.variables[1], characterId: person.id }],
    links: [{ loreId: lore.id, mode: 'add', conditions: [{ variableId: 'a', op: 'gte', value: 50 }] }],
  }
  const save = (room: Room, variables: object) => ({
    title: room.title,
    baseUpdated: room.updated,
    prefs: { ...room.prefs, sessionVariables: variables },
  })
  await api(path + '/prefs', save(initial, config))
  await api('bots', { ...story, lore: [], characters: story.characters.slice(1) })
  const current = await api(path)
  const corrected = { ...config, variables: [{ ...config.variables[0], value: 2 }, config.variables[1]] }
  const saved = await api(path + '/prefs', save(current, corrected))
  assert.deepEqual(saved.prefs.sessionVariables, corrected)
  for (const change of [
    { variables: [{ ...corrected.variables[0], characterId: person.id }, corrected.variables[1]] },
    { links: [{ ...corrected.links[0], mode: 'restrict' }] },
  ])
    assert.equal((await request(path + '/prefs', save(saved, { ...corrected, ...change }))).status, 400)
  assert.deepEqual(await api(path), saved)
})

async function variableRoom(t: TestContext) {
  const fixture = await setup(t)
  const { initial, path, api } = fixture
  const room = await api(path + '/prefs', {
    title: initial.title,
    baseUpdated: initial.updated,
    prefs: {
      ...initial.prefs,
      labs: { sessionVariables: true },
      sessionVariables: sessionConfig,
      memoryInterval: 0,
    },
  })
  return { ...fixture, room }
}

test('a room fills only unquoted variable slots, keeping the original work and chat intact', async (t) => {
  const { api, path, request, initial, room } = await variableRoom(t)
  const inspect = (content: string) => api<Context>(path + '/context', { content })
  const preview = await inspect('물약 {{getvar::potion}}개, `{{getvar::potion}}`\n> {{getvar::potion}}')
  assert.equal(preview.messages.at(-1)?.content, '물약 3개, `{{getvar::potion}}`\n> {{getvar::potion}}')
  assert.match(preview.system, /\[세션 변수\]/)
  assert.match(preview.system, /R1.*유나에게 물약을 건넸다/)
  assert.equal(preview.variableRequest, undefined)
  assert.equal((await request(path + '/context', { content: '{{getvar::missing}}' })).status, 400)
  assert.deepEqual((await api(path)).messages, initial.messages)
  const bot = (await api<Library>('library')).bots.find((b) => b.id === initial.botId)!
  assert.equal(bot.prompt, seeds[0].prompt)
  assert.deepEqual(bot.lore, seeds[0].lore)
  await api(path + '/prefs', {
    title: room.title,
    baseUpdated: room.updated,
    prefs: { ...room.prefs, labs: { sessionVariables: false } },
  })
  assert.doesNotMatch((await inspect('대화')).system, /\[세션 변수\]/)
})

function eventTag(calls: Call[]) {
  return calls.at(-1)!.messages[0].content.match(/<echo-events id="[^"]+">/)![0]
}

test('hybrid delivery keeps local values off the wire and permits local output without asking for events', async (t) => {
  const { api, path, initial, send, calls, replies, request } = await variableRoom(t)
  const room = await api(path)
  const config = {
    ...sessionConfig,
    variables: sessionConfig.variables.map((v) => ({ ...v, delivery: 'local' })),
    outputTemplate: '남은 물약 {{variables::potion}}개 / {{getvar::affinity}}',
  }
  const prefs = (patch: object) => ({
    title: room.title,
    baseUpdated: room.updated,
    prefs: { ...room.prefs, sessionVariables: { ...config, ...patch } },
  })
  assert.equal(
    (await request(path + '/prefs', prefs({ variables: [{ ...config.variables[0], delivery: 'invalid' }] })))
      .status,
    400,
  )
  for (const slot of ['{{variables::potion}}', '{{getvar::potion}}']) {
    assert.equal((await request(path + '/prefs', prefs({ inputTemplate: slot }))).status, 400)
  }
  const saved = await api(path + '/prefs', prefs({}))
  assert.deepEqual(saved.prefs.sessionVariables, config)
  for (const content of ['{{variables::potion}}', '{{getvar::potion}}'])
    assert.equal((await request(path + '/context', { content })).status, 400)
  const preview = await api<Context>(path + '/context', { content: '계속' })
  assert.doesNotMatch(preview.system, /세션 변수|echo-events|potion|affinity|유나에게/)
  assert.equal(preview.inputParts.variables, 0)
  replies.push('알았다.')
  assert.ok((await send(initial.count, '계속')).at(-1)?.done)
  const result = await api(path)
  assert.equal(calls.length, 1)
  assert.doesNotMatch(JSON.stringify(calls[0]), /세션 변수|echo-events|potion|affinity|유나에게/)
  assert.deepEqual(result.variableResults?.[result.messageIds!.at(-1)!], {
    changes: [],
    display: '남은 물약 3개 / 45',
  })
})

test('hybrid delivery never leaks a stale event report if no rule is eligible this turn', async (t) => {
  const { api, path, room, initial, send, replies } = await variableRoom(t)
  room.prefs.sessionVariables!.variables[1].delivery = 'referenced'
  await api(path + '/prefs', { title: room.title, baseUpdated: room.updated, prefs: room.prefs })
  replies.push('거절했다.\n<echo-events id="old">{"events":["R1"]}</echo-events>')
  const stream = await send(initial.count, '건넨다.')
  assert.equal(stream.map((e) => e.delta).join(''), '거절했다.')
  const result = await api(path)
  assert.equal(result.messages.at(-1)?.content, '거절했다.')
  assert.deepEqual(
    result.prefs.sessionVariables!.variables.map((v) => v.value),
    [3, 45],
  )
  assert.equal(result.variableResults?.[result.messageIds!.at(-1)!]?.warning, 'invalid')
})

test('hybrid delivery uses the same rule IDs for the sent input, reply and retry', async (t) => {
  const { api, path, initial, send, calls, replies, room } = await variableRoom(t)
  const config = room.prefs.sessionVariables!
  config.variables[1].delivery = 'referenced'
  config.outputTemplate = '현재 호감도 {{variables::affinity}}'
  config.rules.push({
    id: 'drink',
    enabled: true,
    event: '물약을 마셨다',
    effects: [{ variableId: 'p', delta: -1 }],
  })
  await api(path + '/prefs', { title: room.title, baseUpdated: room.updated, prefs: room.prefs })
  const values = async () => (await api(path)).prefs.sessionVariables!.variables.map((v) => v.value)
  const reply = async () => '완료.\n' + eventTag(calls) + '{"events":["R1"]}</echo-events>'
  replies.push(reply, reply, reply)
  assert.ok((await send(initial.count, '물약을 마신다.')).at(-1)?.done)
  assert.match(calls[0].messages[0].content, /R1 물약을 마셨다/)
  assert.doesNotMatch(calls[0].messages[0].content, /affinity|유나에게 물약을 건넸다/)
  assert.deepEqual(await values(), [2, 45])
  const content = '호감도 {{variables::affinity}}, 물약 {{getvar::potion}}개 중 하나를 준다.'
  assert.ok((await send(initial.count + 2, content)).at(-1)?.done)
  assert.deepEqual(await values(), [1, 50])
  assert.ok((await send(initial.count + 4, '', true)).at(-1)?.done)
  assert.deepEqual(await values(), [1, 50])
  for (const call of calls.slice(1)) {
    assert.match(call.messages[0].content, /R1 유나에게 물약을 건넸다.*\nR2 물약을 마셨다/)
    assert.match(call.messages.at(-1)!.content, /호감도 45, 물약 2개/)
  }
})

test('hybrid delivery keeps event instructions compact and skips infeasible grouped rules', async (t) => {
  const { api, path } = await variableRoom(t)
  const context = () => api<Context>(path + '/context', { content: '약을 건넨다' })
  const first = await context()
  assert.match(first.system, /R1.*potion.*affinity/)
  assert.match(first.system, /거절.*인용/)
  // Former request had about 224 tokens for these two counters and one rule.
  assert.ok(first.inputParts.variables <= 155, String(first.inputParts.variables))
  const room = await api(path)
  const config = room.prefs.sessionVariables!
  config.variables[0].value = 0
  await api(path + '/prefs', { baseUpdated: room.updated, title: room.title, prefs: room.prefs })
  const empty = await context()
  assert.doesNotMatch(empty.system, /echo-events|유나에게 물약을 건넸다/)
  assert.ok(empty.inputParts.variables < first.inputParts.variables)
})

test('hybrid delivery previews the next values after corrections separately from the saved and historical values', async (t) => {
  const { api, path, initial, replies, calls, send } = await variableRoom(t)
  replies.push(
    async () => '수락\n' + eventTag(calls) + '{"events":["R1"]}</echo-events>',
    async () => '거절\n' + eventTag(calls) + '{"events":[]}</echo-events>',
  )
  await send(initial.count, '전달한다.')
  await send(initial.count + 2, '', true)
  const room = await api(path)
  const answerId = room.messageIds!.at(-1)!
  const config = room.prefs.sessionVariables!
  config.variables[1].value = 57
  config.variables[1].delivery = 'referenced'
  await api(path + '/prefs', { title: room.title, baseUpdated: room.updated, prefs: room.prefs })
  const saved = await api(path)
  const versions = path + '/answers/' + answerId + '/versions?ordinal='
  const viewed = await api<AnswerPreview>(versions + '1')
  assert.deepEqual(
    viewed.variablePreview?.variables.map((v) => v.value),
    [2, 57],
  )
  assert.equal(viewed.variablePreview?.variables[1].delivery, 'referenced')
  assert.deepEqual(
    viewed.version.variableResult?.changes.map((c) => c.after),
    [2, 50],
  )
  assert.deepEqual(
    saved.prefs.sessionVariables?.variables.map((v) => v.value),
    [3, 57],
  )
  assert.deepEqual(await api(path), saved)
  assert.equal((await api<AnswerPreview>(versions + '2')).variablePreview, undefined)
  replies.push('다음 턴')
  await send(saved.count, '다음')
  assert.equal((await api<AnswerPreview>(versions + '1')).variablePreview, undefined)
})

test('session events stay out of the stream and commit with one answer, including version rewind and branch', async (t) => {
  const { api, path, initial, replies, send, calls } = await variableRoom(t)
  const values = (room: Room) => room.prefs.sessionVariables!.variables.map((v) => v.value)
  replies.push(async () => '받았다.\n' + eventTag(calls) + '{"events":["R1"]}</echo-events>')
  const events = await send(initial.count, '물약 {{getvar::potion}}개')
  assert.equal(events.map((e) => e.delta).join(''), '받았다.')
  assert.equal(events.at(-1)?.done, true)
  const first = await api(path)
  const answerId = first.messageIds!.at(-1)!
  const inputId = first.messageIds!.at(-2)!
  assert.deepEqual(values(first), [2, 50])
  assert.equal(first.messages.at(-1)?.content, '받았다.')
  assert.equal(first.messages.at(-2)?.content, '물약 {{getvar::potion}}개')
  assert.equal(first.variableInputs?.[inputId], '물약 3개')
  assert.equal(first.variableResults?.[answerId].display, '물약 2개')
  assert.deepEqual(
    first.variableResults?.[answerId].changes.map((c) => [c.before, c.after]),
    [
      [3, 2],
      [45, 50],
    ],
  )
  assert.ok(((await api<TokenReceipt[]>(path + '/receipts'))[0].inputParts?.variables ?? 0) > 0)
  const preview = await api<Context>(path + '/context', { content: '남은 물약 {{getvar::potion}}개' })
  assert.equal(preview.messages.at(-1)?.content, '남은 물약 2개')
  assert.ok(preview.messages.some((m) => m.content === '물약 3개'))
  assert.equal(calls.length, 1)
  replies.push(null)
  assert.ok((await send(first.count, '', true)).at(-1)?.error)
  assert.deepEqual(values(await api(path)), [2, 50])
  replies.push(async () => '거절했다.\n' + eventTag(calls) + '{"events":[]}</echo-events>')
  assert.equal((await send(first.count, '', true)).at(-1)?.done, true)
  assert.match(calls.at(-1)!.messages[0].content, /potion .* = 3/)
  const second = await api(path)
  assert.deepEqual(values(second), [3, 45])
  assert.equal(second.variableResults?.[answerId].display, '물약 3개')
  const target = {
    answerId,
    inputId,
    versionId: answerId,
    expectedVersionId: second.answerVersions![answerId].id,
    baseUpdated: second.updated,
  }
  const branch = await api(path + '/branch', { ...target, count: first.count })
  assert.deepEqual(values(branch), [2, 50])
  assert.equal(branch.variableResults?.[branch.messageIds!.at(-1)!].display, '물약 2개')
  assert.deepEqual(values(await api(path)), [3, 45])
  const selected = await api(path + '/answers/' + answerId + '/select', target)
  assert.deepEqual(values(selected), [2, 50])
  assert.equal(calls.length, 3)
})

test('session events reject malformed, over-budget, quoted and truncated suggestions atomically', async (t) => {
  const { api, path, initial, replies, send, calls } = await variableRoom(t)
  const room = await api(path)
  const secondRule = {
    ...sessionConfig.rules[0],
    id: 'another',
    event: '물약을 소비했다',
    effects: [{ variableId: 'p', delta: -1 }],
  }
  await api(path + '/prefs', {
    title: room.title,
    baseUpdated: room.updated,
    prefs: {
      ...room.prefs,
      sessionVariables: { ...sessionConfig, rules: [...sessionConfig.rules, secondRule] },
    },
  })
  const ok = '{"events":["R1"]}</echo-events>'
  const cases: [string, string, string?][] = [
    ['보통 본문', 'missing'],
    ['일부\n<echo-even', 'invalid'],
    ['끊김\n<ec', 'invalid'],
    ['다름\n<echo-events id="other">' + ok, 'invalid'],
    ['중복\nTAG{"events":["R1","R1"]}</echo-events>', 'invalid'],
    ['합계\nTAG{"events":["R1","R2"]}</echo-events>', 'range'],
    ['임의 값\nTAG{"events":["R1"],"amount":3}</echo-events>', 'invalid'],
    ['일부만 유효\nTAG{"events":["R1","R9"]}</echo-events>', 'invalid'],
    ['깨진 형식\nTAG{"events":\u00a0["R1"]}</echo-events>', 'invalid'],
    ['잘림\nTAG{"events":["R1"]', 'invalid'],
    ['둘\nTAG' + ok + '\nTAG' + ok, 'invalid'],
    ['코드\n\u0060\u0060\u0060\nTAG' + ok, 'invalid'],
    ['인용\n> TAG' + ok, 'invalid'],
    ['JSX\n<Widget>\nTAG' + ok, 'invalid'],
    ['한도\nTAG' + ok, 'limit', 'length'],
    ['중단\nTAG' + ok, 'incomplete', 'content_filter'],
  ]
  let count = initial.count
  for (const [body, warning, finish] of cases) {
    replies.push(async () => {
      const text = body.replaceAll('TAG', eventTag(calls))
      return finish ? { text, finish } : text
    })
    const events = await send(count, '전달')
    assert.equal(events.at(-1)?.done, true, JSON.stringify(events.at(-1)))
    const after = await api(path)
    count = after.count
    const result = after.variableResults![after.messageIds!.at(-1)!]
    assert.equal(result.warning, warning, body)
    assert.equal(result.display, '물약 3개')
    assert.deepEqual(result.changes, [])
    assert.deepEqual(
      after.prefs.sessionVariables!.variables.map((v) => v.value),
      [3, 45],
    )
    assert.doesNotMatch(events.map((e) => e.delta).join(''), /echo-e/)
    assert.equal(after.messages.at(-1)?.content, events.map((e) => e.delta).join(''))
  }
  assert.equal(calls.length, cases.length)
})

test('automatic memory failure preserves the new answer and its variable and receipt version', async (t) => {
  const { api, send, replies, calls, room, path } = await variableRoom(t)
  await api(path + '/prefs', {
    title: room.title,
    baseUpdated: room.updated,
    prefs: { ...room.prefs, memoryInterval: 1 },
  })
  replies.push(async () => '수락\n' + eventTag(calls) + '{"events":["R1"]}</echo-events>', 'not JSON')
  const events = await send(room.count, '하나를 건넨다')
  assert.ok(events.some((e) => e.warning) && events.at(-1)?.done)
  const saved = await api(path)
  const id = saved.messageIds!.at(-1)!
  assert.deepEqual(
    saved.prefs.sessionVariables!.variables.map((v) => v.value),
    [2, 50],
  )
  assert.equal(saved.variableResults?.[id].display, '물약 2개')
  const [memory, answer] = await api<RoomReceipt[]>(path + '/receipts')
  assert.equal(memory.failed, true)
  assert.equal(memory.kind, 'memory')
  assert.equal(answer.messageId, id)
  assert.equal(answer.answerVersionId, id)
  assert.equal(answer.batchId, memory.batchId)
})

test('a rejected receipt rolls back the pending candidate, answer and variables but retains one charge', async (t) => {
  const { api, db, request, send, initial, path, replies, calls, reports } = await variableRoom(t)
  const accept = async () => '수락\n' + eventTag(calls) + '{"events":["R1"]}</echo-events>'
  replies.push(accept, async () => '거절\n' + eventTag(calls) + '{"events":[]}</echo-events>')
  await send(initial.count, '건넨다')
  await send(initial.count + 2, '', true)
  const before = await api(path)
  const answerId = before.messageIds!.at(-1)!
  const previous = await api<RoomReceipt[]>(path + '/receipts')
  const jobId = randomUUID()
  const next = {
    count: before.count,
    baseUpdated: before.updated,
    retry: false,
    content: '하나 더 건넨다',
    jobId,
    answerSelection: {
      answerId,
      versionId: answerId,
      inputId: before.messageIds!.at(-2)!,
      expectedVersionId: before.answerVersions![answerId].id,
    },
  }
  // Simulate a storage failure after a billed response. Leave the separate failure ledger writable.
  db.db.exec(`CREATE TEMP TRIGGER refuse_success_receipt BEFORE INSERT ON token_receipts
    WHEN json_extract(new.body, '$.failed') IS NOT 1
    BEGIN SELECT RAISE(ABORT, 'fixture receipt failure'); END`)
  replies.push(accept)
  reports.push({ prompt_tokens: 817, completion_tokens: 29 })
  const response = await request(path + '/send', next)
  assert.match(await response.text(), /"error":/)
  assert.deepEqual(await api('jobs?roomId=' + before.id + '&jobId=' + jobId), { status: 'failed' })
  assert.deepEqual(await api(path), before)
  const [failed, ...prior] = await api<RoomReceipt[]>(path + '/receipts')
  assert.deepEqual(prior, previous)
  assert.equal(failed.failed, true)
  assert.equal(failed.usage.output, 29)
  assert.equal(failed.messageId, undefined)
  assert.equal(failed.answerVersionId, undefined)
  db.db.exec('DROP TRIGGER refuse_success_receipt')
  replies.push(accept)
  const retry = await request(path + '/send', { ...next, jobId: randomUUID() })
  assert.match(await retry.text(), /"done":true/)
  const saved = await api(path)
  assert.deepEqual(
    saved.prefs.sessionVariables!.variables.map((v) => v.value),
    [1, 55],
  )
  assert.equal(saved.count, before.count + 2)
  const [receipt] = await api<RoomReceipt[]>(path + '/receipts')
  assert.equal(receipt.messageId, saved.messageIds!.at(-1))
  assert.equal(receipt.answerVersionId, receipt.messageId)
})

test('session variables use the selected result for lore and commit once after a cancelled request', async (t) => {
  const lore = [
    {
      id: 'request',
      title: '유나의 부탁',
      enabled: true,
      always: false,
      keywords: ['special-key'],
      content: '비밀 부탁 내용',
    },
  ]
  const story = { ...seeds[0], lore }
  const { api, request, send, path, initial, replies, calls, reports } = await setup(t, [story])
  const config = {
    ...sessionConfig,
    links: [{ loreId: 'request', mode: 'add', conditions: [{ variableId: 'a', op: 'gte', value: 50 }] }],
  }
  await api(path + '/prefs', {
    title: initial.title,
    baseUpdated: initial.updated,
    prefs: {
      ...initial.prefs,
      labs: { sessionVariables: true },
      sessionVariables: config,
      memoryInterval: 0,
    },
  })
  const accepted = async () => '수락\n' + eventTag(calls) + '{"events":["R1"]}</echo-events>'
  replies.push(accepted, async () => '거절\n' + eventTag(calls) + '{"events":[]}</echo-events>')
  await send(initial.count, '건넨다')
  assert.doesNotMatch(calls[0].messages[0].content, /비밀 부탁 내용/)
  await send(initial.count + 2, '', true)
  const room = await api(path)
  const answerId = room.messageIds!.at(-1)!
  const next = {
    count: room.count,
    baseUpdated: room.updated,
    retry: false,
    content: '{{getvar::potion}}개',
    answerSelection: {
      answerId,
      inputId: room.messageIds!.at(-2)!,
      expectedVersionId: room.answerVersions![answerId].id,
      versionId: answerId,
    },
  }
  const preview = await api<Context>(path + '/context', next)
  assert.equal(preview.messages.at(-1)?.content, '2개')
  assert.match(preview.system, /비밀 부탁 내용/)
  assert.equal(preview.loreReport?.included[0].trigger, 'session')
  assert.deepEqual(await api(path), room)
  const model = new EventEmitter()
  const started = once(model, 'started')
  replies.push(async () => {
    model.emit('started')
    await once(model, 'finish')
    return accepted()
  })
  const jobId = randomUUID()
  const pending = request(path + '/send', { ...next, jobId })
  await started
  try {
    const edit = await request(path + '/prefs', {
      title: room.title,
      baseUpdated: room.updated,
      prefs: { ...room.prefs, sessionVariables: { ...config, outputTemplate: '변경' } },
    })
    assert.equal(edit.status, 409)
  } finally {
    await api(path + '/stop', { jobId })
    model.emit('finish')
  }
  assert.match(await (await pending).text(), /"error":/)
  assert.deepEqual(await api(path), room)
  replies.push(accepted)
  reports.push({ prompt_tokens: 901, completion_tokens: 123 })
  assert.match(await (await request(path + '/send', next)).text(), /"done":true/)
  const saved = await api(path)
  assert.deepEqual(
    saved.prefs.sessionVariables!.variables.map((v) => v.value),
    [1, 55],
  )
  const [receipt] = await api<TokenReceipt[]>(path + '/receipts')
  assert.equal(receipt.usage.output, 123)
  assert.equal(receipt.loreReport?.included[0].trigger, 'session')
  assert.doesNotMatch(JSON.stringify(receipt), /비밀 부탁 내용|echo-events|물약|호감도/)
  assert.deepEqual((await api<Library>('library')).bots.find((b) => b.id === initial.botId)!.lore, lore)
})

test('session variable slots preserve JSX children and reject empty expanded messages before sending', async (t) => {
  const { path, api, request, initial, calls } = await variableRoom(t)
  const room = await api(path)
  const config = {
    ...sessionConfig,
    rules: [],
    variables: [
      ...sessionConfig.variables,
      { id: 'blank', key: 'blank', label: '공백', kind: 'text', value: '', initial: '' },
    ],
  }
  await api(path + '/prefs', {
    title: room.title,
    baseUpdated: room.updated,
    prefs: { ...room.prefs, sessionVariables: config },
  })
  const tag = '<Widget name="{{getvar::potion}}"><Badge>{{getvar::potion}}</Badge></Widget>'
  const preview = await api<Context>(path + '/context', { content: tag + ' {{getvar::potion}}' })
  assert.equal(preview.messages.at(-1)?.content, tag + ' 3')
  assert.doesNotMatch(preview.system, /echo-events/)
  const empty = await request(path + '/send', {
    count: initial.count,
    content: '{{getvar::blank}}',
    retry: false,
  })
  assert.equal(empty.status, 400)
  assert.equal(calls.length, 0)
})

for (const { id } of roomLabs) {
  test(`room override for ${id} is isolated and can return to the global choice`, async (t) => {
    const { api, path, initial } = await setup(t)
    const other = await api('bots/' + initial.botId + '/rooms', {})
    const { settings } = await api<Library>('library')
    const save = (labs?: Room['prefs']['labs']) =>
      api(path + '/prefs', { title: initial.title, prefs: { ...initial.prefs, labs } })
    const original = labEnabled(settings, id)
    await save({ [id]: !original })
    assert.equal(labEnabled(settings, id, (await api(path)).prefs), !original)
    assert.equal(labEnabled(settings, id, (await api('rooms/' + other.id)).prefs), original)
    assert.equal(labEnabled(settings, id, (await save()).prefs), !original)
    assert.equal((await save({ [id]: null })).prefs.labs, undefined)
    const updated = await api<Library>('settings', { ...settings, labs: { [id]: !original } })
    assert.equal(labEnabled(updated.settings, id, (await api(path)).prefs), !original)
  })
}

test('the namesake lab is opt-in and switches both prompts without rewriting existing records', async (t) => {
  const story = namesakeStory()
  const { api, path, initial, request } = await setup(t, [story])
  const { settings, bots } = await api<Library>('library')
  const labels = [...characterLabels(story.characters, initial.prefs.userName).values()]
  const snapshot = await api(path + '/memory', {
    processed: 0,
    memory: { ...initial.memory, summary: labels[0] + '의 편지' },
  })
  const verify = async (enabled: boolean) => {
    const library = await api<Library>('library')
    assert.equal(library.settings.labs?.namesakes, enabled)
    assert.ok(!('distinguishNamesakes' in library.settings))
    assert.deepEqual(library.bots, bots)
    const preview = await api<Context>(path + '/context', { content: '해솔의 편지는?' })
    const recording = await api<MemoryContext>(path + '/memory-context')
    const json = JSON.parse(recording.messages[0].content)
    assert.equal(preview.system.includes('인물 구분 표시'), enabled)
    assert.equal(preview.system.includes('함께 자람'), enabled)
    assert.equal(recording.system.includes('동명이인'), enabled)
    assert.equal('namesakes' in json, enabled)
    for (const label of labels) {
      assert.equal(preview.system.includes(label), enabled)
      assert.equal(json.participants.includes(label), enabled)
    }
    assert.equal(json.previousSummary, (enabled ? labels[0] : '해솔') + '의 편지')
    assert.equal(json.previousRelations.length, enabled ? 1 : 0)
    assert.deepEqual(await api(path), snapshot)
  }
  await verify(false)
  for (const invalid of [
    { distinguishNamesakes: 'false' },
    { labs: { namesakes: 'true' } },
    { labs: { namesakes: 1 } },
    { labs: { namesakes: true, unknownExperiment: true } },
  ]) {
    assert.equal((await request('settings', { ...settings, ...invalid })).status, 400)
  }
  await verify(false)
  await api('settings', { ...settings, labs: { namesakes: true } })
  await verify(true)
  // An older client saving unrelated preferences must not reset an omitted switch.
  const { labs, ...legacy } = settings
  await api('settings', legacy)
  await verify(true)
  await api('settings', { ...settings, labs: {} })
  await verify(true)
  await api('settings', { ...legacy, distinguishNamesakes: false })
  await verify(false)
  await api('settings', { ...legacy, distinguishNamesakes: true })
  await verify(true)
  await api('settings', { ...legacy, distinguishNamesakes: true, labs: { namesakes: false } })
  await verify(false)
})

test('a lab change during generation takes effect after the current answer and its memory update', async (t) => {
  const story = namesakeStory()
  const { api, path, initial, send, replies, calls, request } = await setup(t, [story])
  const { settings } = await api<Library>('library')
  await api('settings', { ...settings, labs: { namesakes: true } })
  const [first] = story.characters
  const label = characterLabels(story.characters, initial.prefs.userName).get(first.id)!
  const content = label + '에게 편지를 맡긴다.'
  const preview = await api<Context>(path + '/context', { content })
  const record = (change: string) =>
    JSON.stringify({
      chunks: [
        {
          turn: 1,
          summary: '편지를 맡겼다.',
          characters: [label],
          keywords: ['편지'],
          facts: [],
          relations: [{ from: label, to: initial.prefs.userName, label: change, detail: '' }],
        },
      ],
    })
  replies.push(
    async () => {
      // Change settings after the mock chat model gets the prompt but before returning its answer.
      const response = await request('settings', { ...settings, labs: { namesakes: false } })
      await response.text()
      return '편지를 보관할게.'
    },
    record('동료'),
    '편지를 돌려줄게.',
    record('잘못된 변경'),
  )
  assert.ok((await send(initial.count, content)).at(-1)?.done)
  assert.equal((await api<Library>('library')).settings.labs?.namesakes, false)
  assert.deepEqual(calls[0].messages, [{ role: 'system', content: preview.system }, ...preview.messages])
  assert.match(calls[0].messages[0].content, /인물 구분 표시/)
  assert.ok(JSON.parse(calls[1].messages[1].content).participants.includes(label))
  const firstTurn = await api(path)
  assert.ok(firstTurn.memory.relations.some((r) => r.fromId === first.id && r.label === '동료'))

  assert.ok((await send(firstTurn.count, '편지를 돌려받는다.')).at(-1)?.done)
  assert.doesNotMatch(calls[2].messages[0].content, /인물 구분 표시/)
  assert.ok(!JSON.parse(calls[3].messages[1].content).participants.includes(label))
  const secondTurn = await api(path)
  assert.deepEqual(secondTurn.memory.relations, firstTurn.memory.relations)
  assert.equal(secondTurn.chunks?.[1].source, 'model')
})

test('namesakes in works and rooms retain independent relationships through changes and branching', async (t) => {
  const { api, request, initial } = await setup(t)
  const bot = (await api<Library>('library')).bots.find((b) => b.id === initial.botId)!
  const [a, b] = bot.characters.map((person) => ({ ...person, name: '새봄' }))
  const story = {
    ...bot,
    characters: [a, b],
    initialRelations: [{ fromId: a.id, toId: b.id, label: '친구', detail: '동창' }],
  }
  await api<Library>('bots', story)
  const room = await api('bots/' + bot.id + '/rooms', {})
  const path = 'rooms/' + room.id
  const [pair] = room.memory.relations
  assert.deepEqual([pair.from, pair.to, pair.fromId, pair.toId], [a.name, b.name, a.id, b.id])
  const guest = {
    ...a,
    id: randomUUID(),
    portable: true,
    actorSource: { id: randomUUID(), version: 1 },
  }
  const patch = { baseUpdated: room.updated, guestCharacters: [guest], guestImages: [] }
  await api(path + '/guests', patch)
  const us = [a, b, guest].map((c) => ({
    id: randomUUID(),
    from: room.prefs.userName,
    to: c.name,
    toId: c.id,
    label: '동료',
    detail: '',
  }))
  const snapshot = (relations: Memory['relations']) => ({
    processed: 0,
    memory: { ...room.memory, relations },
  })
  const saved = await api(path + '/memory', snapshot([pair, ...us]))
  for (const invalid of [
    [{ ...us[0], toId: undefined }],
    [{ ...us[0], toId: 'missing' }],
    [{ ...us[0], to: '다른 이름' }],
    [{ ...pair, fromId: pair.toId }],
    [us[0], { ...us[0], id: randomUUID() }],
  ]) {
    assert.equal((await request(path + '/memory', snapshot(invalid))).status, 400)
  }
  assert.deepEqual((await api(path)).memory, saved.memory)
  // The visible name stays identical, so the history must also compare IDs.
  const switched = { ...pair, toId: guest.id }
  const changed = await api(path + '/memory', snapshot([switched, ...us]))
  const [event] = await api<RelationEvent[]>(path + '/relations')
  assert.deepEqual([event.previous?.toId, event.current?.toId], [b.id, guest.id])
  const branch = await api(path + '/branch', { count: room.count })
  assertBranchedMemory(branch.memory, changed.memory)
  const updated = await api(path + '/guests', { ...patch, guestCharacters: [], baseUpdated: changed.updated })
  await api('bots', { ...story, characters: [{ ...a, name: '가을' }, b] })
  await api(path + '/memory', snapshot([]))
  const restored = await api(path + '/memory', snapshot(updated.memory.relations))
  assert.deepEqual(restored.memory, changed.memory)
})

test('character activation validates image links and keeps the work title in the opening', async (t) => {
  const { api, request, initial } = await setup(t)
  const source = (await api<Library>('library')).bots.find((b) => b.id === initial.botId)!
  const lead = { id: 'guide', name: '연', description: '안내자', avatar: '' }
  const guest = {
    id: 'guest',
    name: '노아',
    description: '항해사',
    avatar: '',
    enabled: true,
    always: false,
    keywords: ['선장'],
    scanTurns: 2,
    includeOpening: false,
  }
  const story = {
    ...source,
    prompt: '{{char}}의 이야기',
    greeting: '{{char}}, 선장이 왔어.',
    lore: [],
    components: [],
    characters: [{ ...lead, id: 'off', name: '유나', enabled: false }, lead, guest],
    images: [
      { id: 'portrait', url: source.cover, name: '바다', characterId: guest.id },
      { id: 'off-pic', url: source.cover, name: '항구', characterId: 'off' },
    ],
  }
  const saved = (await api<Library>('bots', story)).bots.find((b) => b.id === story.id)!
  assert.deepEqual(saved.characters, story.characters)
  assert.deepEqual(saved.images, story.images)
  const room = await api('bots/' + story.id + '/rooms', {})
  assert.equal(room.last, source.title + ', 선장이 왔어.')
  const preview = (content: string) => api<Context>('rooms/' + room.id + '/context', { content })
  const quiet = await preview('안녕')
  assert.deepEqual(quiet.activatedCharacters, ['guide'])
  assert.doesNotMatch(quiet.system, /asset:바다|asset:항구/)
  const named = await preview('선장과 만날래')
  assert.deepEqual(named.activatedCharacters, ['guide', 'guest'])
  assert.match(named.system, /항해사.*asset:바다/s)
  assert.doesNotMatch(named.system, /asset:항구/)
  assert.deepEqual((await api('rooms/' + initial.id)).messages, initial.messages)
  for (const patch of [
    { id: lead.id },
    { scanTurns: 0 },
    { scanTurns: 21 },
    { scanTurns: 1.5 },
    { keywords: [' '] },
    { enabled: 'yes' },
  ]) {
    const characters = [...story.characters.slice(0, 2), { ...guest, ...patch }]
    assert.equal((await request('bots', { ...story, characters })).status, 400)
  }
  const images = [{ ...story.images[0], characterId: 'missing' }]
  assert.equal((await request('bots', { ...story, images })).status, 400)
})

test('room cast switches affect both prompts and generated relations without editing other rooms or the work', async (t) => {
  const { api, request, path, initial, send, replies, calls } = await setup(t)
  const story = (await api<Library>('library')).bots.find((b) => b.id === initial.botId)!
  const [lead, guest] = story.characters
  const ids = [lead.id, guest.id]
  const cast = story.characters.map((c) => ({ ...c, group: '방송국' }))
  const updated = await api<Library>('bots', {
    ...story,
    characters: cast,
    prompt: '진행자는 {{char}}',
    images: [{ id: 'desk', url: story.cover, name: '진행석', characterId: lead.id }],
  })
  assert.deepEqual(updated.bots.find((b) => b.id === story.id)?.characters, cast)
  const edge = {
    id: randomUUID(),
    from: initial.prefs.userName,
    to: lead.name,
    label: '동료',
    detail: '교대 약속',
  }
  const first = await api(path + '/memory', {
    processed: 0,
    memory: { ...initial.memory, relations: [edge] },
  })
  const change = (baseUpdated: number, ids: string[], enabled: boolean) =>
    api<{ disabledCharacterIds: string[]; updated: number }>(path + '/cast', { baseUpdated, ids, enabled })
  const preview = (p = path) => api<Context>(p + '/context', { content: '테스트' })
  const off = await change(first.updated, [lead.id], false)
  assert.deepEqual(off.disabledCharacterIds, [lead.id])
  assert.ok(off.updated > first.updated)
  const single = await preview()
  assert.ok(single.system.includes('진행자는 ' + story.title))
  assert.doesNotMatch(single.system, /교대 약속|asset:진행석/)
  assert.ok(!single.activatedCharacters.includes(lead.id))
  for (const bad of [
    { baseUpdated: first.updated, ids },
    { baseUpdated: off.updated, ids: [guest.id, 'missing'] },
    { baseUpdated: off.updated, ids: [] },
  ]) {
    assert.equal(
      (await request(path + '/cast', { ...bad, enabled: false })).status,
      bad.baseUpdated === first.updated ? 409 : 400,
    )
  }
  const allOff = await change(off.updated, ids, false)
  assert.deepEqual(allOff.disabledCharacterIds, ids)
  const saved = await api(path + '/prefs', {
    baseUpdated: allOff.updated,
    title: first.title,
    prefs: first.prefs,
  })
  assert.deepEqual(saved.prefs.disabledCharacterIds, ids)
  assert.deepEqual(saved.messages, initial.messages)
  assert.deepEqual((await preview()).activatedCharacters, [])
  const recording = await api<MemoryContext>(path + '/memory-context')
  assert.deepEqual(JSON.parse(recording.messages[0].content).participants, [first.prefs.userName])
  const second = await api('bots/' + story.id + '/rooms', {})
  assert.ok((await preview('rooms/' + second.id)).activatedCharacters.includes(lead.id))
  assert.deepEqual((await api<Library>('library')).bots.find((b) => b.id === story.id)?.characters, cast)
  replies.push(
    '확인',
    JSON.stringify({ summary: '안부', facts: [], relations: [{ ...edge, label: '변경 시도' }] }),
  )
  const events = await send(initial.count, '테스트')
  assert.ok(events.at(-1)?.done && !events.some((e) => e.warning))
  const data = JSON.parse(calls[1].messages[1].content)
  assert.deepEqual(data.participants, [first.prefs.userName])
  assert.deepEqual(data.previousRelations, [])
  const after = await api(path)
  assert.deepEqual(after.memory.relations, [{ ...edge, toId: lead.id }])
  const branch = await api(path + '/branch', { count: after.count })
  assert.deepEqual(branch.prefs.disabledCharacterIds, ids)
  await change(after.updated, ids, true)
  assert.deepEqual((await api(path)).prefs.disabledCharacterIds, [])
  assert.match((await preview()).system, /교대 약속.*asset:진행석/s)
  assert.deepEqual((await preview('rooms/' + branch.id)).activatedCharacters, [])
})

test('disabling a character hides linked context without losing stored relationships or rewriting history', async (t) => {
  const { api, initial, path, send, replies, calls } = await setup(t)
  const original = (await api<Library>('library')).bots.find((b) => b.id === initial.botId)!
  const guest = {
    id: 'guest',
    name: '하늬',
    avatar: '',
    description: '해양학자',
    always: false,
    keywords: ['연구원'],
  }
  const edge = {
    id: randomUUID(),
    from: initial.prefs.userName,
    to: guest.name,
    label: '동료',
    detail: '연구소에서 만났다.',
  }
  const story = {
    ...original,
    characters: [...original.characters, guest],
    images: [{ id: 'lab', url: original.cover, name: '실험실', characterId: guest.id }],
  }
  const edit = (enabled: boolean) =>
    api<Library>('bots', {
      ...story,
      characters: [...original.characters, { ...guest, enabled }],
    })
  const preview = () => api<Context>(path + '/context', { content: '연구원 소식은?' })
  await edit(true)
  await api(path + '/memory', { processed: 0, memory: { ...initial.memory, relations: [edge] } })
  assert.match((await preview()).system, /해양학자.*연구소에서 만났다.*asset:실험실/s)
  await edit(false)
  const expected = await preview()
  assert.doesNotMatch(expected.system, /해양학자|연구소에서 만났다|asset:실험실/)
  const proposed = { ...edge, label: '라이벌' }
  replies.push('별일 없어.', JSON.stringify({ summary: '안부를 물었다.', facts: [], relations: [proposed] }))
  const events = await send(initial.count, '연구원 소식은?')
  assert.ok(events.at(-1)?.done && !events.some((e) => e.warning))
  assert.deepEqual(calls[0].messages, [{ role: 'system', content: expected.system }, ...expected.messages])
  const extracted = JSON.parse(calls[1].messages[1].content)
  assert.ok(!extracted.participants.includes(guest.name))
  assert.deepEqual(extracted.previousRelations, [])
  const room = await api(path)
  assert.deepEqual(room.memory.relations, [{ ...edge, toId: guest.id }])
  assert.deepEqual(room.messages.slice(0, initial.count), initial.messages)
  await edit(true)
  const restored = await preview()
  assert.ok(restored.activatedCharacters.includes(guest.id))
  assert.match(restored.system, /해양학자.*연구소에서 만났다.*asset:실험실/s)
})

test('conditional lore sends one evaluated item, persists room choices and avoids raw macros on retry or branch', async (t) => {
  const source = '@@depth 0\n{{#when::{{getvar::route}}::is::1}}북쪽전용{{:else}}남쪽전용{{/when}}'
  const lore = [
    {
      id: 'route',
      title: '경로',
      content: '',
      enabled: true,
      always: true,
      keywords: [],
      conditional: {
        parts: [source],
        order: [[0, 0, source.length] as [number, number, number]],
        variables: [{ name: 'route', kind: 'toggle' as const, value: '0' }],
      },
    },
  ]
  const { api, path, initial, send, calls, replies } = await setup(t, [{ ...seeds[0], greeting: '', lore }])
  const { settings } = await api<Library>('library')
  await api('settings', { ...settings, interval: 0 })
  const patch = (route: string) =>
    api(path + '/prefs', {
      prefs: { ...initial.prefs, loreVariables: { route } },
      title: initial.title,
    })
  await patch('1')
  assert.equal((await api(path)).prefs.loreVariables?.route, '1')
  const preview = await api<Context>(path + '/context', { content: '출발' })
  assert.deepEqual(preview.activatedLore, ['route'])
  replies.push('걸었다', '쉬었다', '멈췄다')
  await send(initial.count, '출발')
  const copy = await api(path + '/branch', { count: initial.count + 2 })
  await patch('0')
  await send(initial.count + 2, '', true)
  await send(copy.count, '계속', false, 'rooms/' + copy.id)
  assert.equal(calls.length, 3)
  for (const [i, call] of calls.entries()) {
    const body = call.messages.map((m) => m.content).join('\n')
    assert.deepEqual(body.match(/북쪽전용|남쪽전용/g), [i === 1 ? '남쪽전용' : '북쪽전용'])
    assert.doesNotMatch(body, /@@depth|\{\{(?:#when|:else|getvar|\/when)/)
  }
  const receipts = await api<TokenReceipt[]>(path + '/receipts')
  assert.deepEqual(receipts[1].loreReport, preview.loreReport)
  assert.doesNotMatch(JSON.stringify(receipts), /북쪽전용|남쪽전용|getvar|loreVariables/)
})

test('continue is an explicit user turn, with a room-only prompt and no metadata in model messages', async (t) => {
  const { api, initial, request, path, send, calls, replies, temp } = await setup(t)
  const other = await api('bots/' + initial.botId + '/rooms', {})
  const custom = '다음 장면을 묘사한다'
  const update = (continuePrompt?: string | null) => ({
    title: initial.title,
    prefs: { ...initial.prefs, memoryInterval: 0, continuePrompt },
  })
  for (const invalid of [' ', '\n', 'a'.repeat(1001)]) {
    assert.equal((await request(path + '/prefs', update(invalid))).status, 400)
  }
  await api(path + '/prefs', update('  ' + custom + '  '))
  const saved = await api(path + '/prefs', update()) // Earlier clients omit this field.
  assert.equal(saved.prefs.continuePrompt, custom)
  assert.equal((await api('rooms/' + other.id)).prefs.continuePrompt, undefined)
  const body = {
    content: custom,
    count: initial.count,
    continuation: true,
    retry: false,
    baseUpdated: saved.updated,
  }
  for (const bad of [{ content: '' }, { content: '이어서 계속 진행한다' }, { retry: true }]) {
    assert.equal((await request(path + '/send', { ...body, ...bad })).status, 400)
  }
  const preview = await api<Context>(path + '/context', body)
  assert.equal(preview.messages.at(-1)?.content, custom)
  assert.equal(calls.length, 0)
  replies.push('문이 열렸다.', '방은 조용했다.', '계속 걸었다.')
  const result = await request(path + '/send', body)
  assert.match(await result.text(), /"done":true/)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].messages.at(-1), { role: 'user', content: custom })
  assert.equal((await request(path + '/send', body)).status, 400)
  assert.equal(calls.length, 1)
  const room = await api(path)
  assert.equal(room.count, initial.count + 2)
  assert.deepEqual(room.messages.slice(0, -2), initial.messages)
  assert.deepEqual(room.continuations, { [initial.count]: true })
  const { db } = createApp(temp)
  try {
    assert.equal(db.room(room.id).prefs.continuePrompt, custom)
    assert.deepEqual(db.room(room.id).continuations, room.continuations)
    assert.deepEqual(
      db.roomPage(room.id, room.updated, initial.count, room.count).continuations,
      room.continuations,
    )
  } finally {
    db.db.close()
  }
  const branch = await api(path + '/branch', { count: room.count })
  assert.deepEqual(branch.continuations, room.continuations)
  assert.equal((await api(path + '/prefs', update(null))).prefs.continuePrompt, undefined)
  assert.ok((await send(room.count, '', true)).at(-1)?.done)
  assert.ok((await send(room.count, custom)).at(-1)?.done)
  const next = await api(path)
  assert.equal(next.count, initial.count + 4)
  assert.deepEqual(next.continuations, room.continuations) // An identical manual message has no marker.
  const memory = await api<MemoryContext>(path + '/memory-context')
  const input = memory.messages.map((m) => m.content).join('\n')
  assert.equal(input.split(custom).length, 3)
  assert.ok(input.includes('방은 조용했다.'))
  assert.ok(input.includes('계속 걸었다.'))
  assert.ok(!input.includes('문이 열렸다.'))
  const edited = await api(path + '/edit', { pos: initial.count, content: '직접 고친 문장' })
  assert.equal(edited.continuations, undefined)
  const branched = await api('rooms/' + branch.id)
  assert.equal(branched.prefs.continuePrompt, custom)
  assert.deepEqual(branched.continuations, room.continuations)
  const deleted = await api('rooms/' + branch.id + '/delete-pair', {
    inputId: branched.messageIds!.at(-2),
    answerId: branched.messageIds!.at(-1),
    baseUpdated: branched.updated,
  })
  assert.equal(deleted.continuations, undefined)
})
