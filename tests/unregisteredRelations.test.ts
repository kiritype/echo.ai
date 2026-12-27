import assert from 'node:assert/strict'
import test from 'node:test'
import { contextChunks } from '../server/memory/chunks.ts'
import { extractionPrompt, mergeExtraction } from '../server/memory/extraction.ts'
import { participantDirectory, visibleRelations } from '../server/memory/prompt.ts'
import { seeds } from '../server/storage/seeds.ts'
import { characterLabels } from '../shared/characters/characterNames.ts'
import { defaultPrompts, type Memory, type Turn, type TurnChunk } from '../shared/types.ts'

const actor = { id: 'lead', name: '유나', avatar: '', description: '' }
const bot = { ...seeds[0], characters: [actor], lore: [] }
const user = '여행자'
const people = participantDirectory(bot, user, undefined, true)
const empty: Memory = { facts: [], relations: [], summary: '' }
const pair = (answer: string, request = '안녕하세요.'): Turn[] => [
  { role: 'user', content: request },
  { role: 'assistant', content: answer },
]
const edge = (from: string, to = user, label = '경계') => ({ from, to, label, detail: '신분을 확인했다.' })
const chunk = (turn: number, ...relations: ReturnType<typeof edge>[]) => ({
  turn,
  summary: '등대 앞에서 기다렸다.',
  relations,
})

function record(turns: Turn[], output: unknown, memory = empty, outputLimit = 4096) {
  const relationEvidence = new Map<number, string>()
  const spec = extractionPrompt(bot, memory, turns, user, 8192, {
    summaryLength: 200,
    summaryGuide: '',
    relationEvidence,
    outputLimit,
  })
  const chunks: TurnChunk[] = []
  const next = mergeExtraction(
    memory,
    JSON.stringify(output),
    people,
    {
      firstTurn: 5,
      throughTurn: 4 + relationEvidence.size,
      previousIds: [],
      relationEvidence,
    },
    (c) => chunks.push(c),
  )
  return { next, chunks, spec }
}

test('only the corresponding visible pair can introduce a speaker, even with sparse out-of-order chunks', () => {
  const turns: Turn[] = [
    { role: 'assistant', content: '첫인사에만 등장하는 하늘.' },
    ...pair('라온이 답했다.'),
    ...pair('모아는 기다렸다.'),
    ...pair('별이는 아직 보낼 수 없다.'),
  ]
  const { next, chunks, spec } = record(
    turns,
    {
      chunks: [
        chunk(2, edge('라온'), edge('모아'), edge('별이')),
        chunk(1, edge('라온'), edge('모아'), edge('하늘')),
      ],
    },
    empty,
    400,
  )
  assert.equal(spec.consumed, 5)
  assert.match(spec.system, /미등록 인물/)
  assert.ok(spec.system.includes(defaultPrompts.relationPrompt))
  assert.deepEqual(
    next.relations.map((r) => r.from),
    ['라온', '모아'],
  )
  assert.deepEqual(
    chunks.map((c) => [c.turn, c.unregistered]),
    [
      [5, ['라온']],
      [6, ['모아']],
    ],
  )
})

test('model metadata, hidden text, substrings, roles and earlier manual records cannot fabricate evidence', () => {
  const before = { ...empty, relations: [{ id: 'kept', ...edge('이전') }] }
  const names = [
    '이전',
    '가람',
    '민수',
    '하린',
    '다온',
    '나래',
    '보라',
    '그녀',
    'NPC',
    '가짜',
    '이슬',
    '누군가',
  ]
  const text = [
    '김가람이 그녀를 만났다. 누군가 NPC라고 했다.',
    '<!-- 민수 -->',
    '![하린](https://example.org/a)',
    '~~~jsx',
    '<Status name="다온" />',
    '~~~',
    'https://example.org/나래',
    '```code',
    '보라',
    '```',
    '라온에게 인사했다.',
  ].join('\n')
  const result = record(
    pair(text),
    {
      chunks: [
        {
          ...chunk(1, ...names.map((n) => edge(n, user, '신뢰'))),
          summary: '가짜와 이슬을 만났다.',
          characters: names,
          keywords: ['가짜'],
          unregistered: names,
          participants: [{ label: '가짜', id: 'lead' }],
        },
      ],
    },
    before,
  )
  assert.deepEqual(result.next, before)
  assert.deepEqual(result.chunks[0].relations, [])
  assert.equal(result.chunks[0].unregistered, undefined)
})

test('two unregistered people, a cast member and manual edges preserve spelling, IDs and independent directions', () => {
  const before = { ...empty, relations: [{ id: 'kept', ...edge('Rin', '라온') }] }
  const changes = [
    edge('ＲＩＮ', '라온', '신뢰'),
    edge('라온', 'Rin'),
    edge('유나', 'rin'),
    edge('Rin', 'rin'),
  ]
  const { next, chunks } = record(
    pair('라온은 유나와 함께 고개를 끄덕였다.', 'Rin에게 물어본다.'),
    {
      chunks: [chunk(1, ...changes)],
    },
    before,
  )
  assert.deepEqual(
    next.relations.map((r) => [r.from, r.to, r.label]),
    [
      ['Rin', '라온', '신뢰'],
      ['라온', 'Rin', '경계'],
      ['유나', 'Rin', '경계'],
    ],
  )
  assert.equal(next.relations[0].id, 'kept')
  assert.equal(next.relations[2].fromId, actor.id)
  assert.deepEqual(chunks[0].participants, [{ label: '유나', id: actor.id }])
  const [context] = contextChunks(chunks, next, 5, people)
  assert.deepEqual(context.characters, ['Rin', '라온'])
  assert.deepEqual(context.characterIds, [actor.id])
  assert.equal(context.relations.length, 3)
  assert.equal(context.unregistered, undefined)
})

test('a later cast namesake cannot inherit the stored relationship or the original turn', () => {
  const { next, chunks } = record(pair('라온이 돌아왔다.'), { chunks: [chunk(1, edge('라온'))] })
  for (const enabled of [true, false]) {
    const cast = { ...bot, characters: [actor, { ...actor, id: 'new', name: '라온', enabled }] }
    const dir = participantDirectory(cast, user, undefined, true)
    assert.deepEqual(visibleRelations(cast, next, user, characterLabels(cast.characters), false, dir), [])
    const [context] = contextChunks(chunks, next, 5, dir)
    assert.deepEqual(context.relations, [])
    assert.deepEqual(context.characters, [])
    assert.equal(context.characterIds, undefined)
  }
  assert.equal(contextChunks(chunks, next, 5, people)[0].relations.length, 1)
})

test('unregistered matching cannot bypass disabled profiles, namesake controls or forged labels', () => {
  const cast = {
    ...bot,
    characters: [actor, { ...actor, id: 'another' }, { ...actor, id: 'off', name: '태민', enabled: false }],
  }
  const dir = participantDirectory(cast, user, undefined, true)
  const raw = JSON.stringify({
    chunks: [chunk(1, edge('유나'), edge('태민'), edge('유나 [가짜]'), edge('라온'))],
  })
  for (const distinguishNamesakes of [true, false]) {
    const relationEvidence = new Map<number, string>()
    extractionPrompt(cast, empty, pair('유나, 태민, 유나 [가짜], 라온이 모였다.'), user, 4096, {
      summaryLength: 200,
      summaryGuide: '',
      relationEvidence,
      distinguishNamesakes,
    })
    const result = mergeExtraction(empty, raw, dir, {
      firstTurn: 1,
      throughTurn: 1,
      previousIds: [],
      distinguishNamesakes,
      relationEvidence,
    })
    assert.deepEqual(
      result.relations.map((r) => r.from),
      ['라온'],
    )
  }
})

test('legacy aggregate replies only use included pairs, never unrelated memories', () => {
  const relations = [edge('라온'), edge('하율')]
  const { next, chunks } = record([...pair('라온이 왔다.'), ...pair('날이 밝았다.')], {
    summary: '하율',
    relations,
  })
  assert.deepEqual(
    next.relations.map((r) => r.from),
    ['라온'],
  )
  assert.deepEqual(chunks, [])
  assert.deepEqual(mergeExtraction(empty, JSON.stringify({ relations }), people), empty)
})
