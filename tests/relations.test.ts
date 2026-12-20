import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import type { Memory, Turn } from '../shared/types.ts'
import { relationTimeline } from '../server/memory/relations.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'

const meeting = {
  id: randomUUID(),
  from: '유진',
  to: '이루나',
  toId: 'lead',
  label: '낯선 사람',
  detail: '첫 방송',
}
const trusted = { ...meeting, label: '친구', detail: '함께 비밀을 지켰다.' }
const reverse = { id: randomUUID(), from: '이루나', fromId: 'lead', to: '유진', label: '청취자', detail: '' }
const exchange: Turn[] = [
  { role: 'user', content: '안녕' },
  { role: 'assistant', content: '반가워' },
]

function fixture(t: TestContext, greeting = '여기는 라디오 방송국입니다.') {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = { ...seeds[0], id: randomUUID(), greeting }
  store.saveBot(bot)
  const { id } = store.create(bot)
  function record(relations: Memory['relations'], processed: number, source: 'manual' | 'model' = 'manual') {
    const note = source === 'model' ? `모델 요약 · 메시지 ${processed}개까지` : '직접 편집'
    const memory = { summary: note, facts: [], relations }
    store.saveMemory(store.room(id), { memory, processed }, note, source)
  }
  const timeline = (roomId = id) => relationTimeline(store.db, roomId)
  return { store, bot, id, record, timeline }
}

test('model changes use the processed position, manual ones use the live count, reordered rows are unchanged', (t) => {
  const { store, id, record, timeline } = fixture(t)
  assert.deepEqual(timeline(), [])
  store.replaceAfter(id, 1, [...exchange, ...exchange])
  record([meeting, reverse], 3, 'model')
  record([reverse, meeting], 3)
  record([reverse, trusted], 3)
  const changed = { ...trusted, detail: '함께 여행을 떠났다.' }
  record([reverse, changed], 5, 'model')

  const events = timeline()
  assert.equal(events.length, 4)
  const versions = store.history('room:' + id)
  assert.deepEqual(
    events.map((e) => [e.position, e.turn, e.note]),
    [
      [5, 2, versions[0].note],
      [5, 2, '직접 편집'],
      [3, 1, '모델 요약 · 메시지 3개까지'],
      [3, 1, '모델 요약 · 메시지 3개까지'],
    ],
  )
  assert.deepEqual([events[0].id, events[0].date], [versions[0].id, versions[0].date])
  assert.deepEqual([events[0].previous, events[0].current], [trusted, changed])
  assert.deepEqual([events[1].previous, events[1].current], [meeting, trusted])
  assert.ok(events.slice(2).every((e) => e.previous === null))
  assert.deepEqual(new Set(events.slice(2).map((e) => e.current?.id)), new Set([meeting.id, reverse.id]))
})

test('rename, direction swap and deletion preserve identity, including before the first user turn', (t) => {
  const { store, id, record, timeline } = fixture(t, '')
  record([meeting], 0)
  store.replaceAfter(id, 0, exchange)
  const renamed = { ...meeting, from: '이안' }
  const { toId, ...edge } = renamed
  const swapped = { ...edge, from: renamed.to, fromId: toId, to: renamed.from }
  record([renamed], 1, 'model')
  record([swapped], 1)
  record([], 1)
  assert.deepEqual(
    timeline().map((e) => [e.position, e.turn, e.previous, e.current]),
    [
      [2, 1, swapped, null],
      [2, 1, renamed, swapped],
      [1, 1, meeting, renamed],
      [0, 0, null, meeting],
    ],
  )
})

test('a partial extraction cannot move an earlier manual relationship back in time', (t) => {
  const { store, bot, id, record, timeline } = fixture(t)
  store.replaceAfter(id, 1, [...exchange, ...exchange])
  record([meeting], 1, 'model')
  record([meeting, reverse], 1)
  store.replaceAfter(id, 5, exchange)
  record([trusted, reverse], 3, 'model')
  assert.deepEqual(
    timeline().map((e) => [e.position, e.turn]),
    [
      [5, 2],
      [5, 2],
      [1, 0],
    ],
  )
  const early = store.create(bot, store.room(id), 3)
  const firstId = early.memory.relations[0].id
  assert.notEqual(firstId, meeting.id)
  assert.deepEqual(early.memory.relations, [{ ...meeting, id: firstId }])
  assert.deepEqual(
    timeline(early.id).map((e) => e.current),
    early.memory.relations,
  )
  const later = store.create(bot, store.room(id), 5)
  const [forwardId, reverseId] = later.memory.relations.map((r) => r.id)
  assert.equal(new Set([firstId, forwardId, reverseId, meeting.id, reverse.id]).size, 5)
  assert.deepEqual(later.memory.relations, [
    { ...trusted, id: forwardId },
    { ...reverse, id: reverseId },
  ])
  store.replaceAfter(id, 5, exchange)
  assert.deepEqual(store.room(id).memory.relations, [trusted, reverse])
  store.replaceAfter(id, 3, exchange)
  assert.deepEqual(store.room(id).memory.relations, [meeting])
  assert.deepEqual(
    timeline().map((e) => e.current),
    [meeting],
  )
})

test('editing a transcript hides superseded relationships and later branches never inherit them', (t) => {
  const { store, bot, id, record, timeline } = fixture(t)
  store.replaceAfter(id, 1, exchange)
  record([meeting], 3)
  store.replaceAfter(id, 3, exchange)
  record([trusted], 5)
  const oldBranch = store.create(bot, store.room(id), 5)
  const earlyBranch = store.create(bot, store.room(id), 3)
  store.replaceAfter(id, 3, [{ role: 'user', content: '다른 이야기' }, exchange[1]])
  assert.deepEqual(
    timeline().map((e) => e.current),
    [meeting],
  )
  const rival = { ...meeting, label: '경쟁자' }
  record([rival], 5)
  const newBranch = store.create(bot, store.room(id), 5)
  const histories = [
    [oldBranch, [trusted, meeting]],
    [earlyBranch, [meeting]],
    [newBranch, [rival, meeting]],
  ] as const
  const unique = new Set<string>([meeting.id])
  for (const [branch, changes] of histories) {
    const branchId = branch.memory.relations[0].id
    unique.add(branchId)
    assert.deepEqual(
      timeline(branch.id).map((e) => e.current),
      changes.map((edge) => ({ ...edge, id: branchId })),
    )
  }
  assert.equal(unique.size, 4)
  assert.deepEqual(timeline()[0].previous, meeting)
})
