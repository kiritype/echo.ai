import assert from 'node:assert/strict'
import { test } from 'node:test'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { MemorySnapshot } from '../shared/types.ts'
import { ConflictError } from '../src/shared/api/api.ts'
import { latestRoom, mergeGuests, mergeMemory, mergeSession, saveRoomEdit } from '../src/chat/roomDraft.ts'
import { sessionDraft } from '../src/chat/session/sessionDraft.ts'
import { selectModel } from '../shared/models/modelChoices.ts'
import { connectedSettings } from '../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomSettings } from '../shared/models/roomModels.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'

function fixture() {
  const store = new Store(':memory:')
  try {
    store.saveBot(seeds[0])
    return store.start(seeds[0])
  } finally {
    store.db.close()
  }
}

test('a settings draft keeps other notes, title, participants and new defaults after a reply', () => {
  const room = fixture()
  const note = { id: 'first', title: '기록', content: '원본', enabled: true }
  room.prefs.notes = [note]
  const local = { ...room.prefs, persona: '수정', notes: [{ ...note, content: '작성 중' }] }
  const draft = { title: room.title, prefs: local }
  const added = { ...note, id: 'second' }
  const latest = {
    title: '새 제목',
    prefs: { ...room.prefs, notes: [note, added], disabledCharacterIds: ['one'], memoryInterval: 5 },
  }
  const merged = mergeSession(room, draft, latest)
  assert.equal(merged.conflict, false)
  assert.equal(merged.title, latest.title)
  assert.equal(merged.prefs.persona, '수정')
  assert.equal(merged.prefs.memoryInterval, 5)
  assert.deepEqual(merged.prefs.disabledCharacterIds, ['one'])
  assert.deepEqual(merged.prefs.notes, [local.notes[0], added])
  const concurrent = { ...latest, prefs: { ...latest.prefs, notes: [added] } }
  const conflict = mergeSession(room, draft, concurrent)
  assert.equal(conflict.conflict, true)
  assert.equal(conflict.prefs.notes[0].content, '작성 중')
  const off = sessionDraft(room, undefined, { autoRegisterCharacters: false })
  assert.ok(off)
  assert.equal(sessionDraft(room, off, { autoRegisterCharacters: true }), undefined)
  assert.equal(sessionDraft(room, undefined, { useWorkTitle: false })?.prefs.useWorkTitle, false)
})

test('returning to the saved local model clears an unchanged draft without masking other edits', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  db.saveBot(seeds[0])
  const base = connectedSettings(db.settings)
  db.saveSettings({ ...base, chat: { ...base.chat, model: 'first' }, separate: false })
  const room = db.start(seeds[0])
  const settings = connectedSettings(db.settings)
  const connectionId = settings.chat.connectionId!
  const second = defaultRoomModels(selectModel(settings, 'chat', { connectionId, model: 'second' }))
  const draft = sessionDraft(room, undefined, { models: second })!
  const next = connectedSettings(roomSettings(settings, draft.prefs))
  const models = defaultRoomModels(selectModel(next, 'chat', { connectionId, model: 'first' }))
  assert.equal(sessionDraft(room, draft, { models }), undefined)
  const withNote = sessionDraft(room, draft, { models, note: 'keep' })!
  assert.equal(withNote.prefs.note, 'keep')
  assert.deepEqual(withNote.prefs.models, room.prefs.models)
  for (const patch of [
    { memorySize: models.memorySize + 1 },
    { externalConsent: 'changed' },
    { chat: { ...models.chat, disableReasoning: true } },
  ])
    assert.ok(sessionDraft(room, draft, { models: { ...models, ...patch } }))
})

test('turning Vertex search on then off clears an otherwise unchanged room draft', () => {
  const room = fixture()
  room.prefs.searchChat = true
  const on = sessionDraft(room, undefined, {
    vertexSearchChat: { connectionId: 'vtx', baseUrl: vertexUrl('echo-example', 'global') },
  })
  assert.ok(on)
  assert.equal(on.prefs.searchChat, true)
  assert.equal(sessionDraft(room, on, { vertexSearchChat: false }), undefined)
})

test('OpenRouter search changes stay in the room draft and clearing them preserves Google search', () => {
  const room = fixture()
  room.prefs.searchChat = true
  const on = sessionDraft(room, undefined, { openRouterSearchChat: { connectionId: 'or', engine: 'auto' } })
  assert.ok(on)
  const changed = sessionDraft(room, on, { openRouterSearchChat: { connectionId: 'or', engine: 'exa' } })
  assert.ok(changed)
  assert.deepEqual(changed.prefs.openRouterSearchChat, { connectionId: 'or', engine: 'exa' })
  assert.equal(changed.prefs.searchChat, true)
  assert.equal(room.prefs.openRouterSearchChat, undefined)
  assert.equal(sessionDraft(room, changed, { openRouterSearchChat: false }), undefined)
})

test('automatic recording preserves local edits, new evidence, ID binding and the processed position', () => {
  const edge = { id: 'r', from: '나', to: '두리', label: '이웃', detail: '' }
  const fact = { id: 'f', keywords: [], content: '정원', pinned: false }
  const base: MemorySnapshot = { processed: 2, memory: { summary: '', facts: [fact], relations: [edge] } }
  const local = {
    processed: 2,
    memory: {
      summary: '내 메모',
      facts: [],
      relations: [{ ...edge, label: '동료' }],
    },
  }
  const found = { ...fact, id: 'new', content: '열쇠' }
  const latest = {
    processed: 4,
    memory: {
      summary: '',
      facts: [fact, found],
      relations: [
        { ...edge, toId: 'guest' },
        { ...edge, id: 'reverse', from: '두리', to: '나' },
      ],
    },
  }
  const merged = mergeMemory(base, local, latest)
  assert.equal(merged.conflict, false)
  assert.equal(merged.processed, 4)
  assert.equal(merged.memory.summary, '내 메모')
  assert.deepEqual(merged.memory.facts, [found])
  assert.equal(merged.memory.relations.length, 2)
  assert.equal(merged.memory.relations[0].toId, 'guest')
  assert.equal(merged.memory.relations[0].label, '동료')
  assert.equal(mergeMemory(base, local, latest, true).conflict, true)
  latest.memory.relations[0].label = '친구'
  const conflict = mergeMemory(base, local, latest)
  assert.equal(conflict.conflict, true)
  assert.equal(conflict.memory.relations[0].label, '동료')
  assert.equal(conflict.memory.relations[0].toId, 'guest')
  assert.equal(latest.memory.relations[0].label, '친구')
})

test('editing a guest retains newly discovered people and detects edits to the same guest', () => {
  const guest = { id: 'one', name: '하나', avatar: '', description: '' }
  const other = { ...guest, name: '두리', id: 'two', firstSeenTurn: 2 }
  const local = { ...guest, description: '수정' }
  const before = { guestCharacters: [guest] }
  const draft = { guestCharacters: [local] }
  const latest = { guestCharacters: [guest, other] }
  const merged = mergeGuests(before, draft, latest)
  assert.equal(merged.conflict, false)
  assert.deepEqual(merged.guestCharacters, [local, other])
  assert.equal(mergeGuests(before, draft, { guestCharacters: [other] }).conflict, true)
})

test('a late settings response or recent page cannot replace a newer complete room', () => {
  const current = fixture()
  const stale = { ...current, updated: current.updated - 1, messages: [] }
  const recent = { ...current, partial: true as const, messages: [] }
  assert.equal(latestRoom(current, stale), current)
  assert.equal(latestRoom(current, recent), current)
  assert.equal(latestRoom(recent, current), current)
  assert.equal(latestRoom(stale, current), current)
})

test('a stale version retries only a non-conflicting edit against the new transcript, at most once', async () => {
  const room = fixture()
  const fresh = { ...room, updated: room.updated + 1, count: room.count + 2 }
  const draft = { title: room.title, prefs: { ...room.prefs, persona: '새 역할' } }
  const attempts: number[] = []
  const save = (forceConflict = false) =>
    saveRoomEdit(
      room,
      draft,
      async (target, next) => {
        attempts.push(target.count)
        assert.equal(next.prefs.persona, '새 역할')
        if (target === room || forceConflict) throw new ConflictError('stale')
      },
      (latest) => mergeSession(room, draft, latest),
      async () => fresh,
    )
  await save()
  assert.deepEqual(attempts.splice(0), [room.count, fresh.count])
  await assert.rejects(save(true), ConflictError)
  assert.deepEqual(attempts.splice(0), [room.count, fresh.count])
  fresh.prefs = { ...room.prefs, persona: '다른 창' }
  await assert.rejects(save(), ConflictError)
  assert.deepEqual(attempts, [room.count])
})
