import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server/app.ts'
import { Store } from '../server/storage/store.ts'
import type { RoomPerson } from '../shared/characters/people.ts'
import type { Bot, Prefs } from '../shared/types.ts'

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'echo-people-'))
  const store = new Store(':memory:')
  const app = createApp(dir, { store })
  const server = app.app.listen(0, '127.0.0.1')
  t.after(async () => {
    app.resetApprovals()
    await server[Symbol.asyncDispose]()
    store.db.close()
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/rooms/'
  async function peopleFor(id: string) {
    const res = await fetch(base + id + '/people')
    assert.equal(res.status, 200)
    return (await res.json()) as RoomPerson[]
  }
  const actor = { id: randomUUID(), name: '유나', avatar: '', description: '등대지기' }
  const bot: Bot = {
    id: randomUUID(),
    title: '등대 이야기',
    description: '',
    tags: [],
    cover: '',
    prompt: '항구',
    greeting: '',
    characters: [actor],
    lore: [],
    images: [],
    components: [],
  }
  store.saveBot(bot)
  function start() {
    const { id } = store.start(bot)
    function configure(changes: Partial<Prefs>) {
      const room = store.room(id)
      store.savePrefs(room, room.title, { ...room.prefs, ...changes })
    }
    configure({ userName: '여행자', personaSource: { id: randomUUID(), version: 1 } })
    store.replaceAfter(id, 0, [
      { role: 'user', content: '지우가 찾아갔다.' },
      { role: 'assistant', content: '유나와 여행자는 라온을 만났다.' },
    ])

    return { id, configure }
  }
  return { store, actor, bot, start, peopleFor, base }
}

test('exclusion edits require the snapshot and can remove only selected names', async (t) => {
  const { store, start, actor, base } = await fixture(t)
  const { id, configure } = start()
  const url = base + id + '/people/exclusions'
  const release = (body: object) =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  configure({ guestCharacters: [{ ...actor, id: randomUUID(), name: '예진', speakerAliases: ['새벽'] }] })
  configure({ guestCharacters: [], userName: '다온' })
  const updated = store.room(id).updated
  assert.deepEqual(await (await fetch(url)).json(), { updated, enabled: true, names: ['예진', '새벽'] })
  assert.equal((await release({ names: ['예진'] })).status, 400)
  assert.equal((await release({ baseUpdated: updated, names: ['예진', '여행자'] })).status, 409)
  assert.equal((await release({ baseUpdated: updated, names: ['예진'] })).status, 200)
  assert.equal((await release({ baseUpdated: updated, names: ['새벽'] })).status, 409)
  assert.deepEqual(store.characterExclusions(id).names, ['새벽'])
  assert.ok(store.recordingExclusions(id).has('여행자'))
})

test('the roster includes unsaved characters and trusted memory names without scanning the chat', async (t) => {
  const { store, bot, actor, start, peopleFor } = await fixture(t)
  const a = start()
  const b = start()
  const guest = { ...actor, name: '예진', id: randomUUID(), role: '항해사', avatar: '/art/sea.webp' }
  a.configure({ avatar: '/art/frequency.webp', disabledCharacterIds: [actor.id], guestCharacters: [guest] })
  const room = store.room(a.id)
  const edge = { from: '이든', to: '여행자', label: '동료', detail: '비공개 관계 설명' }
  store.saveMemory(
    room,
    {
      processed: room.count,
      memory: {
        ...room.memory,
        relations: [
          { ...edge, id: randomUUID() },
          { ...edge, id: randomUUID(), from: '여행자', to: '재민' },
          { ...edge, id: randomUUID(), from: '예전 이름', fromId: actor.id },
        ],
      },
    },
    '모델 요약',
    'model',
    [
      {
        turn: 1,
        source: 'model',
        summary: '비공개 줄거리',
        keywords: ['오래된 이름'],
        characters: ['추측된 이름'],
        factIds: [],
        relations: [],
        unregistered: ['라온', '재민', '그녀', '유나'],
      },
    ],
  )
  const people = await peopleFor(a.id)
  assert.deepEqual(
    people.map((p) => p.name).sort(),
    ['라온', '여행자', '예진', '유나', '이든', '재민'].sort(),
  )
  assert.deepEqual(
    people.find((p) => p.name === '예진'),
    {
      name: '예진',
      kind: 'cast',
      subject: 'cast:' + guest.id,
      active: true,
      role: '항해사',
      avatar: guest.avatar,
    },
  )
  assert.equal(people.find((p) => p.subject === 'cast:' + actor.id)?.active, false)
  assert.equal(people.find((p) => p.kind === 'persona')?.avatar, room.prefs.avatar)
  assert.equal(people.find((p) => p.name === '라온')?.kind, 'npc')
  assert.equal(people.find((p) => p.name === '이든')?.kind, 'npc')
  assert.doesNotMatch(JSON.stringify(people), /비공개|등대지기|지우/)
  assert.deepEqual((await peopleFor(b.id)).map((p) => p.name).sort(), ['여행자', '유나'])
  const cast = { ...actor, id: randomUUID(), name: '라온' }
  store.saveBot({ ...bot, characters: [actor, cast] })
  const next = (await peopleFor(a.id)).filter((p) => p.name === '라온')
  assert.deepEqual(next, [{ name: '라온', subject: 'cast:' + cast.id, kind: 'cast', active: true }])
})

test('retired generation routes are unavailable and the room people endpoint remains usable', async (t) => {
  const { start, base, peopleFor } = await fixture(t)
  const { id } = start()
  const room = base + id + '/'
  const service = new URL('/api/illustrations/', base).href
  for (const url of [
    room + 'appearance-roster',
    room + 'appearances',
    room + 'illustrations',
    service + 'keys',
  ]) {
    assert.equal((await fetch(url)).status, 404, url)
  }
  for (const url of [
    service + 'keys',
    service + 'check',
    room + 'appearances',
    room + 'illustrations',
    ...['plan', 'resume', 'looks', 'prompt'].map((action) => room + 'illustrations/' + action),
  ]) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    assert.equal(response.status, 404, url)
  }
  const people = await peopleFor(id)
  assert.deepEqual(people.map((p) => p.name).sort(), ['여행자', '유나'])
})
