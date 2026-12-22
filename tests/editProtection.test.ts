import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { createApp } from '../server/app.ts'
import { Store } from '../server/storage/store.ts'
import type { Bot, Library, Room } from '../shared/types.ts'
import { changes } from '../src/editor/editorState.ts'
import { sessionDraft } from '../src/chat/session/sessionDraft.ts'
import { pendingTurns } from '../src/chat/memory/memorySchedule.ts'
import { prepareDraft } from '../src/editor/editorDraft.ts'
import { parseCharacters } from '../src/editor/characters/characterFiles.ts'
import { parseLore } from '../src/editor/lore/loreFiles.ts'
import { checkImportSize, checkWorkSize, workBodyLimit } from '../shared/works/size.ts'

function work(): Bot {
  return {
    id: randomUUID(),
    title: '작품',
    description: '',
    prompt: '처음',
    greeting: '첫 장면',
    cover: '',
    tags: [],
    characters: [],
    components: [],
    lore: [],
    images: [],
  }
}

async function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-edit-'))
  const db = new Store(':memory:')
  const { app } = createApp(temp.path, { store: db })
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    db.db.close()
    temp.remove()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  async function api<T = Library>(path: string, body?: unknown, status = 200): Promise<T> {
    const response = await fetch(
      base + path,
      body === undefined
        ? undefined
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          },
    )
    const data = await response.json()
    assert.equal(response.status, status, data.error)
    return data
  }
  return { api, db }
}

test('an opening or unfinished question cannot trigger a summary job', async (t) => {
  const { db, api } = await fixture(t)
  const bot = work()
  db.saveBot(bot)
  const room = db.start(bot)
  assert.equal(pendingTurns(room), 0)
  const result = await api<{ error: string }>('rooms/' + room.id + '/summarize', { background: true }, 400)
  assert.match(result.error, /새로 요약할 문답/)
  assert.deepEqual(await api('jobs'), [])
  room.messages.push({ role: 'user', content: '질문' })
  assert.equal(pendingTurns(room), 0)
  room.messages.push({ role: 'assistant', content: '대답' })
  assert.equal(pendingTurns(room), 1)
  assert.equal(pendingTurns(room, 2), 1)
  assert.equal(pendingTurns(room, 3), 0)
})

test('restoring every session setting clears the draft without rebasing a stale edit', async (t) => {
  const { db } = await fixture(t)
  const bot = work()
  db.saveBot(bot)
  const room = db.start(bot)
  const { fontSize } = room.prefs
  const edit = sessionDraft(room, undefined, { fontSize: fontSize + 1 })
  assert.ok(edit)
  const renamed = sessionDraft(room, edit, { fontSize }, '임시 이름')
  assert.ok(renamed)
  assert.equal(sessionDraft(room, renamed, { textColors: {} }, room.title), undefined)
  const latest = { ...room, updated: room.updated + 1, title: '새 이름' }
  assert.equal(sessionDraft(latest, renamed, { fontSize })?.updated, room.updated)
})

test('small imports fit into an existing work over 6 MiB and file limits stay independent', async (t) => {
  const { db, api } = await fixture(t)
  const bot = work()
  const MiB = 1024 * 1024
  bot.characters = parseCharacters(
    JSON.stringify(
      Array.from({ length: 22 }, (_, i) => ({
        name: '인물' + i,
        description: '가'.repeat(99000),
      })),
    ),
    [],
  )
  assert.ok(Buffer.byteLength(JSON.stringify(bot)) > 6 * MiB)
  db.saveBot(bot)
  const extra = parseCharacters('[{"name":"작가","description":"추가"}]', bot.characters)
  const lore = parseLore('[{"title":"예시","keywords":["강"],"content":"한 줄"}]')
  const draft = prepareDraft(bot, { ...bot, characters: [...bot.characters, ...extra], lore })
  const body = { ...draft, baseUpdated: db.workCard(bot.id).updated }
  checkWorkSize(body)
  await api('bots?view=cards', body)
  assert.equal(db.bot(bot.id).characters.length, 23)
  assert.equal(db.bot(bot.id).lore.length, 1)
  checkImportSize('캐릭터', 6 * MiB)
  checkImportSize('로어북', 12 * MiB)
  assert.throws(() => checkImportSize('캐릭터', 6 * MiB + 1), /6MiB.*1바이트/)
  assert.throws(() => checkImportSize('로어북', 12 * MiB + 2), /12MiB.*2바이트/)
  assert.throws(() => checkWorkSize('a'.repeat(workBodyLimit - 1)), /32MiB.*1바이트/)
})

test('a room starts only from the work version shown in the opening preview', async (t) => {
  const { api, db } = await fixture(t)
  const bot = work()
  const path = 'bots/' + bot.id + '/rooms'
  db.saveBot(bot)
  const workUpdated = db.workCard(bot.id).updated
  db.saveBot({ ...bot, greeting: '바뀐 장면' })
  await api(path, { workUpdated }, 409)
  assert.equal(db.library().rooms.length, 0)
  const latest = db.workCard(bot.id)
  const room = await api<Room>(path, { workUpdated: latest.updated })
  assert.equal(room.messages[0].content, latest.greeting)
  db.deleteRoom(room.id)
  db.deleteBot(bot.id)
  await api(path, { workUpdated: latest.updated }, 409)
  assert.equal(db.library().rooms.length, 0)
})

test('the image key prompt switch participates in history and dirty state with its legacy default', () => {
  const original = work()
  const on = { ...original, autoImageKeys: true }
  const off = { ...original, autoImageKeys: false }
  assert.deepEqual(changes(off, original), ['프롬프트'])
  assert.deepEqual(changes(on, off), ['프롬프트'])
  assert.deepEqual(changes(on, original), [])
  assert.deepEqual(changes(original, on), [])
})

test('two work editors cannot overwrite or resurrect an older saved copy', async (t) => {
  const { db, api } = await fixture(t)
  const path = 'bots?view=cards'
  const draft = work()
  await api(path, draft, 400)
  const created = await api(path, { ...draft, baseUpdated: null })
  const baseUpdated = created.bots[0].updated
  const first = await api(path, { ...draft, prompt: '최신', baseUpdated })
  assert.ok(first.bots[0].updated > baseUpdated)
  const second = { ...draft, title: '다른 제목', baseUpdated }
  await api(path, second, 409)
  await api(path, { ...draft, baseUpdated: null }, 409)
  assert.equal(db.bot(draft.id).prompt, '최신')
  assert.equal(db.bot(draft.id).title, draft.title)
  assert.equal(db.history('bot:' + draft.id).length, 2)
  const saved = await api(path, {
    ...first.bots[0],
    baseUpdated: first.bots[0].updated,
    autoImageKeys: false,
  })
  assert.equal(saved.bots[0].autoImageKeys, false)
  assert.equal(db.bot(draft.id).autoImageKeys, false)
  const remove = 'bots/' + draft.id + '/delete'
  await api(remove, {}, 400)
  await api(remove, { baseUpdated }, 409)
  assert.equal(db.bot(draft.id).prompt, '최신')
  assert.equal(db.history('bot:' + draft.id).length, 3)
  await api(remove, { baseUpdated: saved.bots[0].updated })
  await api(path, second, 409)
  assert.equal(db.library().bots.length, 0)
})

test('deletion needs a fresh version even when a different window changes the room', async (t) => {
  const { db, api } = await fixture(t)
  const bot = work()
  db.saveBot(bot)
  const baseUpdated = db.workCard(bot.id).updated
  const room = await api<Room>('bots/' + bot.id + '/rooms', {})
  const path = 'rooms/' + room.id + '/delete?view=cards'
  await api('bots/' + bot.id + '/delete', { baseUpdated }, 400)
  await api(path, {}, 400)
  const changed = db.savePrefs(room, '다른 창에서 변경', room.prefs)
  await api(path, { baseUpdated: room.updated }, 409)
  assert.equal(db.room(room.id).title, '다른 창에서 변경')
  db.replaceAfter(room.id, room.count, [
    { role: 'user', content: '새 질문' },
    { role: 'assistant', content: '새 답변' },
  ])
  await api(path, { baseUpdated: changed }, 409)
  const latest = db.room(room.id)
  assert.equal(latest.messages.at(-1)?.content, '새 답변')
  await api(path, { baseUpdated: latest.updated })
  assert.equal(db.library().rooms.length, 0)
})

test('only the current global settings revision can update settings or model assignments', async (t) => {
  const { api, db } = await fixture(t)
  const current = await api('library?view=cards')
  const baseRevision = current.settingsRevision
  assert.ok(baseRevision)
  assert.equal((await api('library')).settingsRevision, baseRevision)
  const path = 'settings?view=cards'
  await api(path, current.settings, 400)
  const first = await api(path, {
    ...current.settings,
    baseRevision,
    platformPrompt: '새 기본 지침',
  })
  assert.ok(first.settingsRevision && first.settingsRevision !== baseRevision)
  const second = { ...current.settings, baseRevision, interval: 8 }
  await api(path, second, 409)
  assert.deepEqual((await api('library')).settings, first.settings)
  assert.equal(second.platformPrompt, current.settings.platformPrompt)
  const saved = await api(path, {
    ...first.settings,
    baseRevision: first.settingsRevision,
    interval: 8,
  })
  assert.equal(saved.settings.platformPrompt, '새 기본 지침')
  assert.equal(saved.settings.interval, 8)
  assert.ok(!('baseRevision' in db.settings) && !('settingsRevision' in db.settings))
})

test('unchanged edits preserve memory, timestamps, chunks and sources. Branches require the selected version', async (t) => {
  const { db, api } = await fixture(t)
  const bot = work()
  db.saveBot(bot)
  const { id, count } = db.start(bot)
  db.replaceAfter(id, count, [
    { role: 'user', content: '질문' },
    { role: 'assistant', content: '기존\r\n답변' },
  ])
  const initial = db.room(id)
  db.saveMemory(
    initial,
    {
      memory: { ...initial.memory, summary: '직접 작성' },
      processed: initial.processed,
    },
    '수동 메모',
    'manual',
    [
      {
        turn: 1,
        source: 'model',
        summary: '턴 요약',
        keywords: [],
        characters: [],
        factIds: [],
        relations: [],
      },
    ],
  )
  const pos = initial.count - 1
  const answerId = initial.messageIds![pos]
  db.showSources(id, answerId, {
    sources: [{ title: '출처', uri: 'https://example.invalid/' }],
  })
  const before = db.room(id)
  const history = db.history('room:' + id)
  const path = 'rooms/' + id
  const edit = { baseUpdated: before.updated, pos }
  assert.ok(before.processed <= pos && before.memoryPosition! > pos)
  for (const content of ['기존\r\n답변', '  기존\n답변\n']) {
    const unchanged = await api<Room>(path + '/edit', { ...edit, content })
    assert.equal(unchanged.updated, before.updated)
    assert.deepEqual(db.room(id), before)
    assert.deepEqual(db.history('room:' + id), history)
  }
  const changed = await api<Room>(path + '/edit', {
    ...edit,
    content: '다른 답변',
  })
  assert.notEqual(changed.updated, before.updated)
  assert.equal(changed.messageIds![pos], answerId)
  assert.notEqual(changed.memory.summary, before.memory.summary)
  const selection = {
    count: before.count,
    answerId,
    baseUpdated: before.updated,
  }
  await api(path + '/branch', selection, 409)
  await api(path + '/branch', { ...selection, baseUpdated: changed.updated, answerId: randomUUID() }, 409)
  assert.equal(db.library().rooms.length, 1)
  const branch = await api<Room>(path + '/branch', {
    ...selection,
    baseUpdated: changed.updated,
  })
  assert.equal(branch.messages.at(-1)?.content, '다른 답변')
})
