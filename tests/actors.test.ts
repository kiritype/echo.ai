import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import {
  actorProfile,
  matchesActor,
  checkActor,
  insertActor,
  removeActor,
  type ActorCard,
  type ActorOptions,
} from '../shared/characters/actors.ts'
import { forRoom } from '../shared/characters/cast.ts'
import { createApp } from '../server/app.ts'
import { readActors, saveActors } from '../server/works/actors.ts'
import { actorChanged } from '../src/vault/characters/actorDraft.ts'
import { buildContext } from '../server/memory/memory.ts'
import { participants } from '../server/memory/prompt.ts'
import { Store } from '../server/storage/store.ts'
import type { Bot, Room } from '../shared/types.ts'

const options: ActorOptions = {
  name: '이슬',
  group: '방송부',
  role: '{{self}}은 새 작가다.',
  expressionMode: 'auto',
}
function card(): ActorCard {
  return {
    id: randomUUID(),
    version: 1,
    folderId: null,
    name: '슬기',
    avatar: '',
    description: '{{char}}의 책. {{self}}과 {{user}}.',
    personality: '신중함',
    appearance: '짧은 머리',
    speech: '조용한 목소리',
    examples: '여기 있어.',
    keywords: ['작가님'],
    always: false,
    scanTurns: 2,
    includeOpening: false,
    expressions: [
      {
        id: randomUUID(),
        url: '/uploads/one.webp',
        emotion: '미소',
        outfit: '평상복',
        description: '기쁠 때',
      },
    ],
  }
}
test('restored actor fields do not dirty the editor or invalidate an open library', (t) => {
  const { db } = new Store(':memory:')
  t.after(() => db.close())
  const item = { ...card(), speakerAliases: ['별명'] }
  const saved = saveActors(db, { ...readActors(db), items: [item] })
  assert.equal(actorChanged(item, { ...item, name: ' 슬기 ', keywords: ['작가님', '작가님'] }), false)
  assert.equal(actorChanged(item, { ...item, speakerAliases: [] }), true)
  assert.equal(actorChanged(item, structuredClone(item)), false)
  assert.deepEqual(saveActors(db, structuredClone(saved)), saved)
  const changed = saveActors(db, { ...saved, items: [{ ...item, personality: '침착함' }] })
  assert.equal(changed.revision, saved.revision + 1)
  assert.equal(changed.items[0].version, 2)
  assert.throws(() => saveActors(db, saved), /보관함이 변경/)
})

test('actor search matches the display label, speaker aliases, keywords and profile without changing activation', () => {
  const item = { ...card(), speakerAliases: ['별명'] }
  const before = structuredClone(item)
  for (const word of ['표시명', '슬기', '별명', '작가님', '신중함', '짧은', '목소리', '여기', '책'])
    assert.equal(matchesActor(item, '표시명', word), true, word)
  assert.equal(matchesActor(item, undefined, '없는단어'), false)
  assert.deepEqual(item, before)
})

test('library namesakes keep separate UUIDs, edits, versions, and deletions', (t) => {
  const { db } = new Store(':memory:')
  t.after(() => db.close())
  const a = card()
  const b = { ...card(), description: '두 번째 원본' }
  const stored = saveActors(db, { ...readActors(db), items: [a, b] })
  const updated = saveActors(db, { ...stored, items: [b, { ...a, description: '첫 번째만 수정' }] })
  assert.deepEqual(updated.items.map((i) => [i.id, i.name, i.version]), [
    [b.id, a.name, 1],
    [a.id, a.name, 2],
  ])
  assert.throws(() => saveActors(db, { ...updated, items: [a, a] }), /ID/)
  saveActors(db, { ...updated, items: [b] })
  assert.deepEqual(readActors(db).items, [b])
})

function work(): Bot {
  return {
    id: randomUUID(),
    title: '심야 방송',
    description: '',
    prompt: '진행자는 {{char}}. 3인칭으로 쓴다.',
    greeting: '작가님, 환영합니다.',
    characters: [{ id: 'lead', name: '루나', avatar: '', description: '진행자', keywords: ['진행자'] }],
    cover: '',
    tags: [],
    lore: [],
    images: [],
    components: [],
  }
}
function preview(bot: Bot, input = '작가님을 찾는다.') {
  return buildContext(
    bot,
    { summary: '', facts: [], relations: [] },
    [
      { role: 'assistant', content: bot.greeting },
      { role: 'user', content: input },
    ],
    { platformPrompt: '기본 규칙', userName: '나', persona: '', contextSize: 6000 },
  )
}

test('Markdown stays editable and uses only the written template, while updates retain role-specific links', () => {
  const template = '![](/images/이슬/1/상황코드.png)'
  const raw = '  ## 성격\n\n조용함  \n' + template + '\n'
  const assets = Array.from({ length: 200 }, (_, i) => ({
    path: '이슬/1/' + (i + 1) + '.png',
    url: '/uploads/image' + i + '.webp',
  }))
  const original = {
    ...card(),
    description: raw,
    assets,
    expressions: [],
    appearance: '',
    personality: '',
    speech: '',
    examples: '',
  }
  assert.equal(actorProfile(original), raw)
  const bot = insertActor(work(), original, options)
  const person = bot.characters[1]
  assert.equal(person.assets?.length, 200)
  const text = preview(bot).system
  assert.ok(text.includes(raw))
  assert.doesNotMatch(text, /\/uploads\/|\/95\.png/)
  assert.doesNotMatch(preview(bot, '잠든다').system, /\/images\//)
  assert.doesNotMatch(preview({ ...bot, prompt: '그림 금지' }).system, /\/images\//)
  assert.doesNotMatch(
    preview(insertActor(work(), original, { ...options, expressionMode: 'off' })).system,
    /\/images\//,
  )
  const roleAsset = { path: '방송/대기.png', url: '/uploads/wait.webp' }
  person.assets!.push(roleAsset)
  const revised = insertActor(bot, original, { ...options, role: '![](/images/방송/대기.png)' }, person.id)
  assert.ok(revised.characters[1].assets?.some((a) => a.url === roleAsset.url))
  assert.equal(original.description, raw)
  assert.equal(original.assets.length, 200)
})

test('portable profiles keep their identity and respect triggers, mute, role, lead and expression format', () => {
  const original = card()
  assert.match(actorProfile(original), /{{char}}의 책. {{self}}과 {{user}}/)
  const bot = insertActor(work(), original, options)
  const person = bot.characters[1]
  const image = bot.images[0]
  assert.equal(image.characterId, person.id)
  assert.match(image.name, /^actor_[a-f0-9]+$/)
  const result = preview(bot)
  assert.match(result.system, /진행자는 심야 방송/)
  assert.match(result.system, /심야 방송의 책. 이슬과 나/)
  assert.match(result.system, /이슬은 새 작가다/)
  assert.ok(result.system.includes('{{img::' + image.name + '}}'))
  assert.doesNotMatch(result.system, /uploads|one\.webp/)
  assert.doesNotMatch(preview(bot, '안녕').system, /이슬|미소/)
  const muted = forRoom(bot, { disabledCharacterIds: [person.id] })
  assert.doesNotMatch(preview(muted).system, /이슬|미소/)
  assert.deepEqual(participants(muted, '나'), ['나', '루나'])
  assert.match(preview(forRoom(bot, { disabledCharacterIds: ['lead'] })).system, /진행자는 심야 방송/)
  for (const prompt of [
    '이미지 출력 금지',
    '텍스트만 출력',
    'Output JSON only',
    '<Asset c="C001"/>',
    'no images',
  ]) {
    const text = preview({ ...bot, prompt }).system
    assert.match(text, /이슬/)
    assert.doesNotMatch(text, /actor_|미소/)
  }
  const off = insertActor(work(), original, { ...options, expressionMode: 'off' })
  assert.doesNotMatch(preview(off).system, /actor_/)
})

test('work title, local copy and persona remain distinct in roles, expressions and linked lore', () => {
  const source = card()
  const names = '{{USER}} · {{char}} · {{self}}'
  source.description = names
  source.expressions[0].description = names
  const bot = insertActor(work(), source, { ...options, role: names })
  const copy = bot.characters[1]
  assert.ok(copy.description.startsWith(names))
  assert.equal(preview(bot).system.match(/나 · 심야 방송 · 이슬/g)?.length, 3)
  bot.lore.push({
    id: 'linked',
    characterId: copy.id,
    title: '연결한 인물',
    content: names,
    enabled: true,
    always: false,
    keywords: ['{{self}}'],
  })
  assert.match(preview(bot, '이슬을 찾아보자').system, /연결한 인물.*나 · 심야 방송 · 이슬/)
  bot.lore = []
  copy.description = '{{self}} · {{self}}'
  assert.match(preview(bot).system, /이슬 · 이슬/)
  assert.equal(copy.description, '{{self}} · {{self}}')
})

test('a relevant expression beyond the initial eight is still offered within the prompt budget', () => {
  const source = card()
  source.expressions = Array.from({ length: 10 }, (_, i) => ({
    ...source.expressions[0],
    id: randomUUID(),
    emotion: i === 9 ? '놀람' : '미소',
  }))
  const bot = insertActor(work(), source, options)
  const result = preview(bot, '작가님, 놀람')
  assert.match(result.system, /놀람/)
  assert.equal(result.system.match(/{{img::actor_/g)?.length, 8)
})

test('portable copies warn for matching names and triggers but still reject a matching persona', () => {
  const source = { ...card(), keywords: ['진행자'], description: '1인칭으로 진행' }
  const bot = work()
  const checked = checkActor(bot, source, options, '이슬')
  assert.equal(checked.errors.length, 1)
  assert.match(checked.errors[0], /페르소나/)
  assert.match(checked.warnings.join(' '), /시점/)
  assert.match(checked.warnings.join(' '), /호출어/)
  const same = { ...options, name: ' 루나 '.normalize('NFD') }
  const namesake = checkActor(bot, card(), same, '나')
  assert.deepEqual(namesake.errors, [])
  assert.match(namesake.warnings.join(' '), /호출어/)
  assert.match(checkActor(bot, source, same, '루나').errors.join(' '), /페르소나/)
  assert.throws(() => insertActor(bot, source, { ...options, name: ' ' }), /이름/)
  const added = insertActor(bot, source, same)
  assert.equal(added.characters[1].name, same.name.trim())
  assert.notEqual(added.characters[1].id, bot.characters[0].id)
  assert.deepEqual(added.characters[0], bot.characters[0])
})

test('expression keys are independent across copies and immutable across manual refresh and deletion', () => {
  const source = card()
  const first = insertActor(work(), source, options)
  const id = first.characters[1].id
  first.characters[1].enabled = false
  const second = insertActor(first, source, options)
  const namesake = second.characters[2]
  assert.notEqual(namesake.id, id)
  assert.equal(namesake.name, options.name)
  assert.notEqual(second.images[0].name, second.images[1].name)
  const refreshed = insertActor(second, { ...source, version: 2, appearance: '변경' }, options, id)
  assert.deepEqual(refreshed.images, second.images)
  assert.equal(refreshed.characters[1].enabled, false)
  assert.deepEqual(refreshed.characters[2], namesake)
  const next = insertActor(
    refreshed,
    { ...source, version: 3, expressions: [{ ...source.expressions[0], url: '/uploads/two.webp' }] },
    options,
    id,
  )
  assert.equal(next.images[0].retired, true)
  assert.equal(next.images[0].url, '/uploads/one.webp')
  assert.notEqual(next.images[0].name, next.images[2].name)
  const removed = removeActor(next, id)
  assert.equal(removed.images[2].retired, true)
  assert.deepEqual(removed.characters[1], namesake)
  assert.equal(removed.images[1].characterId, namesake.id)
  assert.ok(!preview(removed).system.includes(removed.images[0].name))
  const db = new Store(':memory:')
  try {
    db.saveBot(next)
    db.saveBot(first)
    const restored = db.bot(first.id) as Bot
    assert.ok(restored.images.some((i) => i.retired && i.name === next.images[2].name))
    assert.throws(
      () => db.saveBot({ ...first, images: [{ ...first.images[0], url: '/uploads/three.webp' }] }),
      /참조키/,
    )
  } finally {
    db.db.close()
  }
})

test('an existing v2 work and conversation survive additive upgrade, room changes, branch, delete and restart', async (t) => {
  const base = resolve(tmpdir())
  const dir = await mkdtemp(join(base, 'echo-actors-'))
  const filename = join(dir, 'echo.sqlite')
  const old = new Store(filename)
  const bot = work()
  old.saveBot(bot)
  const original = old.start(bot)
  old.replaceAfter(original.id, 1, [
    { role: 'user', content: '첫 입력' },
    { role: 'assistant', content: '이전 대화' },
  ])
  const before = old.room(original.id)
  old.db.exec('DROP TABLE actor_library')
  old.db.close()
  const { app, db } = createApp(dir)
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    await server[Symbol.asyncDispose]()
    db.db.close()
    assert.equal(dirname(dir), base)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port + '/api/'
  async function api(path: string, body?: unknown, expected = 200) {
    const response = await fetch(
      url + path,
      body === undefined
        ? {}
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    )
    const data = await response.json()
    assert.equal(response.status, expected, path + ' ' + data.error)
    return data
  }
  const path = 'rooms/' + original.id
  assert.deepEqual(db.room(original.id), before)
  const empty = await api('actors')
  assert.deepEqual(empty, { revision: 1, items: [], folders: [] })
  const source = { ...card(), includeName: false }
  await api('actors', { ...empty, items: [source, source] }, 400)
  const namesake = { ...card(), description: '별도의 원본' }
  const saved = await api('actors', { ...empty, items: [source, namesake] })
  assert.deepEqual((await api('actors')).items, [source, namesake])
  await api('actors', empty, 400)
  await api('actors', { ...saved, items: [{ ...source, avatar: 'https://example.com/avatar.webp' }] }, 400)
  const folder = { id: randomUUID(), name: '내 인물' }
  const moved = await api('actors', {
    ...saved,
    folders: [folder],
    items: [{ ...source, folderId: folder.id }],
  })
  assert.equal(moved.items[0].version, 1)
  const revised = await api('actors', { ...moved, items: [{ ...source, personality: '새 설정' }] })
  assert.equal(revised.items[0].version, 2)
  const staged = insertActor(bot, source, options)
  const guest = staged.characters[1]
  const patch = { baseUpdated: before.updated, guestCharacters: [guest], guestImages: staged.images }
  await api(path + '/guests', { ...patch, guestCharacters: [{ ...guest, name: before.prefs.userName }] }, 400)
  let room: Room = await api(path + '/guests', patch)
  await api(path + '/guests', patch, 400)
  await api('bots', staged, 400)
  await api(
    path + '/prefs',
    { title: '테스트', baseUpdated: room.updated, prefs: { ...room.prefs, userName: guest.name } },
    400,
  )
  room = await api(path + '/prefs', {
    title: '테스트',
    baseUpdated: room.updated,
    prefs: { ...room.prefs, guestCharacters: [], guestImages: [], note: '메모' },
  })
  assert.equal(room.prefs.guestCharacters?.length, 1)
  assert.equal(room.prefs.guestCharacters?.[0].includeName, false)
  assert.deepEqual(room.messages, structuredClone(before.messages))
  assert.deepEqual(room.memory, before.memory)
  await api('actors', { ...revised, items: [] })
  const byName = await api(path + '/context', { content: guest.name })
  assert.doesNotMatch(byName.system, /신중함/)
  const context = () => api(path + '/context', { content: '작가님' })
  const active = await context()
  assert.match(active.system, /신중함/)
  assert.doesNotMatch(active.system, /새 설정/)
  assert.ok(active.system.includes(staged.images[0].name))
  const another = await api('bots/' + bot.id + '/rooms', {})
  assert.equal(another.prefs.guestCharacters, undefined)
  assert.deepEqual(db.bot(bot.id), bot)
  const disabled = await api(path + '/cast', { ids: [guest.id], enabled: false, baseUpdated: room.updated })
  assert.doesNotMatch((await context()).system, /신중함/)
  const branch: Room = await api(path + '/branch', { count: room.count })
  assert.deepEqual(branch.prefs.guestCharacters, room.prefs.guestCharacters)
  assert.deepEqual(branch.prefs.disabledCharacterIds, [guest.id])
  const removed = await api(path + '/guests', {
    guestCharacters: [],
    guestImages: [],
    baseUpdated: disabled.updated,
  })
  assert.equal(removed.prefs.guestImages[0].retired, true)
  assert.deepEqual(removed.prefs.disabledCharacterIds, [])
  const reopened = new Store(filename)
  try {
    assert.deepEqual(reopened.room(original.id).messages, before.messages)
    assert.deepEqual(structuredClone(reopened.room(branch.id)), branch)
    assert.deepEqual(readActors(reopened.db).items, [])
    assert.deepEqual(reopened.db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    reopened.db.close()
  }
})
