import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createApp } from '../server/app.ts'
import { roster } from '../server/works/people.ts'
import { contextChunks } from '../server/memory/chunks.ts'
import { mergeExtraction } from '../server/memory/extraction.ts'
import { participantDirectory } from '../server/memory/prompt.ts'
import { relationTimeline } from '../server/memory/relations.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { readActors } from '../server/works/actors.ts'
import { forRoom } from '../shared/characters/cast.ts'
import type { Room, TurnChunk } from '../shared/types.ts'

const person = { name: '라온', subject: 'npc:라온', description: '신중한 등대지기' }

async function setup(t: TestContext) {
  const parent = resolve(tmpdir())
  const dir = await mkdtemp(join(parent, 'echo-register-'))
  const store = new Store(':memory:')
  let paired = false
  const echo = createApp(dir, { store, isPaired: () => paired })
  const server = echo.app.listen(0, '127.0.0.1')
  t.after(async () => {
    echo.resetApprovals()
    await server[Symbol.asyncDispose]()
    store.db.close()
    assert.equal(dirname(dir), parent)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/rooms/'
  const bot = { ...seeds[0], greeting: '' }
  store.saveBot(bot)
  const original = store.start(bot)
  store.savePrefs(original, original.title, { ...original.prefs, userName: '여행자' })
  const roomId = original.id

  function record(room: Room, label: string) {
    const participants = participantDirectory(forRoom(bot, room.prefs), room.prefs.userName)
    const chunks: TurnChunk[] = []
    const turn = room.count / 2
    const relations = [
      { from: '라온', to: '여행자', label, detail: '방에서만 기억할 내용' },
      { from: bot.characters[0].name, to: '라온', label: '친구' },
      { from: '소라', to: '라온', label: '동료' },
    ]
    return {
      chunks,
      participants,
      memory: mergeExtraction(
        room.memory,
        JSON.stringify({ chunks: [{ turn: 1, summary: '항구에서 만남', relations }] }),
        participants,
        {
          firstTurn: turn,
          throughTurn: turn,
          previousIds: [],
          relationEvidence: new Map([[1, '라온과 소라']]),
        },
        (chunk) => chunks.push(chunk),
      ),
    }
  }
  for (const label of ['경계', '신뢰']) {
    const room = store.room(roomId)
    store.replaceAfter(roomId, room.count, [
      { role: 'user', content: '등대로 간다.' },
      { role: 'assistant', content: '라온과 소라가 문을 연다.' },
    ])
    const next = store.room(roomId)
    const { memory, chunks } = record(next, label)
    store.saveMemory(next, { memory, processed: next.count }, '관계 기록', 'model', chunks)
  }
  const before = store.room(roomId)
  const request = { ...person, baseUpdated: before.updated, target: 'room' }
  async function post(body: unknown, expected = 200, path = 'people/promote', id = roomId) {
    const res = await fetch(base + id + '/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await res.json()
    assert.equal(res.status, expected, data.error)
    return data
  }
  return { store, bot, before, record, request, post, pair: () => (paired = true) }
}

test('changing the persona cannot claim an NPC or promote the former persona, even after branching', async (t) => {
  const { store, bot, before, post } = await setup(t)
  const history = relationTimeline(store.db, before.id)
  const prefs = { title: before.title, baseUpdated: before.updated }
  for (const userName of ['라온', '소라']) {
    await post({ ...prefs, prefs: { ...before.prefs, userName } }, 400, 'prefs')
    assert.deepEqual(store.room(before.id), before)
  }
  const renamed: Room = await post({ ...prefs, prefs: { ...before.prefs, userName: '단비' } }, 200, 'prefs')
  assert.deepEqual(renamed.memory, before.memory)
  assert.deepEqual(relationTimeline(store.db, before.id), history)
  assert.deepEqual(renamed.prefs, { ...before.prefs, userName: '단비' })
  const saved: Room = await post(
    { title: '방 제목 변경', prefs: renamed.prefs, baseUpdated: renamed.updated },
    200,
    'prefs',
  )
  for (const room of [saved, store.create(bot, saved, saved.count)]) {
    assert.ok(roster(store, room.id).some((p) => p.subject === person.subject))
    assert.ok(!roster(store, room.id).some((p) => p.subject === 'npc:여행자'))
    const relations = [{ from: '라온', to: '여행자', label: '반목' }]
    const memory = mergeExtraction(
      room.memory,
      JSON.stringify({ chunks: [{ turn: 1, summary: '다시 만났다.', relations }] }),
      participantDirectory(bot, room.prefs.userName),
      {
        firstTurn: 3,
        throughTurn: 3,
        previousIds: [],
        formerPersonas: store.formerPersonaNames(room.id),
        relationEvidence: new Map([[1, '라온과 여행자']]),
      },
    )
    assert.deepEqual(memory.relations, room.memory.relations)
    for (const target of ['room', 'vault']) {
      await post(
        { name: '여행자', subject: 'npc:여행자', target, baseUpdated: room.updated },
        409,
        'people/promote',
        room.id,
      )
    }
  }
  const restored = await post({ ...prefs, baseUpdated: saved.updated, prefs: before.prefs }, 200, 'prefs')
  assert.deepEqual(restored.memory, before.memory)
  assert.ok(roster(store, restored.id).some((p) => p.kind === 'persona' && p.name === '여행자'))
})

test('a persona rename checks past relationships in just that room', async (t) => {
  const { store, bot, before, post } = await setup(t)
  const edge = { id: randomUUID(), from: 'Luna', to: '여행자', label: '이웃', detail: '' }
  const memory = { ...before.memory, relations: [...before.memory.relations, edge] }
  store.saveMemory(before, { memory, processed: before.processed }, '관계 추가')
  store.saveMemory(store.room(before.id), { memory: before.memory, processed: before.processed }, '관계 삭제')
  const room = store.room(before.id)
  for (const userName of ['ＬＵＮＡ', 'luna']) {
    const prefs = { ...room.prefs, userName }
    await post({ title: room.title, prefs, baseUpdated: room.updated }, 400, 'prefs')
    assert.deepEqual(store.room(room.id), room)
    const other = store.start(bot)
    store.savePrefs(other, other.title, { ...other.prefs, userName })
    assert.equal(store.room(other.id).prefs.userName, userName)
  }
})

test('room registration binds history in both directions and chunks to just one guest', async (t) => {
  const { store, bot, before, record, request, post } = await setup(t)
  const other = store.create(bot, before, before.count)
  const actors = readActors(store.db)
  const work = store.bot(bot.id)
  assert.equal(roster(store, before.id).find((p) => p.subject === person.subject)?.kind, 'npc')
  const result = await post({ ...request, role: '항구를 지킨다.' })
  const { id } = result
  const room: Room = result.room
  assert.equal(result.target, 'room')
  assert.ok(room.updated > before.updated)
  assert.deepEqual(room, store.room(before.id))
  assert.deepEqual(room.messages, before.messages)
  const [guest] = room.prefs.guestCharacters!
  assert.equal(guest.id, id)
  assert.equal(guest.actorSource, undefined)
  assert.equal(guest.description, person.description)
  assert.equal(guest.role, '항구를 지킨다.')
  assert.deepEqual(store.bot(bot.id), work)
  assert.deepEqual(readActors(store.db), actors)
  assert.deepEqual(store.room(other.id), other)
  assert.deepEqual(
    room.memory.relations,
    before.memory.relations.map((r, i) => (i === 0 ? { ...r, fromId: id } : { ...r, toId: id })),
  )
  const first = room.memory.relations[0]
  const events = relationTimeline(store.db, room.id).filter((e) => e.current?.id === first.id)
  assert.deepEqual(
    events.map((e) => [e.turn, e.current?.fromId, e.current?.label]),
    [
      [2, id, '신뢰'],
      [1, id, '경계'],
    ],
  )
  assert.equal(store.at(room, 2).memory.relations[0].fromId, id)
  assert.equal(store.create(bot, room, 2).memory.relations[0].fromId, id)
  const update = record(room, '존경')
  assert.equal(update.memory.relations.length, 3)
  assert.deepEqual(update.memory.relations[0], { ...first, label: '존경' })
  assert.deepEqual(room.chunks![0].unregistered, ['소라'])
  const context = contextChunks(room.chunks!, room.memory, 2, update.participants)
  assert.ok(context.every((chunk) => chunk.characterIds?.includes(id)))
  assert.deepEqual(context[0].relations, before.chunks![0].relations)
  const matches = roster(store, room.id).filter((p) => p.name === person.name)
  assert.equal(matches.length, 1)
  assert.equal(matches[0].subject, 'cast:' + id)
  assert.equal(matches[0].kind, 'cast')
  await post(request, 409)
  await post({ ...request, baseUpdated: room.updated }, 409)
  const edit = {
    baseUpdated: room.updated,
    guestCharacters: [{ ...guest, name: '지우', role: '교대' }],
    guestImages: [],
  }
  await post({ ...edit, guestCharacters: [{ ...guest, id: randomUUID() }] }, 400, 'guests')
  const forged = { ...guest, actorSource: { id: randomUUID(), version: 1 } }
  await post({ ...edit, guestCharacters: [forged] }, 400, 'guests')
  const edited = await post(edit, 200, 'guests')
  assert.deepEqual(edited.prefs.guestCharacters, edit.guestCharacters)
  assert.equal(edited.memory.relations[0].fromId, id)
  assert.equal(roster(store, room.id).find((p) => p.subject === 'cast:' + id)?.name, '지우')
})

test('vault registration copies only the supplied profile', async (t) => {
  const { store, before, request, post } = await setup(t)
  const people = roster(store, before.id)
  const body = { ...request, target: 'vault' }
  await post({ ...body, role: '방에서만 사용' }, 400)
  await post({ ...body, relations: before.memory.relations }, 400)
  await post({ ...body, baseUpdated: 0 }, 409)
  const { id, target } = await post(body)
  assert.equal(target, 'vault')
  await post(body, 409)
  const library = readActors(store.db)
  assert.equal(library.items.length, 1)
  assert.equal(library.items[0].id, id)
  assert.equal(library.items[0].name, person.name)
  assert.equal(library.items[0].description, person.description)
  assert.doesNotMatch(JSON.stringify(library), /방에서만|등대로|소라|npc:|여행자/)
  assert.deepEqual(store.room(before.id), before)
  assert.deepEqual(roster(store, before.id), people)
})

test('registration rejects stale, mismatched or paired requests', async (t) => {
  const { store, before, bot, request, post, pair } = await setup(t)
  const empty = store.start(bot)
  await post({ ...request, baseUpdated: empty.updated }, 409, 'people/promote', empty.id)
  await post({ ...request, subject: 'npc:소라' }, 409)
  await post({ ...request, subject: 'cast:lead', name: bot.characters[0].name }, 409)
  await post({ ...request, name: '다른 이름' }, 409)
  await post({ ...request, role: '가'.repeat(3001) }, 400)
  await post({ ...request, description: '가'.repeat(70001) }, 400)
  assert.deepEqual(store.room(before.id), before)
  const result = await post(request)
  assert.equal(result.room.memory.relations[0].fromId, result.id)
  pair()
  const next = { ...request, name: '소라', subject: 'npc:소라', baseUpdated: result.room.updated }
  await post(next, 400)
  await post({ ...next, target: 'vault' }, 400)
  assert.deepEqual(readActors(store.db).items, [])
})

test('a disabled namesake blocks stale promotion and a late failure rolls back history and the roster', async (t) => {
  const { store, bot, before, request, post } = await setup(t)
  const cast = { id: randomUUID(), name: person.name, avatar: '', description: '', enabled: false }
  store.saveBot({ ...bot, characters: [...bot.characters, cast] })
  await post(request, 409)
  await post({ ...request, target: 'vault' }, 409)
  store.saveBot(bot)
  const timeline = relationTimeline(store.db, before.id)
  const people = roster(store, before.id)
  store.db.exec(
    "CREATE TRIGGER refuse_guest BEFORE UPDATE OF prefs ON rooms BEGIN SELECT RAISE(ABORT,'test'); END",
  )
  await post(request, 400)
  assert.deepEqual(store.room(before.id), before)
  assert.deepEqual(relationTimeline(store.db, before.id), timeline)
  assert.deepEqual(roster(store, before.id), people)
})
