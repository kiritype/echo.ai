import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, get, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { json } from 'node:stream/consumers'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { createApp } from '../server/app.ts'
import { seedIds, seeds } from '../server/seeds.ts'
import type { Context, Library, Memory, MemoryContext, PromptSource, RelationEvent, Room } from '../shared.ts'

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
  assert.equal(saved.settings.contextSize, 6000)
  await write(JSON.stringify([{ ...seeds[0], prompt: '가'.repeat(8000) }]))
  assert.deepEqual(open(), saved)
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

test('an imported library sizes chat once for its largest mandatory prompt and respects later edits', async (t) => {
  const { write, open } = await localLibrary(t)
  const large = { ...seeds[0], prompt: '가'.repeat(7000) }
  await write(JSON.stringify([seeds[1], large]))
  const saved = open()
  assert.equal(saved.settings.contextSize, 16384)
  assert.equal(saved.settings.memorySize, 4096)
  assert.equal(open().settings.contextSize, 16384)
  open((db) => db.saveSettings({ ...db.settings, contextSize: 3072 }))
  assert.equal(open().settings.contextSize, 3072)
})

test('new chat budgets skip optional profiles, include mandatory ones and respect the maximum', async (t) => {
  for (const [always, expected] of [
    [false, 6000],
    [true, 131072],
  ] as const) {
    const { write, open } = await localLibrary(t)
    const characters = seeds[0].characters.map((c) => ({ ...c, always, description: '나'.repeat(100000) }))
    await write(JSON.stringify([{ ...seeds[0], prompt: '가'.repeat(5000), characters }]))
    assert.equal(open().settings.contextSize, expected)
  }
})

async function setup(t: TestContext, stories = seeds) {
  const parent = resolve(tmpdir())
  const temp = await mkdtemp(join(parent, 'echo-api-'))
  await writeFile(join(temp, 'initial-library.json'), JSON.stringify(stories))
  const { app, db } = createApp(temp)
  const server = createServer(app)
  const calls: Call[] = []
  const replies: (string | null)[] = []
  const model = createServer(async (req, res) => {
    if (req.url !== '/v1/chat/completions' || !replies.length) return res.writeHead(404).end()
    calls.push((await json(req)) as Call)
    const text = replies.shift()
    const chunk = (content: string) =>
      'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n'
    res.setHeader('Content-Type', 'text/event-stream')
    if (text == null) return res.end(chunk('미완성')) // EOF without [DONE]
    res.write(chunk(text.slice(0, 1)))
    res.end(chunk(text.slice(1)) + 'data: [DONE]\n\n')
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
  async function send(count: number, content: string, retry = false, roomPath = path): Promise<Event[]> {
    const response = await request(roomPath + '/send', { count, content, retry })
    assert.match(response.headers.get('content-type') ?? '', /application\/x-ndjson/)
    return (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  }
  return { base, api, request, initial, path, send, replies, calls }
}

test('a first chat with a long imported prompt has room for the opening and a user message', async (t) => {
  const prompt = '가'.repeat(7000)
  const { api, path } = await setup(t, [{ ...seeds[0], prompt }])
  const draft = '나'.repeat(4096)
  const preview = await api<Context>(path + '/context', { content: draft })
  assert.ok(preview.system.includes(prompt))
  assert.match(preview.system, /\[첫 대사\]/)
  assert.deepEqual(preview.messages, [{ role: 'user', content: draft }])
  assert.ok(preview.estimatedTokens <= 16384)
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
  assert.ok(preview.system.startsWith('공통 지침 여행자와 이루나\n\n몰입감 있는'))
  assert.match(preview.system, /\[사칭 방지\] 여행자 역할은 사용자 전용/)
  assert.doesNotMatch(preview.system, /약속을 500자|신뢰를 얻은 근거|이전 기록과 첫 대사/)
  replies.push('어서 와', '{"summary":"인사를 나눴다.","facts":[],"relations":[]}')
  await send(initial.count, '안녕')
  assert.equal(calls[0].messages[0].content, preview.system)
  const recording = await api<MemoryContext>(path + '/memory-context')
  assert.equal(recording.consumed, 3)
  assert.equal(calls.length, 1)
  assert.match(recording.system, /^여행자의 약속을 500자 내로 요약.\n이루나가 신뢰를 얻은 근거만 기록./)
  assert.doesNotMatch(recording.system, /공통 지침|몰입감 있는|\[누적 줄거리\]|\[관계 기록\]|사칭 방지/)
  await api(path + '/summarize', {})
  assert.equal(
    (await request(path + '/memory', { memory: initial.memory, processed: 0, baseUpdated: initial.updated }))
      .status,
    400,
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

test('global chat and memory model changes reach every existing room while sampling stays local', async (t) => {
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
    for (const room of [edited, other]) {
      replies.push('응답', '{"summary":"새 장면"}')
      const roomPath = 'rooms/' + room.id
      const { count } = await api(roomPath)
      const events = await send(count, '인사', false, roomPath)
      assert.ok(events.at(-1)?.done && !events.some((e) => e.warning))
      const [chat, summary] = calls.slice(-2)
      assert.equal(chat.model, writer)
      assert.equal(chat.temperature, room.prefs.temperature)
      assert.equal(chat.max_tokens, room.prefs.maxTokens)
      assert.equal(summary.model, reader)
    }
  }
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
  const { api, initial, path, send, replies, calls } = await setup(t)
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
  const preview = await api<Context>(path + '/context', { content: '반지' })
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
  assertBranchedMemory(branch.memory, first.memory)
  assert.deepEqual(branch.prefs, prefs)
  const edited = await api(path + '/edit', { pos: 1, content: '달라진 질문' })
  assert.equal(edited.processed, 0)
  assert.equal(edited.messages[1].content, '달라진 질문')
  assert.deepEqual((await api(path + '/branch', { count: 3 })).memory, initial.memory)
  assert.deepEqual((await api('rooms/' + branch.id)).messages, first.messages)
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
  const roomRelation = '개별 관계 · 이루나'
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
  assert.deepEqual(night.messages, [{ role: 'assistant', content: '**이루나** | "하늘, 잘 들려?"' }])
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
  assert.deepEqual((await api(path)).memory, memory)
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

test('character activation validates image links, resolves the enabled lead and survives room creation', async (t) => {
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
  assert.equal(room.last, '연, 선장이 왔어.')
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
    { name: '  유나  ' },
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
  assert.ok(single.system.includes('진행자는 ' + guest.name))
  assert.doesNotMatch(single.system, /교대 약속|asset:진행석/)
  assert.ok(!single.activatedCharacters.includes(lead.id))
  for (const bad of [
    { baseUpdated: first.updated, ids },
    { baseUpdated: off.updated, ids: [guest.id, 'missing'] },
    { baseUpdated: off.updated, ids: [] },
  ]) {
    assert.equal((await request(path + '/cast', { ...bad, enabled: false })).status, 400)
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
  assert.deepEqual(after.memory.relations, [edge])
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
  assert.deepEqual(room.memory.relations, [edge])
  assert.deepEqual(room.messages.slice(0, initial.count), initial.messages)
  await edit(true)
  const restored = await preview()
  assert.ok(restored.activatedCharacters.includes(guest.id))
  assert.match(restored.system, /해양학자.*연구소에서 만났다.*asset:실험실/s)
})
