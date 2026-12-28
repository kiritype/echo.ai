import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { Store } from '../server/storage/store.ts'
import { seeds } from '../server/storage/seeds.ts'
import { transcriptSearch } from '../server/chat/transcriptSearch.ts'
import type { SearchCursor, SearchHit } from '../shared/chat/transcriptSearch.ts'
import { indexRecent } from '../shared/chat/transcriptPage.ts'
import { isRoom, messageRange, messageRoute, readTarget } from '../src/chat/messages/messageLink.ts'
import type { TokenReceipt } from '../shared/chat/tokenReceipt.ts'
import type { Turn } from '../shared/types.ts'

function setup(t: TestContext) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = {
    ...seeds[0],
    greeting: 'Hello {{user}}',
    title: '夜汽車',
    characters: [],
  }
  store.saveBot(bot)
  const room = store.start(bot)
  const search = (query: string) => {
    let cursor: SearchCursor | undefined
    const hits: SearchHit[] = []
    do {
      const page = transcriptSearch(store.db, { query, cursor, limit: 3 })
      hits.push(...page.hits)
      cursor = page.cursor
    } while (cursor)
    return hits
  }
  return { store, bot, room, search }
}
function pair(input: string, answer: string): Turn[] {
  return [
    { role: 'user', content: input },
    { role: 'assistant', content: answer },
  ]
}
const receipt: TokenReceipt = {
  kind: 'chat',
  position: 2,
  at: 1700000000000,
  provider: 'custom',
  model: 'test',
  maxTokens: 512,
  estimatedInput: 10,
  usage: { input: 10, output: 10 },
}

test('all chats search spans pages and branches but never exports full transcripts, settings or memory', (t) => {
  const { store, room, bot, search } = setup(t)
  store.savePrefs(room, room.title, {
    ...room.prefs,
    userName: '민서',
    note: 'private-note',
  })
  store.replaceAfter(room.id, 1, [
    ...pair('one', 'x'.repeat(300) + ' UNIQUE-ko 한글 {{user}} {{char}} ' + 'y'.repeat(500)),
    ...Array.from({ length: 520 }, (_, i) => pair('question ' + i, 'response ' + i)).flat(),
    ...pair('END-query', 'other'),
  ])
  const current = store.room(room.id)
  store.saveMemory(
    current,
    {
      memory: { summary: 'private-summary', facts: [], relations: [] },
      processed: 3,
    },
    'summary',
  )
  assert.equal(search('private-note').length, 0)
  assert.equal(search('private-summary').length, 0)
  assert.equal(search('Hello ' + room.prefs.userName)[0].turn, 0)
  assert.equal(search('Hello 민서').length, 0)
  const [hit] = search('unique-ko 민서 夜汽車')
  assert.equal(hit.position, 2)
  assert.equal(hit.turn, 1)
  assert.equal(hit.role, 'assistant')
  assert.ok(hit.excerpt.length < 120)
  assert.match(hit.excerpt, /민서 夜汽車/)
  assert.doesNotMatch(JSON.stringify(hit), /x{160}|y{160}|private-/)
  assert.equal(search('END-query')[0].turn, 522)
  assert.equal(search('question').length, 520)
  const branch = store.create(bot, store.room(room.id), 3)
  assert.deepEqual(new Set(search('한글').map((h) => h.roomId)), new Set([room.id, branch.id]))
  const reading = indexRecent(store.recentRoom(room.id))
  assert.ok(reading.partial)
  const range = messageRange(reading, hit.position)
  assert.equal(range.start, 0)
  assert.ok(range.end <= 41)
  assert.throws(() => transcriptSearch(store.db, { query: ' ' }))
  assert.throws(() => transcriptSearch(store.db, { query: 'test', limit: 99 }))
})

test('a room changed between pages expires the cursor instead of replaying earlier hits', (t) => {
  const { store, room } = setup(t)
  store.replaceAfter(room.id, 1, Array.from({ length: 25 }, (_, i) => pair('needle ' + i, 'reply')).flat())
  const search = (cursor?: SearchCursor) => transcriptSearch(store.db, { query: 'needle', cursor })
  const first = search()
  assert.ok(first.cursor)
  const current = store.room(room.id)
  store.savePrefs(current, current.title, {
    ...current.prefs,
    note: 'updated note',
  })
  assert.deepEqual(search(first.cursor), { hits: [], expired: true })
  assert.equal(search().hits[0].messageId, first.hits[0].messageId)
})

test('deep links require both message identity and room revision, even if a retry reuses the same position', async (t) => {
  const { store, room, search } = setup(t)
  store.replaceAfter(room.id, 1, pair('input', 'first reply'))
  const current = store.room(room.id)
  const [hit] = search('first')
  const link = messageRoute(hit)
  assert.ok(isRoom(link))
  assert.ok(!isRoom(link + '/extra'))
  assert.doesNotMatch(link, /first|reply/)
  const signal = new AbortController().signal
  assert.equal(await readTarget(current, link, signal), current)
  const memory = 'chat/' + room.id + '/memory-output'
  assert.ok(isRoom(memory))
  assert.equal(await readTarget(current, memory, signal), current)
  await assert.rejects(readTarget(current, messageRoute({ ...hit, position: 0 }), signal))
  store.replaceAnswer(current, { role: 'assistant', content: 'new reply' }, {})
  const next = store.room(room.id)
  assert.equal(next.messageIds![2], hit.messageId)
  await assert.rejects(readTarget(next, link, signal))
  assert.equal(search('first').length, 0)
  assert.equal(search('new reply').length, 1)
  store.deletePair(next, next.messageIds![1], next.messageIds![2])
  assert.equal(search('new reply').length, 0)
  await assert.rejects(readTarget(store.room(room.id), link, signal))
})

test('only committed generations become unread and stale acknowledgements cannot clear a retry', (t) => {
  const { store, room } = setup(t)
  store.replaceAfter(room.id, 1, pair('input', 'existing'))
  const read = () => store.room(room.id)
  assert.equal(read().unreadVersion, null)
  store.saveReceipt(room.id, { ...receipt, failed: true })
  store.saveReceipt(room.id, { ...receipt, kind: 'memory' })
  assert.equal(read().unreadVersion, null)
  store.saveReceipt(room.id, receipt)
  const first = read()
  assert.equal(first.unreadVersion, first.messageIds![2])
  assert.equal(store.library().rooms.find((r) => r.id === first.id)?.unreadVersion, first.unreadVersion)
  store.transaction(() => {
    store.replaceAnswer(first, { role: 'assistant', content: 'retry' }, {})
    store.saveReceipt(room.id, { ...receipt, kind: 'retry' })
  })
  const second = read()
  assert.ok(second.unreadVersion)
  assert.notEqual(second.unreadVersion, first.unreadVersion)
  assert.equal(store.markRead(room.id, first.unreadVersion!), false)
  store.savePrefs(second, 'renamed', second.prefs)
  const before = read()
  assert.equal(before.unreadVersion, second.unreadVersion)
  assert.equal(store.markRead(room.id, second.unreadVersion), true)
  assert.equal(read().unreadVersion, null)
  assert.equal(read().updated, before.updated)
  store.saveReceipt(room.id, { ...receipt, kind: 'retry' })
  store.deletePair(read(), second.messageIds![1], second.messageIds![2])
  assert.equal(read().unreadVersion, null)
})
