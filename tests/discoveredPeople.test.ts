import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { compose, recordingContext } from '../server/chat/context.ts'
import { createEmbeddings } from '../server/embeddings/embeddings.ts'
import { contextChunks } from '../server/memory/chunks.ts'
import { extractionPrompt, mergeExtraction, type RecordingChunk } from '../server/memory/extraction.ts'
import { buildContext } from '../server/memory/memory.ts'
import { participantDirectory } from '../server/memory/prompt.ts'
import { relationTimeline } from '../server/memory/relations.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { guestChangeSchema, readActors, withGuests } from '../server/works/actors.ts'
import { promotePerson } from '../server/works/promotePerson.ts'
import { forRoom } from '../shared/characters/cast.ts'
import { removeActor } from '../shared/characters/actors.ts'
import { mergeGuests } from '../src/chat/roomDraft.ts'
import { useWorkTitle, workTitleParticipant } from '../shared/characters/people.ts'
import { completedTurns, newActivation, type Bot, type Prefs, type Room } from '../shared/types.ts'

const user = '다온'
const actor = (name: string) => ({ id: randomUUID(), name, description: '', avatar: '' })
const edge = (from: string, to = user, label = '신뢰') => ({ from, to, label, detail: '열쇠를 건넸다.' })
const record = (characters: string[], ...relations: ReturnType<typeof edge>[]) => ({
  characters,
  relations,
  summary: '항구에서 만났다.',
  keywords: [],
  facts: [],
})

function setup(t: TestContext, changes: Partial<Bot> = {}) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot: Bot = {
    ...seeds[0],
    title: '항구 시뮬레이터',
    characters: [],
    greeting: '첫 인사',
    lore: [],
    ...changes,
  }
  store.saveBot(bot)
  const original = store.start(bot)
  const id = original.id
  const current = () => store.room(id)
  function save(prefs: Partial<Prefs>) {
    const room = current()
    store.savePrefs(room, room.title, { ...room.prefs, ...prefs })
  }
  save({ userName: user })
  function guests(guestCharacters: Prefs['guestCharacters']) {
    const room = current()
    const change = guestChangeSchema.parse({ baseUpdated: room.updated, guestCharacters, guestImages: [] })
    store.savePrefs(room, room.title, withGuests(bot, room.prefs, change))
  }
  function append(answer: string, input = '앞을 본다.') {
    store.replaceAfter(id, current().count, [
      { role: 'user', content: input },
      { role: 'assistant', content: answer },
    ])
  }
  function summarize(...items: ReturnType<typeof record>[]) {
    const room = current()
    const prefs = room.prefs
    const work = forRoom(bot, prefs)
    const relationEvidence = new Map<number, string>()
    const spec = recordingContext(work, room, store.settings, {
      previousIds: [],
      owners: new Map(),
      relationEvidence,
    })
    const chunks: RecordingChunk[] = []
    const processed = room.processed + spec.consumed
    const memory = mergeExtraction(
      room.memory,
      JSON.stringify({ chunks: items.map((item, i) => ({ turn: i + 1, ...item })) }),
      participantDirectory(work, prefs.userName, undefined, true, prefs),
      {
        bot: work,
        prefs,
        relationEvidence,
        previousIds: [],
        firstTurn: completedTurns(room.messages, room.processed) + 1,
        throughTurn: completedTurns(room.messages, processed),
        formerPersonas: store.recordingExclusions(id),
      },
      (chunk) => chunks.push(chunk),
    )
    store.saveMemory(room, { memory, processed }, '시험 요약', 'model', chunks)
    return current()
  }
  function removeLast(room: Room) {
    return store.deletePair(room, room.messageIds!.at(-2)!, room.messageIds!.at(-1)!)
  }
  return { store, id, bot, current, save, guests, append, summarize, removeLast }
}

test('discoveries require this answer, preserve aliases and reject roles, private UI and namesakes', (t) => {
  const cast = [
    { ...actor('하린'), speakerAliases: ['별이'] },
    { ...actor('보라'), speakerAliases: ['달이'], enabled: false },
    actor('호수'),
    actor('호수'),
    actor('여울'),
  ]
  const { bot, store, id, save, append, summarize } = setup(t, { characters: cast })
  save({ userName: '예전이름' })
  save({ userName: user, disabledCharacterIds: [cast[4].id] })
  const names = [
    '경비원',
    '매복 빌런 A',
    '매복 빌런 B',
    '그녀',
    '병사1',
    '열쇠지기 A',
    'villain',
    '3번',
    '123',
    '예전이름',
    user,
    '하린',
    '별이',
    '호수',
    '보라',
    '달이',
    '여울',
    bot.title,
  ]
  append(
    [
      '등대지기 소라가 인사했다.',
      '**7빛** | "반가워."',
      '별이와 함께 고개를 끄덕였다.',
      ...names.map((name) => name + ' | "안녕."'),
      '김가람은 2호선에서 기다렸다. <!-- 은하 --> ![꽃비](https://example.invalid/혜원)',
      '<Status name="아람" />',
    ].join('\n'),
    '이 입력에만 주아가 있다.',
  )
  append('민지가 지나갔다.')
  const room = summarize(
    record(
      [...names, '소라', '소라', '가람', '민지', '꽃비', '은하', '주아', '아람', '혜원', '없던이름', '2호선'],
      edge('7빛'),
      edge('별이'),
      edge('호수'),
      edge('여울'),
      edge('경비원'),
      edge('매복 빌런 B'),
      edge(bot.title),
    ),
    record(['각자']),
  )
  const guests = room.prefs.guestCharacters!
  assert.deepEqual(guests.map((p) => p.name).sort(), ['7빛', '소라'])
  assert.equal(guests.find((p) => p.name === '소라')!.role, '등대지기')
  assert.ok(guests.every((p) => p.firstSeenTurn === 1 && p.always === false && !p.description))
  assert.deepEqual(
    room.memory.relations.map((r) => r.fromId),
    [guests[0].id, cast[0].id],
  )
  assert.equal(room.chunks![0].unregistered, undefined)
  assert.ok(!('discoveries' in room.chunks![0]))
  assert.deepEqual(store.bot(bot.id).characters, cast)
  assert.deepEqual(readActors(store.db).items, [])
  assert.ok(!store.start(bot).prefs.guestCharacters)
  append('소라는 7빛에게 이야기했다.')
  const next = summarize(record(['소라', '7빛'], edge(user, '7빛'), edge('7빛', user, '동료')))
  assert.equal(next.id, id)
  assert.deepEqual(next.prefs.guestCharacters, guests)
  assert.equal(next.memory.relations.length, 3)
  assert.equal(next.memory.relations[0].id, room.memory.relations[0].id)
  assert.equal(next.memory.relations[2].toId, guests[0].id)
})

test('temporary role markers stay out of characters and relationships without hiding distinct stage names', (t) => {
  const { append, summarize } = setup(t)
  const extras = [
    '매복 빌런 A',
    '매복 빌런-B',
    '경비병 갑',
    '경비병-을',
    '병사_3호',
    '병사 2조',
    '빌런 A조',
    'Guard-A',
    'Guard·B',
  ]
  const names = ['7빛', '루나-A', '왕정', 'Mana', 'Guard-Alice']
  const labels = [...extras, ...names]
  append(labels.map((name) => name + ' | "누구세요?"').join('\n'))
  const room = summarize(
    record(labels, edge('매복 빌런-B'), edge('경비병 갑'), ...names.map((name) => edge(name))),
  )
  assert.deepEqual(
    room.prefs.guestCharacters?.map((guest) => guest.name),
    names,
  )
  assert.deepEqual(
    room.memory.relations.map((relation) => relation.from),
    names,
  )
})

test('switching off keeps name-only relationships and manual registration; deleting a guest excludes re-entry', (t) => {
  const { store, id, bot, save, guests, append, summarize } = setup(t)
  save({ autoRegisterCharacters: false })
  append('유리가 말했다. 소라가 고개를 끄덕였다.')
  const off = summarize(record(['유리', '소라'], edge('유리')))
  assert.ok(!off.prefs.guestCharacters)
  assert.deepEqual(off.chunks![0].unregistered, ['유리'])
  const promoted = store.transaction(() =>
    promotePerson(store, id, {
      name: '유리',
      subject: 'npc:유리',
      target: 'room',
      description: '직접 쓴 기록',
      baseUpdated: off.updated,
    }),
  )
  save({ autoRegisterCharacters: true })
  append('유리가 돌아왔다. 소라가 뒤따랐다.')
  const on = summarize(record(['소라', '유리'], edge('유리')))
  const [manual, auto] = on.prefs.guestCharacters!
  assert.equal(manual.id, promoted.id)
  assert.equal(manual.description, '직접 쓴 기록')
  assert.equal(on.memory.relations[0].fromId, promoted.id)
  assert.equal(auto.firstSeenTurn, 2)
  guests([manual])
  append('소라가 다시 인사했다.')
  const edited = summarize(record(['소라'], edge('소라')))
  assert.deepEqual(edited.prefs.guestCharacters, [manual])
  assert.equal(edited.memory.relations.length, 1)
  const branch = store.create(bot, edited, edited.count)
  assert.ok(store.recordingExclusions(branch.id).has('소라'))
})

test('releasing selected exclusions keeps the room, branch, aliases and former persona isolated', (t) => {
  const { store, bot, id, current, save, append, summarize } = setup(t)
  append('소라가 인사했다.')
  const room = summarize(record(['소라'], edge('소라')))
  const [guest] = room.prefs.guestCharacters!
  save({ guestCharacters: [{ ...guest, name: '별빛', speakerAliases: ['해솔', 'Ｒｉｎ'] }] })
  save({ guestCharacters: [], userName: '하늘', autoRegisterCharacters: false })
  const original = current()
  const branch = store.create(bot, original, original.count)
  const before = store.characterExclusions(id)
  assert.equal(before.enabled, false)
  assert.deepEqual(before.names, ['소라', '별빛', '해솔', 'rin'])
  assert.ok(!('excludedAutoNames' in original.prefs))
  assert.ok(store.recordingExclusions(id).has(user))
  assert.throws(() => store.releaseCharacterExclusions(id, before.updated, ['소라', user]))
  assert.deepEqual(store.characterExclusions(id), before)
  store.releaseCharacterExclusions(id, before.updated, ['소라', 'rin'])
  assert.throws(() => store.releaseCharacterExclusions(id, before.updated, ['해솔']))
  assert.deepEqual(store.characterExclusions(id).names, ['별빛', '해솔'])
  assert.deepEqual(store.characterExclusions(branch.id).names, before.names)
  assert.deepEqual(store.characterExclusions(store.start(bot).id).names, [])
  assert.ok(store.recordingExclusions(id).has(user))
  assert.deepEqual({ ...current(), updated: original.updated }, original)
  assert.deepEqual(readActors(store.db).items, [])
  append('소라가 웃었다.')
  assert.equal(summarize(record(['소라'])).prefs.guestCharacters?.length ?? 0, 0)
  save({ autoRegisterCharacters: true })
  append('별빛이 해솔과 대화했다.')
  assert.equal(summarize(record(['별빛', '해솔', '소라'])).prefs.guestCharacters?.length ?? 0, 0)
  append('소라가 대답했다. 다온이 웃었다.')
  const [registered] = summarize(record(['소라', user])).prefs.guestCharacters!
  assert.equal(registered.name, '소라')
  assert.notEqual(registered.id, guest.id)
  assert.equal(registered.firstSeenTurn, 4)
  assert.equal(current().prefs.guestCharacters?.length, 1)
})

test('a partial exclusion release survives a database reopen without changing existing people', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-exclusions-'))
  const path = join(temp.path, 'store.sqlite')
  let store = new Store(path)
  t.after(() => {
    if (store.db.isOpen) store.db.close()
    temp.remove()
  })
  const bot = { ...seeds[0], characters: [actor('나래'), actor('나래')] }
  store.saveBot(bot)
  const room = store.start(bot)
  const guest = { ...actor('단비'), speakerAliases: ['새벽'] }
  store.savePrefs(room, room.title, { ...room.prefs, guestCharacters: [guest] })
  const updated = store.savePrefs(store.room(room.id), room.title, room.prefs)
  store.releaseCharacterExclusions(room.id, updated, ['단비'])
  store.db.close()
  store = new Store(path)
  assert.deepEqual(store.characterExclusions(room.id).names, ['새벽'])
  assert.deepEqual(store.bot(bot.id).characters, bot.characters)
  assert.equal(store.room(room.id).prefs.guestCharacters, undefined)
})

test('removing a room character preserves history and suppresses only its saved names in this room', (t) => {
  const { store, bot, id, save, current, append, summarize } = setup(t, { images: [] })
  append('이슬이 배에서 내렸다.')
  const registered = summarize(record(['이슬'], edge('이슬')))
  const [guest] = registered.prefs.guestCharacters!
  const otherRoom = store.create(bot, registered, registered.count)
  const timeline = relationTimeline(store.db, id)
  assert.ok(timeline.length)
  save({ disabledCharacterIds: [guest.id] })
  assert.equal(current().prefs.guestCharacters?.[0].id, guest.id)
  const saved = { ...guest, speakerAliases: ['새벽'] }
  const image = {
    id: randomUUID(),
    expressionId: randomUUID(),
    characterId: guest.id,
    url: '/uploads/dawn.webp',
    name: 'dawn',
  }
  save({ guestCharacters: [saved], guestImages: [image] })
  const room = current()
  const merged = forRoom(bot, room.prefs)
  const next = removeActor(merged, guest.id)
  const patch = { guestCharacters: next.characters, guestImages: next.images, baseUpdated: room.updated }
  const changed = { ...saved, name: '다른 이름' }
  const namesake = { ...saved, id: randomUUID() }
  assert.equal(mergeGuests(room.prefs, patch, { guestCharacters: [changed] }).conflict, true)
  const rebased = mergeGuests(room.prefs, patch, { ...room.prefs, guestCharacters: [namesake] })
  assert.deepEqual(rebased.guestCharacters, [namesake])
  store.savePrefs(room, room.title, withGuests(bot, room.prefs, guestChangeSchema.parse(patch)))
  const after = current()
  assert.ok(!after.prefs.guestCharacters?.length)
  assert.ok(!after.prefs.disabledCharacterIds?.length)
  assert.deepEqual(after.prefs.guestImages, [
    { id: image.id, name: image.name, url: image.url, retired: true },
  ])
  assert.deepEqual(after.messages, registered.messages)
  assert.deepEqual(after.memory, registered.memory)
  assert.deepEqual(relationTimeline(store.db, id), timeline)
  assert.deepEqual(store.room(otherRoom.id).prefs.guestCharacters, [guest])
  assert.ok(!store.recordingExclusions(otherRoom.id).has('이슬'))
  assert.deepEqual(store.bot(bot.id).characters, [])
  assert.deepEqual(readActors(store.db).items, [])
  append('이슬이 새벽에게 인사했다. 소라가 다가왔다.')
  const again = summarize(record(['이슬', '새벽', '소라']))
  assert.deepEqual(
    again.prefs.guestCharacters?.map((person) => person.name),
    ['소라'],
  )
})

test('prior manual edges retain IDs and become name-only again before the supporting turn', (t) => {
  const { store, bot, id, current, append, summarize, removeLast } = setup(t)
  const start = current()
  const previous = { ...edge('이슬'), id: randomUUID() }
  store.saveMemory(start, { processed: 0, memory: { ...start.memory, relations: [previous] } }, '수동 관계')
  append('이슬이 항구에서 손을 흔들었다.')
  const after = summarize(record(['이슬'], edge('이슬', user, '동료')))
  const guest = after.prefs.guestCharacters![0]
  assert.equal(after.memory.relations[0].id, previous.id)
  const history = relationTimeline(store.db, id)
  assert.ok(history.every((item) => item.current?.fromId === guest.id))
  const early = store.create(bot, after, start.count)
  assert.ok(!early.prefs.guestCharacters?.length)
  assert.notEqual(early.memory.relations[0].id, previous.id)
  assert.deepEqual(early.memory.relations, [{ ...previous, id: early.memory.relations[0].id }])
  const late = store.create(bot, after, after.count)
  assert.deepEqual(late.prefs.guestCharacters, [guest])
  assert.equal(late.memory.relations[0].fromId, guest.id)
  assert.deepEqual(late.chunks![0].participants, [{ label: guest.name, id: guest.id }])
  const deleted = removeLast(after)
  assert.ok(!deleted.prefs.guestCharacters?.length)
  assert.deepEqual(deleted.memory.relations, [previous])
  assert.equal(store.room(late.id).memory.relations[0].fromId, guest.id)
})

test('retry and editing drop unsupported people while user-edited profiles and explicit links survive', (t) => {
  const { store, id, current, append, summarize, guests } = setup(t)
  append('은하와 소라와 미나와 채영이 모였다.')
  const before = summarize(record(['은하', '소라', '미나', '채영']))
  const [first, second, third, fourth] = before.prefs.guestCharacters!
  guests([{ ...first, role: '사용자가 적은 배역' }, second, third, fourth])
  const edited = current()
  assert.equal(edited.prefs.guestCharacters![0].firstSeenTurn, undefined)
  assert.equal(edited.prefs.guestCharacters![1].firstSeenTurn, 1)
  const linked = { ...edge(second.name), id: randomUUID(), fromId: second.id }
  store.saveMemory(
    edited,
    { processed: edited.processed, memory: { ...edited.memory, relations: [linked] } },
    '연결',
  )
  append('미나가 혼자 떠났다.')
  summarize(record(['미나']))
  store.replaceAfter(id, before.count - 1, [
    { role: 'assistant', content: '항구는 비어 있었다.' },
    ...current().messages.slice(before.count),
  ])
  assert.deepEqual(
    current().prefs.guestCharacters?.map((p) => [p.name, p.firstSeenTurn]),
    [
      ['은하', undefined],
      ['소라', undefined],
      ['미나', 2],
    ],
  )
  store.replaceAfter(id, current().count - 1, [{ role: 'assistant', content: '해가 저물었다.' }])
  assert.deepEqual(
    current().prefs.guestCharacters?.map((p) => p.name),
    ['은하', '소라'],
  )
})

test('failed registration rolls back the summary, guest, chunk, relation and processed cursor', (t) => {
  const { store, id, current, append, summarize } = setup(t)
  append('민주가 기다렸다.')
  const before = current()
  store.db.exec(`CREATE TRIGGER reject_guest BEFORE UPDATE OF prefs ON rooms
    BEGIN SELECT RAISE(ABORT, 'test rollback'); END;`)
  assert.throws(() => summarize(record(['민주'], edge('민주'))), /test rollback/)
  assert.deepEqual(current(), before)
  assert.deepEqual(relationTimeline(store.db, id), [])
})

test('a retry preview excludes guests discovered only in the answer that is being replaced', async (t) => {
  const { store, bot, append, summarize } = setup(t)
  append('<<8새벽>> 반가워요.', '8새벽을 기다린다.')
  const room = summarize(record(['8새벽']))
  const [guest] = room.prefs.guestCharacters!
  const engine = createEmbeddings()
  t.after(() => engine.clear())
  const messages = room.messages.slice(0, -1)
  const before = { ...room, ...store.at(room, messages.length) }
  const request = await compose(engine, forRoom(bot, room.prefs), before, store.settings, messages, new Map())
  assert.ok(!request.activatedCharacters.includes(guest.id))
  assert.deepEqual(store.room(room.id).prefs.guestCharacters, [guest])
})

test('work-title matching is independent of registration, and a bound namesake remains a person', (t) => {
  const { bot, current, save, append, summarize } = setup(t)
  assert.equal(useWorkTitle(bot.title), false)
  assert.equal(useWorkTitle('미소'), true)
  assert.equal(useWorkTitle('미소', { useWorkTitle: false }), false)
  assert.equal(useWorkTitle(bot.title, { useWorkTitle: true }), true)
  assert.equal(workTitleParticipant('나래', {}, [actor('가람')]), undefined)
  assert.equal(workTitleParticipant('나래', { useWorkTitle: true }, [actor('가람')]), '나래')
  assert.equal(workTitleParticipant('나래', { useWorkTitle: true }, [actor('나래')]), undefined)
  save({ autoRegisterCharacters: false, useWorkTitle: true })
  append('조용한 항구다.')
  const previous = summarize(record([bot.title], edge(bot.title)))
  assert.equal(previous.memory.relations.length, 1)
  save({ useWorkTitle: false })
  const room = current()
  const options = { ...room.prefs, contextSize: 4096 }
  const chat = buildContext(bot, room.memory, [], options)
  assert.equal(chat.memoryUsage?.relations, 0)
  const prompt = extractionPrompt(bot, room.memory, room.messages, user, 4096, options)
  const data = JSON.parse(prompt.messages[0].content)
  assert.deepEqual(data.participants, [user])
  assert.deepEqual(data.previousRelations, [])
  const actorWithTitle = actor(bot.title)
  const work = { ...bot, characters: [actorWithTitle] }
  const people = participantDirectory(work, user, undefined, true, options)
  assert.equal(people.get(bot.title)?.id, actorWithTitle.id)
  const chunks = contextChunks(room.chunks!, room.memory, 1, people, false, undefined, bot.title)
  assert.deepEqual(chunks[0].relations, [])
  const memory = { ...room.memory, relations: [{ ...room.memory.relations[0], fromId: actorWithTitle.id }] }
  assert.equal(buildContext(work, memory, [], options).memoryUsage?.relations, 1)
})

test('inactive automatic profiles do not fill chat or the minimum recording budget', (t) => {
  const { bot, current } = setup(t)
  const { memory, prefs } = current()
  const people = Array.from({ length: 250 }, (_, i) => ({
    ...actor('동행자' + i),
    ...newActivation(),
    portable: true,
    firstSeenTurn: 1,
    role: '등대지기',
  }))
  const work = { ...bot, characters: people }
  const text = '동행자249가 찾아왔다.'
  const chat = buildContext(work, memory, [{ role: 'user', content: text }], { ...prefs, contextSize: 4096 })
  assert.deepEqual(chat.activatedCharacters, [people.at(-1)!.id])
  assert.match(chat.system, /이번 배역\] 등대지기/)
  const prompt = extractionPrompt(
    work,
    memory,
    [
      { role: 'user', content: '고개를 든다.' },
      { role: 'assistant', content: text },
    ],
    user,
    1024,
  )
  const data = JSON.parse(prompt.messages[0].content)
  assert.deepEqual(data.participants, [user, '동행자249'])
  assert.equal(data.pairCount, 1)
})
