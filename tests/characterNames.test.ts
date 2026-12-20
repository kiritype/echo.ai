import assert from 'node:assert/strict'
import test from 'node:test'
import { characterLabels, relationPair } from '../shared/characters/characterNames.ts'
import { buildContext } from '../server/memory/memory.ts'
import { extractionPrompt, mergeExtraction } from '../server/memory/extraction.ts'
import { participantDirectory } from '../server/memory/prompt.ts'
import { seeds } from '../server/storage/seeds.ts'
import { characterNameKey, type Bot, type Memory } from '../shared/types.ts'

const first = { id: 'ab1000c1', name: '여울', avatar: '', description: '전화 교환원', keywords: ['교환원'] }
const second = { ...first, id: 'ab1000c2', description: '항해사', keywords: ['항해사'], portable: true }
const work: Bot = { ...seeds[0], characters: [first, second], prompt: '항구', images: [], lore: [] }
const empty: Memory = { facts: [], summary: '', relations: [] }
const chat = { userName: '나', persona: '', contextSize: 4096, distinguishNamesakes: true }
const recording = { summaryLength: 300, summaryGuide: '', distinguishNamesakes: true }
const turns = [{ role: 'user' as const, content: '항해사 여울에게 인사한다.' }]
const record = (bot: Bot, memory: Memory, relations: unknown[]) =>
  mergeExtraction(memory, JSON.stringify({ relations }), participantDirectory(bot, chat.userName), {
    firstTurn: 0, throughTurn: 0, previousIds: [], distinguishNamesakes: true,
  })

test('labels reserve real names, survive reorder, and fit the name limit after Unicode normalization', () => {
  const long = '별'.repeat(90) + '💫'.repeat(5)
  const people = [
    first,
    second,
    { id: 'third', name: '여울 [ab1000]' },
    { id: 'a', name: 'ＡＢＣ' },
    { id: 'A', name: 'abc' },
    { id: '12345678', name: long },
    { id: '23456789', name: long },
    { id: 'guest', name: '나' },
  ]
  const labels = characterLabels(people, chat.userName)
  assert.deepEqual(labels, characterLabels(people.toReversed(), chat.userName))
  assert.equal(labels.get('third'), '여울 [ab1000]')
  assert.notEqual(labels.get('guest'), '나')
  assert.equal(new Set([...labels.values()].map(characterNameKey)).size, people.length)
  for (const value of labels.values()) {
    assert.ok(value.length <= 100)
    assert.doesNotThrow(() => encodeURIComponent(value))
  }
})

test('a model can update only the indicated direction, never bind an ambiguous or forged participant', () => {
  const [a, b] = [...characterLabels(work.characters).values()]
  const memory = record(work, empty, [
    { from: a, to: b, label: '동료', fromId: second.id, toId: first.id },
    { from: b, to: a, label: '라이벌' },
    { from: '여울', to: '나', label: '잘못된 추측' },
    { from: first.id, to: b, label: '잘못된 ID' },
    { from: '나', to: b, label: '친구' },
  ])
  const [left, right, friend] = memory.relations
  assert.equal(memory.relations.length, 3)
  assert.equal(left.from, '여울')
  assert.equal(left.to, '여울')
  assert.equal(left.fromId, first.id)
  assert.equal(left.toId, second.id)
  assert.notEqual(relationPair(left), relationPair(right))
  assert.equal(friend.fromId, undefined)
  assert.equal(friend.toId, second.id)
  const updated = record(work, memory, [{ from: a, to: b, label: '신뢰' }])
  assert.deepEqual(updated.relations, [{ ...left, label: '신뢰' }, right, friend])

  const context = buildContext(work, updated, turns, chat)
  assert.ok(context.system.includes(a + ' → ' + b + ' · 신뢰'))
  assert.ok(context.system.includes(b + ' → ' + a + ' · 라이벌'))
  assert.ok(context.system.includes('[등장인물] ' + a + ' 전화 교환원'))
  const prompt = extractionPrompt(work, updated, turns, chat.userName, undefined, recording)
  const data = JSON.parse(prompt.messages[0].content)
  assert.deepEqual(data.participants, ['나', a, b])
  assert.deepEqual(data.previousRelations[0], { from: a, to: b, label: '신뢰', detail: '' })
  assert.deepEqual(data.namesakes, [{ name: b, aliases: ['항해사'] }])
  for (const { id } of work.characters) {
    assert.ok(!context.system.includes(id))
    assert.ok(!prompt.messages[0].content.includes(id))
  }
})

test('an unbound historical name never supplies a new character with someone else’s history', () => {
  const bot = { ...work, characters: [first] }
  const past = { id: 'past', from: first.name, to: '나', label: '오래된 관계', detail: '' }
  const memory = { ...empty, relations: [past] }
  assert.doesNotMatch(buildContext(bot, memory, turns, chat).system, /오래된 관계/)
  const payload = JSON.parse(extractionPrompt(bot, memory, turns, chat.userName).messages[0].content)
  assert.deepEqual(payload.previousRelations, [])
  const updated = record(bot, memory, [{ from: first.name, to: '나', label: '새 관계' }])
  assert.equal(updated.relations.length, 2)
  assert.deepEqual(updated.relations[0], past)
  assert.equal(updated.relations[1].fromId, first.id)
})

test('muting, removing, and renaming a namesake do not transfer a relationship to the remaining one', () => {
  const [a, b] = [...characterLabels(work.characters).values()]
  const original = record(work, empty, [
    { from: a, to: '나', label: '첫째관계' },
    { from: b, to: '나', label: '둘째관계' },
  ])
  for (const characters of [[first, { ...second, enabled: false }], [first]]) {
    const bot = { ...work, characters }
    const ctx = buildContext(bot, original, turns, chat)
    assert.ok(ctx.system.includes('첫째관계'))
    assert.ok(!ctx.system.includes('둘째관계'))
    const spec = extractionPrompt(bot, original, turns, chat.userName, undefined, recording)
    const payload = JSON.parse(spec.messages[0].content)
    assert.deepEqual(
      payload.previousRelations.map((r: { label: string }) => r.label),
      ['첫째관계'],
    )
    assert.deepEqual(record(bot, original, [{ from: b, to: '나', label: '오류' }]), original)
  }
  const renamed = { ...work, characters: [first, { ...second, name: '나루' }] }
  const next = record(renamed, original, [{ from: '나루', to: '나', label: '경계' }])
  assert.equal(next.relations.length, 2)
  assert.equal(next.relations[1].id, original.relations[1].id)
  assert.ok(buildContext(renamed, next, turns, chat).system.includes('나루 → 나 · 경계'))
  assert.equal(original.relations[1].label, '둘째관계')
})
