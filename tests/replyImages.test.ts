import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'
import express from 'express'
import { richBlocks } from '../shared/chat/replyMarkdown.ts'
import { registerReplyImages, savedImage } from '../server/media/replyImages.ts'
import { Store } from '../server/storage/store.ts'
import { seeds } from '../server/storage/seeds.ts'

const picture = 'https://media.invalid/1.webp?x=one&y=two'
const second = 'https://media.invalid/2.png'
const answer = [
  '![](' + picture + ')',
  '문장 안 ![설명](' + second + ' "제목")',
  '![](/images/art/example.png)',
  '`![](https://media.invalid/inline.png)`',
  '<img src="https://media.invalid/raw.png">',
  '~~~md\n![](https://media.invalid/code.png)\n~~~',
  '![](http://media.invalid/plain.png)',
].join('\n\n')

function fixture(t: TestContext) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = { ...seeds[0], id: randomUUID(), greeting: answer }
  store.saveBot(bot)
  const { id } = store.start(bot)
  store.replaceAfter(id, 1, [
    { role: 'user', content: answer },
    { role: 'assistant', content: answer },
  ])
  const room = store.room(id)
  const [opening, user, reply] = room.messageIds!
  return { store, room, opening, user, reply }
}

test('only saved answer Markdown images get slots, in the same order on both sides', (t) => {
  const { store, room, opening, user, reply } = fixture(t)
  const sources: string[] = []
  const blocks = richBlocks(answer, [], (href) => {
    sources.push(href)
    return 'asset:placeholder-' + sources.length
  })
  assert.deepEqual(sources, [picture, second])
  const html = blocks.map((b) => b.html).join('')
  assert.match(html, /src="asset:placeholder-1" alt=""/)
  assert.match(html, /src="asset:placeholder-2" alt="설명" title="제목"/)
  assert.ok(!html.includes('media.invalid/1.webp'))
  assert.match(html, /src="\/images\/art\/example.png"/)
  assert.equal(savedImage(store.db, opening, 0), undefined)
  assert.equal(savedImage(store.db, user, 0), undefined)
  assert.equal(savedImage(store.db, reply, 0), picture)
  assert.equal(savedImage(store.db, reply, 1), second)
  assert.equal(savedImage(store.db, reply, 2), undefined)
  assert.deepEqual(store.room(room.id), room)
  store.savePrefs(room, room.title, { ...room.prefs, externalImages: false })
  assert.equal(savedImage(store.db, reply, 0), undefined)
})

test('a rejected earlier deletion keeps the image while deleting the last turn removes its image', (t) => {
  const { store, room, user, reply } = fixture(t)
  store.replaceAfter(room.id, room.count, [
    { role: 'user', content: '다음 장면' },
    { role: 'assistant', content: '![](' + second + ')' },
  ])
  const current = store.room(room.id)
  const [inputId, answerId] = current.messageIds!.slice(-2)
  assert.throws(() => store.deletePair(current, user, reply), /마지막/)
  assert.equal(savedImage(store.db, reply, 0), picture)
  assert.equal(savedImage(store.db, answerId, 0), second)
  store.deletePair(current, inputId, answerId)
  assert.equal(savedImage(store.db, reply, 0), picture)
  assert.equal(savedImage(store.db, answerId, 0), undefined)
})

async function relay(
  t: TestContext,
  store: Store,
  reply: string,
  load: Parameters<typeof registerReplyImages>[2],
) {
  const app = express()
  registerReplyImages(app, store.db, load)
  const server = app.listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return (slot: string) =>
    fetch('http://127.0.0.1:' + address.port + '/api/reply-images/' + reply + '/' + slot)
}

test('a versioned image uses only that answer and slot, including while previewing an older version', async (t) => {
  const { store, room, reply } = fixture(t)
  assert.equal(savedImage(store.db, reply, 0, reply), picture)
  store.replaceAnswer(room, { role: 'assistant', content: '![](' + second + ')' }, {})
  const updated = store.room(room.id)
  const selected = updated.answerVersions![reply].id
  store.replaceAfter(room.id, updated.count, [
    { role: 'user', content: '다음 장면' },
    { role: 'assistant', content: answer },
  ])
  const other = store.room(room.id)
  store.replaceAnswer(other, { role: 'assistant', content: answer }, {})
  const current = store.room(room.id)
  const unrelated = current.answerVersions![current.messageIds!.at(-1)!].id
  const calls: string[] = []
  let disable = false
  const get = await relay(t, store, reply, async (source) => {
    calls.push(source)
    if (disable) store.savePrefs(current, current.title, { ...current.prefs, externalImages: false })
    return { type: 'image/webp', data: Buffer.from('test bytes') }
  })
  assert.equal((await get('0')).status, 200)
  assert.equal((await get('0?version=' + selected)).status, 200)
  assert.equal((await get('0?version=' + reply + '&url=https://other.invalid/')).status, 200)
  assert.equal((await get('1?version=' + reply)).status, 200)
  assert.equal((await get('1?version=' + selected)).status, 404)
  for (const id of ['', 'unknown', randomUUID(), unrelated, selected + '&version=' + reply])
    assert.equal((await get('0?version=' + id)).status, 404)
  assert.deepEqual(calls, [second, second, picture, second])
  assert.deepEqual(store.room(room.id), current)

  // Disable during the download. Its response and all subsequent requests must be blocked.
  disable = true
  assert.equal((await get('0?version=' + reply)).status, 404)
  for (const slot of ['0?version=' + reply, '0?version=' + selected, '0'])
    assert.equal((await get(slot)).status, 404)
  assert.deepEqual(calls, [second, second, picture, second, picture])
})

test('the relay ignores client URLs, returns just the image and stops serving removed answers', async (t) => {
  const { store, room, reply, user } = fixture(t)
  const calls: string[] = []
  const get = await relay(t, store, reply, async (source) => {
    calls.push(source)
    if (source !== picture) throw Error('sensitive upstream detail')
    return { type: 'image/webp', data: Buffer.from('test bytes') }
  })
  const res = await get('0?url=https://other.invalid/')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('Content-Type'), 'image/webp')
  assert.equal(res.headers.get('Cache-Control'), 'no-store')
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff')
  assert.equal(await res.text(), 'test bytes')
  const error = await get('1')
  assert.equal(error.status, 502)
  assert.equal(await error.text(), '')
  for (const slot of ['2', '-1', '0.0', 'other']) assert.equal((await get(slot)).status, 404)
  store.deletePair(room, user, reply)
  assert.equal((await get('0')).status, 404)
  assert.deepEqual(calls, [picture, second])
})
