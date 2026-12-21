import assert from 'node:assert/strict'
import test from 'node:test'
import { recallPresets } from '../shared/defaults.ts'
import { defaultRecall, type ContextChunk, type Turn } from '../shared/types.ts'
import { collectRecall } from '../server/memory/recall.ts'
import { contextChunks } from '../server/memory/chunks.ts'
import { localKeywords } from '../server/memory/recallRank.ts'
import { tokens } from '../server/chat/transcript.ts'

type Options = Parameters<typeof collectRecall>[0]
function chunk(turn: number, summary: string, extra: Partial<ContextChunk> = {}): ContextChunk {
  return {
    turn,
    summary,
    source: 'model',
    keywords: [],
    characters: [],
    facts: [],
    factIds: [],
    relations: [],
    ...extra,
  }
}
function run(chunks: ContextChunk[], query: string, options: Partial<Options> = {}) {
  const messages: Turn[] = [{ role: 'assistant', content: '첫 인사' }]
  for (const { turn } of chunks) {
    messages.push(
      { role: 'user', content: `원문입력 ${turn}` },
      { role: 'assistant', content: `원문답변 ${turn}` },
    )
  }
  messages.push({ role: 'user', content: query })
  const result = collectRecall({
    chunks,
    messages,
    historyTurns: 1,
    historyIncluded: 1,
    historyAvailable: chunks.length,
    chunkTurns: 0,
    recall: defaultRecall,
    remaining: 50000,
    vocabulary: () => ({ names: ['미나', '도윤'], hints: [] }),
    ...options,
  })
  const { lines, recallReport: report } = result
  const costs = lines.map((line) => tokens('\n\n' + line))
  assert.deepEqual(
    report.included.map((item) => item.tokens),
    costs,
  )
  assert.ok(costs.reduce((a, b) => a + b, 0) <= (options.remaining ?? 50000))
  return { ...result, report, turns: report.included.map((item) => item.turn) }
}

test('structured chunks honor the current cast, active facts and retry prefix without changing the stored scene', () => {
  const scene = chunk(1, '도윤과 만남', {
    characters: ['미나', '도윤'],
    relations: [{ from: '미나', to: '도윤', label: '동료', detail: '함께 조사한다' }],
    factIds: ['current', 'removed', 'old', 'suggestion'],
  })
  const facts = [
    { id: 'current', content: '정원' },
    { id: 'old', content: '우물', validUntil: 2 },
    { id: 'suggestion', content: '바다', pending: true },
  ].map((item) => ({ ...item, keywords: [], pinned: false }))
  const selected = contextChunks(
    [scene, chunk(2, '재생성 대상')],
    { summary: '', facts, relations: [] },
    1,
    new Map([['미나', true]]),
  )
  assert.deepEqual(selected, [{ ...scene, characters: ['미나'], relations: [], facts: ['정원'] }])
  assert.equal(scene.relations.length, 1)
})

test('the default prompt removes only internal labels and ambiguous state, leaving saved chunks intact', () => {
  const left = '미나 [123456]'
  const right = '미나 [123456-2]'
  const literal = '수아 [화가]'
  const cast = new Map([
    [left, { name: '미나', id: '123456a' }],
    [right, { name: '미나', id: '123456b' }],
    [literal, { name: literal, id: 'other' }],
    ['나', { name: '나', id: 'self' }],
  ])
  const scene = chunk(1, left + '와 ' + right + '의 산책', {
    participants: [left, right].map((label) => ({ label, id: cast.get(label)!.id })),
    characters: [left, right, literal],
    keywords: [left, right, literal],
    relations: [
      { from: left, to: right, label: '친구', detail: '함께 걷는다' },
      { from: literal, to: '나', label: '동료', detail: left + '를 만났다.' },
    ],
    factIds: ['a', 'b'],
  })
  const facts = [left, right].map((subject, i) => ({
    id: i ? 'b' : 'a',
    subject,
    attribute: '직업',
    content: subject + '의 직업',
    validFrom: 1,
    keywords: [subject],
    pinned: false,
  }))
  const memory = { summary: '', facts, relations: [] }
  const stored = structuredClone({ scene, memory })
  const [plain] = contextChunks([scene], memory, 1, cast)
  assert.deepEqual(plain.characters, ['미나', literal])
  assert.deepEqual(plain.keywords, ['미나', literal])
  assert.deepEqual(plain.relations, [{ from: literal, to: '나', label: '동료', detail: '미나를 만났다.' }])
  assert.deepEqual(plain.facts, [])
  assert.equal(plain.states, undefined)
  for (const selection of [undefined, new Map([[1, 'once' as const]])]) {
    const { lines } = run([plain, chunk(2, '최근')], '산책', { chunkTurns: selection ? 0 : 1, selection })
    assert.match(lines.join(''), /미나와 미나의 산책/)
    assert.doesNotMatch(lines.join(''), /123456|직업|친구/)
  }
  const [enabled] = contextChunks([scene], memory, 1, cast, true)
  assert.deepEqual(enabled.characters, scene.characters)
  assert.deepEqual(enabled.relations, scene.relations)
  assert.deepEqual(
    enabled.facts,
    facts.map((f) => f.content),
  )
  assert.equal(enabled.states?.length, 2)
  const [muted] = contextChunks([scene], memory, 1, new Map())
  assert.equal(muted.summary, plain.summary)
  assert.deepEqual(muted.characters, [])
  const inactive = new Map(
    [...cast].map(([label, person]) => [label, { ...person, enabled: label !== left }]),
  )
  const [partial] = contextChunks([scene], memory, 1, inactive)
  assert.deepEqual(partial.characterIds, ['123456b', 'other', 'self'])
  assert.equal(partial.summary, plain.summary)
  assert.deepEqual(partial.facts, [])
  assert.deepEqual({ scene, memory }, stored)
})

test('each preset can fill its search slots in addition to its whole chunk window', () => {
  const chunks = Array.from({ length: 40 }, (_, i) => chunk(i + 1, (i < 20 ? '회중시계 ' : '산책 ') + (i + 1)))
  const scores = new Map(chunks.map(({ turn }) => [turn, turn <= 20 ? 0.95 : 0.25]))
  assert.deepEqual(
    recallPresets.map((p) => [p.historyTurns, p.chunkTurns, p.limit, p.sensitivity]),
    [
      [4, 4, 6, 25],
      [6, 6, 8, 50],
      [10, 10, 12, 75],
    ],
  )
  for (const { historyTurns, chunkTurns, sensitivity, limit } of recallPresets) {
    for (const semantic of [undefined, scores]) {
      const { report } = run(chunks, '회중시계', {
        historyTurns,
        historyIncluded: historyTurns,
        chunkTurns,
        sensitivity,
        semantic,
        recall: { ...defaultRecall, limit },
      })
      const middle = report.included.filter((item) => item.source === 'chunk')
      assert.deepEqual(
        middle.map((item) => item.turn),
        chunks.slice(-historyTurns - chunkTurns, -historyTurns).map((item) => item.turn),
      )
      assert.equal(report.included.length - middle.length, limit)
    }
  }
})

test('the 101st request includes the full middle 20 chunks plus capped older hits, in chronological order', () => {
  const chunks = Array.from({ length: 100 }, (_, i) => chunk(i + 1, `기록 ${i + 1}`))
  for (const turn of [7, 42, 78, 98]) chunks[turn - 1].summary += ' 시계탑'
  chunks[70] = chunk(71, '호숫가 산책', {
    keywords: ['산책로'],
    characters: ['미나'],
    facts: ['비가 내렸다'],
    factIds: ['private-id'],
    relations: [{ from: '미나', to: '도윤', label: '친구', detail: '함께 산다' }],
  })
  const { report, turns, lines, recallTerms } = run(chunks, '시계탑을 찾아봐', {
    historyTurns: 10,
    historyIncluded: 10,
    chunkTurns: 20,
    recall: { ...defaultRecall, limit: 1, budget: 256 },
  })
  assert.deepEqual(turns, [42, ...Array.from({ length: 20 }, (_, i) => i + 71)])
  assert.equal(report.chunkAvailable, 20)
  assert.equal(report.matches, 22)
  assert.equal(report.sensitivity, 50)
  assert.equal(report.included[0].score, 100)
  assert.ok(
    report.included.slice(1).every((x) => x.source === 'chunk' && !x.excerpt && x.score === undefined),
  )
  assert.match(lines[1], /호숫가 산책.*산책로.*미나.*비가 내렸다.*미나 → 도윤.*친구.*함께 산다/)
  assert.doesNotMatch(lines.join(''), /private-id|원문입력|원문답변/)
  assert.doesNotMatch(JSON.stringify(report), /시계탑|호숫가|미나/)
  assert.deepEqual(recallTerms, [{ turn: 42, keywords: ['시계탑'] }])
})

test('a score changes with the draft, and the integer sensitivity cutoff is inclusive at the exact boundary', () => {
  const chunks = [
    chunk(1, '항구의 등대'),
    chunk(2, '항구 근처'),
    chunk(3, '등대 불빛'),
    chunk(4, '작은 언덕'),
    chunk(5, '현재'),
  ]
  const all = run(chunks, '항구 등대', { sensitivity: 100 })
  assert.deepEqual(all.turns, [1, 2, 3])
  const weak = all.report.included[1].score!
  assert.ok(weak > 1 && weak < 100)
  assert.deepEqual(run(chunks, '항구 등대', { sensitivity: 100 - weak }).turns, [1, 2, 3])
  const below = run(chunks, '항구 등대', { sensitivity: 100 - weak - 1 })
  assert.deepEqual(below.turns, [1])
  assert.equal(below.report.filtered, 2)
  assert.deepEqual(run(chunks, '항구 등대', { sensitivity: 0 }).turns, [1])
  assert.equal(run(chunks, '항구').report.included.find((item) => item.turn === 2)?.score, 100)
  assert.deepEqual(run(chunks, '회중시계', { sensitivity: 100 }).turns, [])
})

test('direct clues share slots before repeats, preferring broader matches and newer ties', () => {
  const chunks = [
    chunk(1, '남쪽 정원'),
    chunk(2, '미나 열쇠 상자 서랍'),
    chunk(3, '미나 열쇠 상자 다락'),
    chunk(4, '미나 빗방울'),
    chunk(5, '현재'),
  ]
  const best = (limit: number) =>
    run(chunks, '미나 열쇠 상자 정원', { sensitivity: 100, recall: { ...defaultRecall, limit } })
  assert.deepEqual(best(1).turns, [3])
  assert.equal(best(1).report.uncovered, 1)
  assert.deepEqual(best(2).turns, [1, 3])
  assert.equal(best(2).report.uncovered, 0)
  assert.deepEqual(run(chunks, '미나', { sensitivity: 100 }).turns, [])
  const manual = run(chunks, '열쇠 정원', {
    selection: new Map([[2, 'pin']]),
    recall: { ...defaultRecall, limit: 2 },
  })
  assert.deepEqual(manual.turns, [1, 3])
})

test('a repeated draft word does not monopolize the budget when recent dialogue has a different strong clue', () => {
  const chunks = [
    chunk(1, '물병 위치'),
    chunk(2, '회중시계 보관'),
    chunk(3, '회중시계 수리'),
    chunk(4, '최근'),
  ]
  const messages: Turn[] = chunks.flatMap(({ turn }): Turn[] => [
    { role: 'user', content: turn === 4 ? '물병' : '이전' },
    { role: 'assistant', content: '계속' },
  ])
  messages.push({ role: 'user', content: '회중시계' })
  const search = (limit: number) => run(chunks, '', { messages, recall: { ...defaultRecall, limit } })
  assert.deepEqual(search(1).turns, [3])
  assert.deepEqual(search(2).turns, [1, 3])
  assert.equal(search(2).report.uncovered, 0)
  assert.deepEqual(run(chunks, '', { messages, sensitivity: 0 }).turns, [2, 3])
})

test('automatic search can be off while the recent window skips raw pins and honors one-off choices', () => {
  const chunks = Array.from({ length: 7 }, (_, i) => chunk(i + 1, `등대 ${i + 1}`))
  const options: Partial<Options> = {
    chunkTurns: 3,
    recall: { ...defaultRecall, enabled: false, limit: 1 },
    selection: new Map([
      [1, 'pin'],
      [2, 'once'],
      [4, 'pin'],
      [5, 'exclude'],
      [7, 'pin'],
    ]),
    vocabulary: () => assert.fail('no keyword lookup'),
  }
  const { report } = run(chunks, '등대', options)
  assert.deepEqual(
    report.included.map(({ turn, source }) => [turn, source]),
    [
      [2, 'once'],
      [6, 'chunk'],
    ],
  )
  assert.equal(report.chunkAvailable, 1)
  assert.equal(report.excludedCount, 1)
  assert.deepEqual(
    report.selected?.map(({ turn, outcome }) => [turn, outcome]),
    [[2, 'included']],
  )
  const zero = run(chunks, '등대', { ...options, historyTurns: 0, historyIncluded: 0 })
  assert.deepEqual(zero.turns, [])
  assert.equal(zero.report.selected?.[0].outcome, 'disabled')
})

test('whole recent chunks and balanced historical excerpts respect both budgets', () => {
  const chunks = [
    chunk(1, '항구 ' + '가'.repeat(800)),
    chunk(2, '등대 옆'),
    chunk(3, '등대 ' + '나'.repeat(800)),
    chunk(4, '다'.repeat(800)),
    chunk(5, '작은 언덕'),
    chunk(6, '마지막'),
  ]
  const options = {
    chunkTurns: 2,
    remaining: 300,
    recall: { ...defaultRecall, limit: 2, budget: 256 },
    sensitivity: 100,
  }
  const { report, turns, lines } = run(chunks, '항구 등대', options)
  assert.deepEqual(turns, [1, 3, 5])
  assert.deepEqual(
    report.included.map((item) => item.excerpt),
    [true, true, false],
  )
  assert.ok(report.included[0].tokens + report.included[1].tokens <= options.recall.budget)
  assert.match(lines[0], /항구/)
  assert.match(lines[1], /등대/)
  assert.equal(report.uncovered, 0)
  assert.deepEqual(run(chunks, '항구 등대', { ...options, remaining: 10 }).turns, [])
})

test('only local summaries use raw words as fallback clues, and missing unabridged turns require a direct clue', () => {
  const chunks = [
    chunk(1, '오래된 요약'),
    chunk(2, '대체 요약', { source: 'local' }),
    chunk(3, '부두 항구'),
    chunk(4, '등대 옆'),
    chunk(5, '현재'),
  ]
  const messages: Turn[] = []
  for (const answer of ['마법진 원문비밀', '마법진 원문비밀', '옛날', '예전', '등대']) {
    messages.push({ role: 'user', content: '그때' }, { role: 'assistant', content: answer })
  }
  messages.push({ role: 'user', content: '마법진 항구' })
  const { turns, lines, report } = run(chunks, '', { messages, historyTurns: 3, sensitivity: 100 })
  assert.deepEqual(turns, [2, 3])
  assert.match(lines[0], /대체 요약/)
  assert.doesNotMatch(lines.join(''), /원문비밀|등대/)
  assert.equal(report.recentMatches, 1)
  assert.equal(report.included[1].recentFallback, true)
  assert.equal(report.uncovered, 1)
  const retry = run(chunks, '', {
    messages: messages.slice(0, -2),
    historyAvailable: 4,
    selection: new Map([[5, 'once']]),
  })
  assert.equal(retry.report.selected?.[0].outcome, 'unavailable')
  assert.ok(!retry.turns.includes(5))
})

test('local summary keywords normalize particles and width, suppress stock words and stay bounded', () => {
  assert.deepEqual(localKeywords('나는 등대에 등대는 ＣＡＴ cat 그때 기억나?'), ['등대', 'cat'])
  assert.equal(localKeywords('항구 등대 서점 시장 사과 공원 놀이터 도서관 정원 호숫가').length, 8)
})

test('different particles on the same direct clue do not compete for slots or break newest-first ties', () => {
  const chunks = [chunk(1, '열쇠를 보았다'), chunk(2, '열쇠가 있다'), chunk(3, '현재')]
  const { turns, report } = run(chunks, '열쇠를 찾아봐', { recall: { ...defaultRecall, limit: 1 } })
  assert.deepEqual(turns, [2])
  assert.equal(report.uncovered, 0)
})

test('an isolated word from distant context does not become a perfect score by default', () => {
  const chunks = Array.from({ length: 7 }, (_, i) => chunk(i + 1, i ? '이후' : '시계탑 옆'))
  const messages: Turn[] = chunks.flatMap(({ turn }): Turn[] => [
    { role: 'user', content: '그때' },
    { role: 'assistant', content: turn === 2 ? '시계탑' : '다음' },
  ])
  messages.push({ role: 'user', content: '계속' })
  const options = { messages, historyIncluded: 6, historyTurns: 6 }
  const normal = run(chunks, '', options)
  assert.deepEqual(normal.turns, [])
  assert.equal(normal.report.filtered, 1)
  const high = run(chunks, '', { ...options, sensitivity: 100 })
  assert.deepEqual(high.turns, [1])
  assert.equal(high.report.included[0].source, 'recent')
  assert.ok(high.report.included[0].score! < 50)
})

test('when a large record does not fit a smaller candidate can still use the remaining space', () => {
  const chunks = [
    chunk(1, '항구'),
    chunk(2, '항구 ' + '나'.repeat(100)),
    chunk(3, '항구 ' + '다'.repeat(100)),
    chunk(4, '마지막'),
  ]
  const { turns, report } = run(chunks, '항구', { remaining: 65 })
  assert.deepEqual(turns, [1])
  assert.equal(report.uncovered, 0)
})
