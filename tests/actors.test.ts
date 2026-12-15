import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import {
  actorProfile,
  checkActor,
  insertActor,
  removeActor,
  type ActorCard,
  type ActorOptions,
} from '../actors.ts'
import { forRoom } from '../cast.ts'
import { createApp } from '../server/app.ts'
import { readActors } from '../server/actors.ts'
import { buildContext, participants } from '../server/memory.ts'
import { Store } from '../server/store.ts'
import { type Bot, type Room } from '../shared.ts'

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
  assert.doesNotMatch(actorProfile(original), /{{char}}/)
  const bot = insertActor(work(), original, options)
  const person = bot.characters[1]
  const image = bot.images[0]
  assert.equal(image.characterId, person.id)
  assert.match(image.name, /^actor_[a-f0-9]+$/)
  const result = preview(bot)
  assert.match(result.system, /진행자는 루나/)
  assert.match(result.system, /이슬의 책. 이슬과 나/)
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

test('portable copy conflict checks cover normalized names, user, overlapping triggers, and viewpoint', () => {
  const source = { ...card(), keywords: ['진행자'], description: '1인칭으로 진행' }
  const bot = work()
  const checked = checkActor(bot, source, options, '이슬')
  assert.equal(checked.errors.length, 1)
  assert.match(checked.warnings.join(' '), /시점/)
  assert.match(checked.warnings.join(' '), /호출어/)
  assert.throws(() => insertActor(bot, source, { ...options, name: ' 루나 '.normalize('NFD') }), /이름/)
})

test('expression keys are independent across copies and immutable across manual refresh and deletion', () => {
  const source = card()
  const first = insertActor(work(), source, options)
  const id = first.characters[1].id
  first.characters[1].enabled = false
  const second = insertActor(first, source, { ...options, name: '겨울' })
  assert.notEqual(second.images[0].name, second.images[1].name)
  const refreshed = insertActor(second, { ...source, version: 2, appearance: '변경' }, options, id)
  assert.deepEqual(refreshed.images, second.images)
  assert.equal(refreshed.characters[1].enabled, false)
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
  const source = card()
  const saved = await api('actors', { ...empty, items: [source] })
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
  assert.deepEqual(room.messages, structuredClone(before.messages))
  assert.deepEqual(room.memory, before.memory)
  await api('actors', { ...revised, items: [] })
  const context = () => api(path + '/context', { content: guest.name })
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
