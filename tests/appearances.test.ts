import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import express, { type ErrorRequestHandler } from 'express'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { Appearance, AppearancePerson, SavedAppearance } from '../labs/illustrations/appearance.ts'
import { registerAppearances, rememberAppearances, sceneAppearances } from '../server/media/appearances.ts'
import { SaveConflict, Store } from '../server/storage/store.ts'
import type { Bot, Prefs } from '../shared/types.ts'

const npc = { name: '라온', tags: 'silver hair' }
const character = { name: '유나', tags: 'blue eyes' }
const persona = { name: '여행자', tags: 'black hair' }

function fixture(t: TestContext) {
  const store = new Store(new DatabaseSync(':memory:'))
  t.after(() => store.db.close())
  store.saveSettings({ ...store.settings, labs: { illustrations: true } })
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
  function start(text = '파란 눈의 유나와 검은 머리 여행자는 은발의 라온을 만났다.') {
    const { id } = store.start(bot)
    function configure(changes: Partial<Prefs>) {
      const room = store.room(id)
      store.savePrefs(room, room.title, { ...room.prefs, ...changes })
    }
    configure({ illustrations: true, userName: '여행자', personaSource: { id: randomUUID(), version: 1 } })
    store.replaceAfter(id, 0, [
      { role: 'user', content: '지우가 찾아갔다.' },
      { role: 'assistant', content: text },
    ])
    const [input, answer] = store.room(id).messageIds!
    return {
      id,
      input,
      answer,
      configure,
      remember: (entries: Appearance[], turn = answer) =>
        store.write(() => rememberAppearances(store, id, turn, entries)),
      recall: (source: string) => sceneAppearances(store, id, source),
    }
  }
  return { store, actor, bot, start }
}

test('named NPCs are recalled without becoming cast members or sharing tags across rooms', (t) => {
  const { store, start } = fixture(t)
  const a = start()
  const b = start()
  a.remember([npc, character, persona])
  assert.deepEqual(a.recall('라온이 걸어왔다.'), [npc])
  assert.deepEqual(a.recall('유나는 웃었다.'), [character])
  assert.deepEqual(a.recall('여행자에게 손을 흔들었다.'), [persona])
  assert.deepEqual(a.recall('아라온과 라온별이 왔다.'), [])
  assert.deepEqual(store.room(a.id).memory.relations, [])
  assert.equal(store.room(a.id).prefs.guestCharacters?.length ?? 0, 0)
  b.remember([npc], a.answer)
  assert.deepEqual(b.recall('라온'), [])
  b.remember([{ name: '라온', tags: 'brown hair' }])
  assert.equal(b.recall('라온')[0].tags, 'brown hair')
  assert.deepEqual(a.recall('라온'), [npc])
  store.replaceAfter(a.id, 0, [])
  assert.deepEqual(a.recall('유나, 여행자, 라온'), [])
  assert.equal(b.recall('라온')[0].tags, 'brown hair')
})

test('only names in the answer and unambiguous, valid tags are eligible for auto-save', (t) => {
  const { start } = fixture(t)
  const a = start('그녀는 라온과 만났다. <!-- 유나 --> ![여행자](https://example.org/test.png)')
  const inputOnly = { name: '지우', tags: 'grey eyes' }
  a.remember([inputOnly], a.input)
  a.remember([inputOnly, character, persona, { ...npc, name: '그녀' }])
  a.remember([
    { ...npc, tags: 'unknown' },
    { ...npc, tags: '...' },
  ])
  a.remember([
    { ...npc, name: '온' },
    { ...npc, name: '라' },
    { ...npc, tags: '' },
    { ...npc, tags: 'https://example.org' },
  ])
  a.remember([npc, { ...npc, tags: 'red hair' }])
  assert.deepEqual(a.recall('그녀, 유나, 여행자, 라온, 라, 온, 지우'), [])
  a.remember([npc])
  a.remember([{ ...npc, tags: 'red hair' }])
  assert.deepEqual(a.recall('라온'), [npc])
  assert.deepEqual(a.recall('<!-- 라온 -->'), [])
})

test('renames keep the same ID, while disabled, ambiguous and reassigned identities are skipped', (t) => {
  const { store, start, bot, actor } = fixture(t)
  const a = start()
  a.remember([npc, persona, character])
  a.configure({ disabledCharacterIds: [actor.id], personaSource: { id: randomUUID(), version: 1 } })
  assert.deepEqual(a.recall('여행자, 유나'), [])
  a.configure({ disabledCharacterIds: [], guestCharacters: [{ ...actor, id: randomUUID(), name: '라온' }] })
  assert.deepEqual(a.recall('라온'), [])
  a.configure({ guestCharacters: [] })
  assert.deepEqual(a.recall('라온'), [npc])
  store.saveBot({ ...bot, characters: [{ ...actor, name: '유리' }] })
  assert.deepEqual(a.recall('유나'), [])
  assert.deepEqual(a.recall('유리'), [{ ...character, name: '유리' }])
  store.saveBot({ ...bot, characters: [actor, { ...actor, id: randomUUID() }] })
  assert.deepEqual(a.recall('유나'), [])
  const b = start()
  b.remember([character])
  store.saveBot(bot)
  assert.deepEqual(b.recall('유나'), [])
})

async function localApi(t: TestContext, store: Store, roomId: string, paired = () => false) {
  const app = express()
  app.use(express.json())
  registerAppearances(app, store, paired)
  const errors: ErrorRequestHandler = (e, _req, res, _next) => {
    res.status(e instanceof SaveConflict ? 409 : 400).json({ error: e.message })
  }
  app.use(errors)
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server[Symbol.asyncDispose]())
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/rooms/'
  async function request<T>(path: string, body?: unknown, status = 200, id = roomId) {
    const res = await fetch(base + id + '/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const rows = await res.json()
    assert.equal(res.status, status, JSON.stringify(rows))
    return rows as T[]
  }
  return {
    people: () => request<AppearancePerson>('people'),
    scene: (id: string, status = 200) =>
      request<AppearancePerson>('appearance-roster?turnId=' + id, undefined, status),
    api: (body?: unknown, status?: number, id?: string) =>
      request<SavedAppearance>('appearances', body, status, id),
    roster: (body?: unknown, status?: number, id?: string) =>
      request<AppearancePerson>(body ? 'appearances?view=roster' : 'appearance-roster', body, status, id),
  }
}

test('the local API protects manual edits, rejects conflicting writes and honors both switches', async (t) => {
  const { store, start } = fixture(t)
  const a = start()
  const b = start()
  let paired = false
  const { api, roster, people } = await localApi(t, store, a.id, () => paired)
  a.remember([npc, character, persona])
  const rows = await api()
  assert.deepEqual(rows.map((row) => row.kind).sort(), ['cast', 'npc', 'persona'])
  const revision = rows.find((row) => row.kind === 'npc')!.revision
  const edit = { op: 'edit', revision, tags: 'brown hair' }
  await api(edit, 409, b.id)
  const edited = (await api(edit)).find((row) => row.kind === 'npc')!
  assert.equal(edited.manual, true)
  await api(edit, 409)
  a.remember([npc])
  assert.equal(a.recall('라온')[0].tags, 'brown hair')
  store.write(() => store.db.prepare('UPDATE turns SET content=? WHERE id=?').run('바뀐 답변', a.answer))
  assert.deepEqual(await api(), [edited])
  assert.deepEqual(await api({ op: 'delete', revision: edited.revision }), [])
  const add = { op: 'add', ...npc }
  await api(add)
  await api(add, 409)
  await api({ ...add, tags: 'a'.repeat(241) }, 400)
  paired = true
  const publicPeople = await people()
  assert.ok(publicPeople.some((p) => p.kind === 'persona') && publicPeople.some((p) => p.kind === 'cast'))
  assert.ok(publicPeople.every((p) => !p.tags && !p.revision && p.kind !== 'npc'))
  await api(undefined, 400)
  await api(add, 400)
  await roster(undefined, 400)
  await roster(add, 400)
  paired = false
  a.configure({ illustrations: false })
  assert.deepEqual(await people(), publicPeople)
  await api(undefined, 400)
  await roster(undefined, 400)
  assert.deepEqual(a.recall('라온'), [])
  a.configure({ illustrations: true })
  store.saveSettings({ ...store.settings, labs: { illustrations: false } })
  await api(undefined, 400)
  await roster(undefined, 400)
  assert.deepEqual(a.recall('라온'), [])
  store.deleteRoom(a.id)
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM scene_appearances').get()?.n, 0)
})

test('drawing focuses named participants before any tags exist and only reads a matching answer from this room', async (t) => {
  const { store, start } = fixture(t)
  const a = start('유나가 손을 든다. <!-- 여행자 -->')
  const { scene } = await localApi(t, store, a.id)
  assert.deepEqual(
    (await scene(a.answer)).filter((p) => p.inScene).map((p) => p.name),
    ['유나'],
  )
  await scene(start().answer, 409)
  await scene(a.input, 409)
})

test('the roster includes unsaved characters and trusted memory names without scanning the chat', async (t) => {
  const { store, bot, actor, start } = fixture(t)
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
  const { roster } = await localApi(t, store, a.id)
  const people = await roster()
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
  assert.deepEqual((await roster(undefined, 200, b.id)).map((p) => p.name).sort(), ['여행자', '유나'])
  const earlier = people.find((p) => p.name === '라온')!
  const cast = { ...actor, id: randomUUID(), name: '라온' }
  store.saveBot({ ...bot, characters: [actor, cast] })
  await roster({ op: 'add', subject: earlier.subject, ...npc }, 409)
  const next = (await roster()).filter((p) => p.name === '라온')
  assert.deepEqual(next, [{ name: '라온', subject: 'cast:' + cast.id, kind: 'cast', active: true }])
})

test('stale cast and persona selections cannot become a new name-only identity', async (t) => {
  const { store, actor, bot, start } = fixture(t)
  const a = start()
  const { roster } = await localApi(t, store, a.id)
  const previous = await roster()
  a.configure({ personaSource: { id: randomUUID(), version: 1 } })
  store.saveBot({ ...bot, characters: [{ ...actor, id: randomUUID() }] })
  for (const person of previous) {
    await roster({ op: 'add', name: person.name, subject: person.subject, tags: 'grey hair' }, 409)
  }
  assert.ok((await roster()).every((p) => !p.tags && p.active))
  a.configure({ guestCharacters: [{ ...actor, id: randomUUID() }] })
  const namesakes = (await roster()).filter((p) => p.name === actor.name)
  assert.equal(namesakes.length, 2)
  assert.ok(namesakes.every((p) => !p.active))
  await roster({ op: 'add', ...character, subject: namesakes[0].subject }, 409)
  assert.deepEqual(a.recall('유나와 여행자'), [])
})

test('roster edits preserve ownership, report source turns and return the updated list', async (t) => {
  const { store, actor, start } = fixture(t)
  const a = start()
  store.replaceAfter(a.id, 0, [
    { role: 'assistant', content: '유나가 등대에서 기다린다.' },
    { role: 'user', content: '걸어간다.' },
    { role: 'assistant', content: '불이 켜진다.' },
    { role: 'user', content: '문을 연다.' },
    { role: 'assistant', content: '여행자가 라온과 인사한다.' },
  ])
  const ids = store.room(a.id).messageIds!
  a.remember([character], ids[0])
  a.remember([npc, persona], ids[4])
  const { api, roster } = await localApi(t, store, a.id)
  const initial = await roster()
  assert.deepEqual(
    initial.map((p) => [p.name, p.turn]),
    [
      ['여행자', 2],
      ['유나', 0],
      ['라온', 2],
    ],
  )
  const auto = initial.find((p) => p.name === '라온')!
  assert.equal(auto.manual, false)
  const edit = { op: 'edit', revision: auto.revision, tags: 'gold eyes' }
  const updated = await roster(edit)
  const saved = updated.find((p) => p.subject === auto.subject)!
  assert.equal(saved.turn, undefined)
  assert.equal(saved.tags, 'gold eyes')
  assert.equal(saved.manual, true)
  assert.notEqual(saved.revision, auto.revision)
  assert.deepEqual(updated, await roster())
  await roster(edit, 409)
  await roster({ op: 'delete', revision: auto.revision }, 409)
  a.configure({ guestCharacters: [{ ...actor, id: randomUUID(), name: '라온' }] })
  const same = (await roster()).filter((p) => p.name === '라온')
  assert.equal(same.length, 2)
  assert.equal(same.find((p) => p.kind === 'npc')?.active, false)
  assert.equal(same.find((p) => p.kind === 'cast')?.tags, undefined)
  assert.deepEqual(a.recall('라온'), [])
  const removed = await roster({ op: 'delete', revision: saved.revision })
  assert.equal(
    removed.some((p) => p.subject === auto.subject),
    false,
  )
  await roster({ op: 'edit', revision: saved.revision, tags: 'blue eyes' }, 409)
  const person = removed.find((p) => p.name === '라온')!
  const add = { op: 'add', ...npc, subject: person.subject }
  const added = await roster(add)
  assert.equal(added.find((p) => p.subject === person.subject)?.manual, true)
  assert.deepEqual(added, await roster())
  await roster(add, 409)
  assert.ok((await api()).every((p) => !('subject' in p) && !('turn' in p)))
})

test('drawing opens the shared people dialog without exposing appearance data before opening', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { Appearances } = await vite.ssrLoadModule('/src/chat/messages/Appearances.tsx')
  const html = renderToStaticMarkup(
    createElement(Appearances, {
      scene: '항구의 노을',
      preferred: '라온',
    }),
  )
  assert.match(html, /인물 관리 · 그림 외형/)
  assert.match(html, /aria-haspopup="dialog"/)
  assert.match(html, /appearance-open/)
  assert.doesNotMatch(html, /<select|<input|<textarea|role="dialog"|watercolor|항구의 노을|라온/)
})
