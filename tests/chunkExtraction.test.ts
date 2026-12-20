import assert from 'node:assert/strict'
import test from 'node:test'
import { extractionPrompt, extractionSchema, mergeExtraction } from '../server/memory/extraction.ts'
import { seeds } from '../server/storage/seeds.ts'
import { contextChunks } from '../server/memory/chunks.ts'
import type { Memory, Turn, TurnChunk } from '../shared/types.ts'

const memory: Memory = { summary: '예전 방에서 남긴 메모', facts: [], relations: [] }
const range = { firstTurn: 7, throughTurn: 8, previousIds: [] }
const first = { turn: 1, summary: '배가 항구에 도착했다.' }
const second = { turn: 2, summary: '배가 섬으로 떠났다.' }

test('one structured request covers complete pairs within the output budget, excluding the greeting', () => {
  const turns: Turn[] = [{ role: 'assistant', content: '첫 인사' }]
  for (const number of [1, 2, 3]) {
    turns.push(
      { role: 'user', content: number + '번 질문' },
      { role: 'assistant', content: number + '번 답' },
    )
  }
  const options = {
    memoryPrompt: '{{user}}의 약속을 {{length}}자로 요약',
    relationPrompt: '신뢰가 바뀐 이유를 기록',
    summaryGuide: '장소도 기록',
    summaryLength: 300,
    outputLimit: 512,
  }
  const request = extractionPrompt(seeds[0], memory, turns, '여울', 4096, options)
  const data = JSON.parse(request.messages[0].content)
  assert.match(request.system, /^여울의 약속을 300자로 요약\n신뢰가 바뀐 이유를 기록/)
  assert.match(request.system, /장소도 기록\n한국어 JSON 객체/)
  assert.deepEqual(extractionSchema.required, ['chunks'])
  assert.equal(request.consumed, 5)
  assert.equal(data.pairCount, 2)
  assert.deepEqual(data.turns, turns.slice(0, 5))
  const more = extractionPrompt(seeds[0], memory, turns.slice(request.consumed), '여울', 4096, {
    ...options,
    outputLimit: 120,
  })
  assert.equal(more.consumed, 2)
  assert.equal(JSON.parse(more.messages[0].content).pairCount, 1)
})

test('each answer owns its summary, generated fact IDs and directed changes even when returned in reverse', () => {
  const pilot = '연 [123456]'
  const guest = '연 [654321]'
  const people = new Map([
    [pilot, { name: '연', id: 'a' }],
    [guest, { name: '연', id: 'b' }],
  ])
  const status = { subject: '배', attribute: '위치', previous: 0, keywords: ['배'] }
  const before = { from: pilot, to: guest, label: '경계', detail: '승선권을 확인했다.' }
  const after = { ...before, label: '신뢰', detail: '강풍에 함께 대처했다.' }
  const reverse = { from: guest, to: pilot, label: '존경', detail: '항해술을 배웠다.' }
  const raw = JSON.stringify({
    summary: '공통 메모를 덮어쓰지 않는다.',
    chunks: [
      {
        ...second,
        facts: [{ ...status, content: '배는 섬에 있다.', turn: 1, id: 'fake', pinned: true }],
        relations: [after, reverse],
      },
      {
        ...first,
        characters: [pilot, '연', guest, '유령', pilot],
        keywords: ['항구', ' 항구 ', '배', ''],
        facts: [{ ...status, content: '배는 항구에 있다.' }],
        relations: [before, { ...before, from: '연' }],
      },
    ],
  })
  const chunks: TurnChunk[] = []
  const next = mergeExtraction(memory, raw, people, { ...range, distinguishNamesakes: true }, (chunk) =>
    chunks.push(chunk),
  )
  assert.equal(next.summary, memory.summary)
  assert.deepEqual(
    chunks.map((c) => [c.turn, c.summary, c.source]),
    [
      [7, first.summary, 'model'],
      [8, second.summary, 'model'],
    ],
  )
  assert.deepEqual(chunks[0].characters, [pilot, guest])
  for (const chunk of chunks)
    assert.deepEqual(chunk.participants, [
      { label: pilot, id: 'a' },
      { label: guest, id: 'b' },
    ])
  const cast = new Map([
    [pilot, { id: 'c' }],
    ['새 이름', { id: 'a' }],
  ])
  const resolved = contextChunks(chunks, next, 8, cast)
  assert.deepEqual(resolved[0].characters, ['새 이름'])
  assert.deepEqual(resolved[0].characterIds, ['a'])
  assert.deepEqual(resolved[0].relations, [])
  assert.deepEqual(
    resolved.map((c) => c.states?.[0].current),
    [false, true],
  )
  assert.deepEqual(resolved[0].facts, [])
  assert.deepEqual(chunks[0].keywords, ['항구', '배'])
  assert.deepEqual(chunks[0].relations, [before])
  assert.deepEqual(chunks[1].relations, [after, reverse])
  assert.deepEqual(
    next.relations.map((r) => [r.fromId, r.toId, r.label]),
    [
      ['a', 'b', '신뢰'],
      ['b', 'a', '존경'],
    ],
  )
  assert.deepEqual(
    next.facts.map((f) => [f.validFrom, f.validUntil]),
    [
      [7, 8],
      [8, undefined],
    ],
  )
  assert.notEqual(next.facts[1].id, 'fake')
  assert.equal(next.facts[1].pinned, false)
  assert.deepEqual(
    chunks.map((c) => c.factIds),
    next.facts.map((f) => [f.id]),
  )
})

test('a proposed change to a protected fact links the proposal without retiring the original', () => {
  const old = { id: 'existing', content: '배가 항구에 있다.', keywords: ['배'], pinned: true }
  const entry = { ...second, facts: [{ content: '배는 섬에 있다.', previous: 1 }] }
  const chunks: TurnChunk[] = []
  const next = mergeExtraction(
    { ...memory, facts: [old] },
    JSON.stringify({ chunks: [entry] }),
    undefined,
    { ...range, previousIds: [old.id] },
    (chunk) => chunks.push(chunk),
  )
  assert.deepEqual(next.facts[0], old)
  assert.equal(next.facts[1].pending, true)
  assert.equal(next.facts[1].replaces, old.id)
  assert.deepEqual(chunks[0].factIds, [next.facts[1].id])
})

test('sparse results keep their turn numbers and malformed batches emit no chunks', () => {
  const chunks: TurnChunk[] = []
  const collect = (chunk: TurnChunk) => chunks.push(chunk)
  for (const bad of [
    '{"chunks":[',
    ...[
      [],
      [first, first],
      [first, { ...second, turn: 3 }],
      [first, { ...second, turn: 1.5 }],
      [first, { ...second, turn: 0 }],
      [first, { ...second, summary: ' ' }],
      [first, { ...second, keywords: [{}] }],
      [first, { ...second, characters: '연' }],
      [first, { ...second, facts: 'delete' }],
      [first, { ...second, facts: [{ content: '위치', previous: '1' }] }],
      [first, { ...second, relations: [{}] }],
    ].map((chunks) => JSON.stringify({ chunks })),
  ]) {
    assert.throws(() => mergeExtraction(memory, bad, undefined, range, collect), /기억/)
  }
  assert.equal(chunks.length, 0)
  mergeExtraction(memory, JSON.stringify({ chunks: [second] }), undefined, range, collect)
  assert.deepEqual(
    chunks.map((c) => c.turn),
    [8],
  )
})

test('greetings have no chunk and legacy summaries are never cloned across multiple answers', () => {
  const chunks: TurnChunk[] = []
  const collect = (chunk: TurnChunk) => chunks.push(chunk)
  const greeting = { ...range, firstTurn: 1, throughTurn: 0 }
  assert.deepEqual(mergeExtraction(memory, '{"chunks":[]}', undefined, greeting, collect), memory)
  const raw = '{"summary":"기존 형식"}'
  mergeExtraction(memory, raw, undefined, greeting, collect)
  assert.equal(mergeExtraction(memory, raw, undefined, range, collect).summary, '기존 형식')
  assert.equal(chunks.length, 0)
  mergeExtraction(memory, raw, undefined, { ...range, throughTurn: 7 }, collect)
  assert.deepEqual(
    chunks.map((c) => [c.turn, c.summary]),
    [[7, '기존 형식']],
  )
})
