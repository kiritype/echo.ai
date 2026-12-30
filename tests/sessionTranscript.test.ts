import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer, type ViteDevServer } from 'vite'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { Bot, Room } from '../shared/types.ts'
import type { MarkupPart } from '../src/chat/export/markup.ts'

let vite: ViteDevServer
let transcript: typeof import('../src/chat/export/transcript.ts').transcript

before(async () => {
  vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  transcript = (await vite.ssrLoadModule('/src/chat/export/transcript.ts')).transcript
})
after(() => vite?.close())

// Node does not have a DOM. Substitute only the final tree walk for these
// simple fixtures, keeping Marked, widget parsing and source resolution real.
function flatMarkup(html: string): MarkupPart[] {
  const values: MarkupPart[] = []
  for (const token of html.matchAll(/<img src="([^"]*)"(?: alt="([^"]*)")?[^>]*>|<[^>]*>|([^<]+)/g)) {
    if (token[1]) values.push({ src: token[1], alt: token[2] || '' })
    if (token[3]?.trim()) values.push({ text: token[3].trim() })
  }
  return values
}

function sample(): { bot: Bot; room: Room } {
  const bot = structuredClone(seeds[0])
  const store = new Store(':memory:')
  try {
    store.saveBot(bot)
    const room = store.start(bot)
    room.title = '조용한 오후'
    room.prefs.userName = '하늬'
    room.messages = []
    room.messageIds = []
    return { bot, room }
  } finally {
    store.db.close()
  }
}

test('continue markers preserve the original prompt and pair ordering in search and export', async () => {
  const { bot, room } = sample()
  room.prefs.continuePrompt = '이후 설정'
  room.continuations = { 2: true }
  room.messages = [
    { role: 'user', content: '첫 질문' },
    { role: 'assistant', content: '이전 답변' },
    { role: 'user', content: '이어서 계속 진행한다' },
    { role: 'assistant', content: '다음 장면' },
  ]
  const { indexTurns } = await vite.ssrLoadModule('/src/chat/messages/TurnSearch.tsx')
  const turns = indexTurns(room.messages)
  assert.equal(turns[0].turn, 2)
  assert.equal(turns[0].input, room.messages[2].content)
  assert.equal(turns[0].answer, room.messages[3].content)
  const book = transcript(room, bot, flatMarkup)
  assert.deepEqual(
    book.messages.map(({ role, parts }) => [role, parts]),
    room.messages.map(({ role, content }) => [role, [{ kind: 'text', text: content }]]),
  )
})

test('only saved messages are included, without inventing a greeting before a user-first session', () => {
  const { bot, room } = sample()
  assert.deepEqual(transcript(room, bot).messages, [])
  bot.prompt = room.prefs.persona = room.prefs.note = room.memory.summary = '숨겨 둔 지침'
  room.messages.push({ role: 'user', content: '처음' }, { role: 'assistant', content: '**끝**' })
  const book = transcript(room, bot, flatMarkup)
  assert.deepEqual(book.messages, [
    { role: 'user', label: '하늬', parts: [{ kind: 'text', text: '처음' }] },
    { role: 'assistant', label: '답변', parts: [{ kind: 'text', text: '끝' }] },
  ])
  assert.equal(book.title, room.title)
  assert.equal(book.work, bot.title)
  assert.equal(book.updated, room.updated)
  assert.doesNotMatch(JSON.stringify(book), /숨겨 둔 지침/)
})

test('dot notation and widget image properties share one local source in history exports', () => {
  const { room, bot } = sample()
  bot.imagePack = crypto.randomUUID()
  bot.components = [{ id: 'scene', name: 'Asset', description: '', code: 'throw Error()' }]
  room.prefs.externalImages = false
  room.messages = [
    { role: 'assistant', content: '<img="A.B.C">' },
    { role: 'user', content: '이동' },
    { role: 'assistant', content: '<Asset src="A.B.C" />\n\n<img="A.default">' },
  ]
  const book = transcript(room, bot, flatMarkup)
  assert.deepEqual(
    [...book.sources.values()].map((s) => s.path),
    ['A.B.C', 'A.default'].map((key) => '/api/image-packs/' + bot.imagePack + '/' + key),
  )
  assert.equal(book.messages.flatMap((m) => m.parts).filter((p) => p.kind === 'image').length, 3)
})

test('turn snapshots, guest shorthand and expression fallbacks share files only when URLs match', () => {
  const { room, bot } = sample()
  const path = '로비/문.png'
  const alias = '![](/images/로비/문.png)'
  bot.assets = [{ path, url: '/uploads/new.webp' }]
  bot.images = [{ id: 'smile', name: 'C001_002_001', url: '/art/smile.webp' }]
  room.prefs.guestImages = [{ id: 'guest', name: '마을', url: '/art/guest.webp' }]
  bot.components.push({ id: 'expr', name: 'Asset', description: '', code: 'throw Error()' })
  room.messages = [
    { role: 'assistant', content: alias },
    { role: 'user', content: alias + ' {{img::마을}}' },
    { role: 'assistant', content: alias + '\n\n<Asset c="001" o="002" e="042" />\n\n{{img::마을}}' },
  ]
  room.turnAssets = { 0: [{ path, url: '/art/old.webp' }], 2: [{ path, url: '/art/new.webp' }] }
  const { messages, sources } = transcript(room, bot, flatMarkup)
  assert.equal(messages[0].role, 'opening')
  assert.equal(messages[0].label, '첫 장면')
  const files = messages.map((m) =>
    m.parts.flatMap((p) => (p.kind === 'image' ? [sources.get(p.key)?.path] : [])),
  )
  assert.deepEqual(files, [
    ['/art/old.webp'],
    [undefined, '/art/guest.webp'],
    ['/art/new.webp', '/art/smile.webp', '/art/guest.webp'],
  ])
  assert.equal(sources.size, 5)
  assert.equal([...sources.values()].filter((s) => s.reason).length, 1)
  assert.doesNotMatch(JSON.stringify(messages), /로비|uploads|\.webp/)
})

test('a malformed message has a readable fallback and never schedules a partial image request', () => {
  const { bot, room } = sample()
  room.messages = [
    { role: 'user', content: '이전' },
    {
      role: 'assistant',
      content: '첫 단락 ![](https://media.invalid/token)\n\n<Signal />\n\n오류가 난 단락',
    },
    { role: 'user', content: '다음' },
  ]
  room.messageIds = ['input', 'reply', 'next']
  const { messages, sources } = transcript(room, bot, (html) => {
    if (html.includes('오류가 난 단락')) throw Error('렌더러 오류')
    return flatMarkup(html)
  })
  assert.equal(messages.length, 3)
  assert.equal(sources.size, 0)
  const body = JSON.stringify(messages[1].parts)
  assert.match(body, /첫 단락.*오류가 난 단락/)
  assert.doesNotMatch(body, /media.invalid|token|렌더러 오류/)
  assert.deepEqual(messages[2].parts, [{ kind: 'text', text: '다음' }])
})

test('remote Markdown slots are per saved answer, never raw URLs, and respect room permissions', () => {
  const { bot, room } = sample()
  const shared = '![표지](https://media.invalid/one.webp?secret=private)'
  const reply = '39f2c9e2-9b3c-4ecb-aa28-4dafda8726e3'
  room.messageIds = ['opening', 'user', reply, 'later', 'another']
  room.messages = [
    { role: 'assistant', content: shared },
    { role: 'user', content: shared },
    {
      role: 'assistant',
      content: [
        shared,
        '<img src="https://media.invalid/raw.webp">',
        shared,
        '![기차](https://media.invalid/two.avif)',
      ].join('\n\n'),
    },
    { role: 'user', content: '계속' },
    { role: 'assistant', content: shared },
  ]
  const { messages, sources } = transcript(room, bot, flatMarkup)
  const refs = messages.map(({ parts }) =>
    parts.flatMap((p) => (p.kind === 'image' ? [sources.get(p.key)?.path] : [])),
  )
  const prefix = '/api/reply-images/' + reply + '/'
  assert.deepEqual(refs, [
    [undefined],
    [undefined],
    [prefix + '0', undefined, prefix + '0', prefix + '2'],
    [],
    [prefix + '0'],
  ])
  assert.equal([...sources.values()].filter((s) => s.path).length, 2)
  assert.doesNotMatch(JSON.stringify([messages, [...sources]]), /private|media.invalid/)
  room.prefs.showMessageImages = false
  assert.deepEqual(transcript(room, bot, flatMarkup).sources, sources)
  room.prefs.externalImages = false
  const disabled = transcript(room, bot, flatMarkup)
  assert.ok([...disabled.sources.values()].every((s) => s.external && s.reason && !s.path))
})

test('books display the current persona and work name, preserving literal code and the stored text', () => {
  const { room, bot } = sample()
  const input = '{{USER}}와 {{char}}'
  room.messages = [
    { role: 'user', content: input },
    { role: 'assistant', content: '{{char}}에서 온 {{user}}\n\n`{{user}}`' },
  ]
  const { messages } = transcript(room, bot, flatMarkup)
  assert.deepEqual(messages[0].parts, [{ kind: 'text', text: '하늬와 자정의 주파수' }])
  assert.deepEqual(messages[1].parts, [
    { kind: 'text', text: '자정의 주파수에서 온 하늬' },
    { kind: 'text', text: '{{user}}' },
  ])
  assert.equal(room.messages[0].content, input)
})

test('book openings keep the original name as text even if it resembles a widget or an image', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = { ...seeds[0], greeting: '{{user}}' }
  const userName = '**이름** {{char}} {{img::그림}}'
  store.saveBot(bot)
  store.saveSettings({ ...store.settings, userName })
  const room = store.start(bot)
  room.prefs.userName = '새 이름'
  const book = transcript(room, { ...bot, title: '새 제목' }, flatMarkup)
  assert.deepEqual(book.messages[0].parts, [{ kind: 'text', text: userName }])
  assert.equal(book.sources.size, 0)
})

test('static widgets expose readable state without running arbitrary component code or expressions', () => {
  const { room, bot } = sample()
  bot.images.push({ id: 'plaza', name: 'bg_002', url: '/uploads/plaza.avif' })
  bot.components.push({
    id: 'state',
    name: 'Status',
    description: '',
    code: 'function Status() { throw Error("비공개 코드") }',
  })
  room.messages.push({
    role: 'assistant',
    content: [
      '<Signal place="공원" />',
      '<Status data=\'{"위치":"광장","열쇠":0,"단서":["손수건"],"image":"/bg/002.avif"}\' />',
      '<Status value={danger()} />',
    ].join('\n\n'),
  })
  const { messages, sources } = transcript(room, bot, flatMarkup)
  const result = JSON.stringify(messages)
  for (const value of ['공원', '상태창', '광장', '열쇠 · 0', '손수건', '표시할 수 없는 JSX'])
    assert.ok(result.includes(value), value)
  assert.doesNotMatch(result, /비공개 코드|danger/)
  assert.deepEqual([...sources.values()], [{ path: '/uploads/plaza.avif' }])
})
