import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultRecall, type ContextChunk, type Turn } from '../shared/types.ts'
import { collectRecall } from '../server/memory/recall.ts'
import { tokens } from '../server/chat/transcript.ts'

type Options = Parameters<typeof collectRecall>[0]
function row(turn: number, summary: string, details: Partial<ContextChunk> = {}): ContextChunk {
  return {
    turn,
    summary,
    source: 'model',
    keywords: [],
    characters: [],
    facts: [],
    factIds: [],
    relations: [],
    ...details,
  }
}
function ask(
  older: ContextChunk[],
  draft: string,
  scores: number[] | undefined,
  overrides: Partial<Options> = {},
) {
  const chunks = [...older, row(older.length + 1, '마지막 인사')]
  const messages: Turn[] = chunks.flatMap((c): Turn[] => [
    { role: 'user', content: '원문 질문' },
    { role: 'assistant', content: c.summary },
  ])
  messages.push({ role: 'user', content: draft })
  const {
    lines,
    recallReport: report,
    recallTerms,
  } = collectRecall({
    messages,
    chunks,
    historyAvailable: chunks.length,
    historyIncluded: 1,
    historyTurns: 1,
    chunkTurns: 0,
    semantic: scores && new Map(scores.map((score, i) => [i + 1, score])),
    remaining: 16384,
    recall: defaultRecall,
    vocabulary: () => ({ names: ['유람'], hints: [] }),
    ...overrides,
  })
  assert.deepEqual(
    report.included.map((entry) => entry.tokens),
    lines.map((line) => tokens('\n\n' + line)),
  )
  assert.ok(report.included.reduce((sum, x) => sum + x.tokens, 0) <= (overrides.remaining ?? 16384))
  return { lines, report, recallTerms, turns: report.included.map((x) => x.turn) }
}

test('hybrid mode can abstain on an empty or untrustworthy vector result without changing keyword mode', () => {
  const old = [row(1, '파란 구슬을 뽑았다')]
  const plain = ask(old, '구슬', undefined)
  assert.equal(plain.report.method, 'keyword')
  assert.deepEqual(plain.turns, [1])
  for (const scores of [[], [0.81], [NaN], [Infinity], [1.2]]) {
    const empty = ask(old, '구슬', scores)
    assert.equal(empty.report.method, 'hybrid')
    assert.deepEqual(empty.turns, [])
    assert.equal(empty.report.rejected, 1)
  }
  assert.deepEqual(ask(old, '구슬', [0.82]).turns, [1])
  assert.deepEqual(ask(old, '구슬', [0.82], { sensitivity: 40 }).turns, [])
  assert.deepEqual(ask(old, '구슬', [0.81], { sensitivity: 75 }).turns, [1])
  assert.deepEqual(ask(old, '계속', [0.99]).turns, [])
  assert.deepEqual(ask(old, '유람은?', [0.99]).turns, [])
})

test('vector matches are capped, are tighter than explicit keywords and never include duplicate text', () => {
  const old = [
    row(1, '골목 끝에 숨었다'),
    row(2, '마루 밑에 숨었다'),
    row(3, '굴 안에 숨었다'),
    row(4, '골목 끝에 숨었다'),
  ]
  const result = ask(old, '잠시 몸을 피한 장소는?', [0.895, 0.898, 0.9, 0.899])
  assert.deepEqual(result.turns, [3, 4])
  assert.ok(
    result.report.included.every(
      (x) => x.source === 'semantic' && !x.semantic && x.score === undefined && !x.hits,
    ),
  )
  assert.deepEqual(result.recallTerms, [])
  assert.deepEqual(ask(old, '잠시 몸을 피한 장소는?', [0.83, 0.889, 0.9]).turns, [3])
  const words = ask(old, '골목 마루', [0.855, 0.88, 0.86, 0.856])
  assert.deepEqual(words.turns, [2, 4])
  assert.ok(words.report.included.every((item) => item.semantic && item.source === 'input'))
  assert.doesNotMatch(JSON.stringify(words.report), /골목|마루|0\.88/)
})

test('qualifying diverse words share actual slots before a repeated hit, and automatic excerpts respect limits', () => {
  const old = [row(1, '정거장 ' + '바'.repeat(500)), row(2, '약속 장소'), row(3, '약속 ' + '다'.repeat(500))]
  const result = ask(old, '약속 정거장', [0.884, 0.896, 0.9], {
    recall: { ...defaultRecall, limit: 2, budget: 256 },
    remaining: 256,
  })
  assert.deepEqual(result.turns, [1, 3])
  assert.ok(result.report.included.every((x) => x.excerpt))
  assert.equal(result.report.uncovered, 0)
})

test('only eligible older exchanges set the reference score, never pins, exclusions, recent turns or a discarded answer', () => {
  const old = [
    row(1, '고정 기록'),
    row(2, '보류 기록'),
    row(3, '요청 기록'),
    row(4, '옛 기록'),
    row(5, '전문 기록'),
  ]
  const options: Partial<Options> = {
    chunkTurns: 1,
    selection: new Map([
      [1, 'pin'],
      [2, 'exclude'],
      [3, 'once'],
      [6, 'once'],
      [7, 'once'],
    ]),
  }
  const result = ask(old, '기록', [0.99, 1, 1, 0.85, 1, 1, 1], options)
  assert.deepEqual(
    result.report.included.map(({ turn, source }) => [turn, source]),
    [
      [3, 'once'],
      [4, 'input'],
      [5, 'chunk'],
    ],
  )
  assert.deepEqual(
    result.report.selected?.map((s) => [s.turn, s.outcome]),
    [
      [3, 'included'],
      [6, 'history'],
      [7, 'unavailable'],
    ],
  )
  assert.deepEqual(ask(old, '기록', [], options).turns, [3, 5])
  assert.deepEqual(
    ask(old, '기록', [1, 1, 1, 1, 1, 1], { ...options, recall: { ...defaultRecall, enabled: false } }).turns,
    [3, 5],
  )
  assert.deepEqual(
    ask(old, '기록', [1, 1, 1, 1, 1, 1], { ...options, historyTurns: 0, historyIncluded: 0 }).turns,
    [],
  )
})

test('a truncated recent pair can still be recovered directly without an embedding but never by vector alone', () => {
  const old = [row(1, '기록 없음'), row(2, '청록색 옷감'), row(3, '노란 단추')]
  const result = ask(old, '옷감', [0.4, 0.45, 1], { historyTurns: 3 })
  assert.deepEqual(result.turns, [2])
  assert.equal(result.report.included[0].recentFallback, true)
  assert.equal(result.report.included[0].semantic, undefined)
})

test('a unique actor alias or label removes the wrong namesake before comparing scores', () => {
  const people = [
    { id: 'first-internal-id', name: '유람', label: '유람 [abc]', keywords: ['관장', '유람'] },
    { id: 'other-internal-id', name: '유람', label: '유람 [xyz]', keywords: ['조련사', '유람'] },
  ]
  const old = people.map((p, i) =>
    row(i + 1, '새벽 등산 ' + (i ? '북쪽' : '동쪽'), { characterIds: [p.id], characters: [p.label] }),
  )
  const options = { distinguishNamesakes: true, vocabulary: () => ({ names: ['유람'], people, hints: [] }) }
  for (const draft of ['유람 관장님 새벽 등산', '유람 [abc] 새벽 등산']) {
    const result = ask(old, draft, [0.87, 0.99], options)
    assert.deepEqual(result.turns, [1])
    assert.doesNotMatch(result.lines.join('') + JSON.stringify(result.report), /internal-id|북쪽/)
  }
  assert.deepEqual(ask(old, '유람 새벽 등산', [0.9, 0.9], options).turns, [])
  assert.deepEqual(ask(old, '유람 새벽 등산', [0.908, 0.9], options).turns, [])
  assert.deepEqual(ask(old, '유람 새벽 등산', [0.94, 0.9], options).turns, [1])
  assert.deepEqual(ask(old, '유람 관장과 조련사 새벽 등산', [0.9, 0.9], options).turns, [1, 2])
})

test('a dated state can veto a contradictory hit, without suppressing comparisons or unrelated facts', () => {
  const property = { key: 'private-topic-key', subject: '장부', attribute: '위치' }
  const old = [
    row(1, '장부는 창가에 있다', { states: [{ ...property, current: false }] }),
    row(2, '장부는 금고에 있다', { states: [{ ...property, current: true }] }),
    row(3, '다른 물건은 파란색', {
      states: [{ key: '다른 항목', subject: '연필', attribute: '색', current: false }],
    }),
  ]
  const current = ask(old, '지금 장부 위치', [0.98, 0.86, 0.5])
  assert.deepEqual(current.turns, [2])
  assert.doesNotMatch(current.lines.join('') + JSON.stringify(current.report), /private-topic-key/)
  assert.deepEqual(ask(old, '원래 장부 위치', [0.86, 0.99, 0.5]).turns, [1])
  assert.deepEqual(ask(old, '원래와 지금 장부 위치', [0.9, 0.9, 0.5]).turns, [1, 2])
  assert.deepEqual(
    ask(old, '현재 장부 위치', [0.97, 0.91, 0.89], { selection: new Map([[1, 'pin']]) }).turns,
    [2],
  )
})

test('a topic match is insufficient for specific questions without a value in the quoted evidence', () => {
  const old = [row(1, '기차표가 매진되었다', { keywords: ['다섯 장', '토요일'] })]
  for (const draft of ['기차표는 몇 장 샀어?', '기차표 가격이 얼마야?', '기차표를 무슨 요일에 샀어?']) {
    assert.deepEqual(ask(old, draft, [0.98]).turns, [])
  }
  const grounded = [row(1, '기차표를 다섯 장 샀다'), row(2, '기차표는 매진이었다')]
  assert.deepEqual(ask(grounded, '기차표는 몇 장 샀어?', [0.87, 0.99]).turns, [1])
})

test('shared titles do not override a specific role, and a bare ambiguous name never suffices', () => {
  const people = [
    { id: 'west', name: '주현', label: '주현 [서]', keywords: ['서관 안내원'] },
    { id: 'east', name: '주현', label: '주현 [동]', keywords: ['동관 안내원'] },
  ]
  const old = people.map((p, i) =>
    row(i + 1, '분실물 보관 안내 ' + (i ? '유리함' : '데스크'), {
      characterIds: [p.id],
      characters: [p.label],
    }),
  )
  const options = { distinguishNamesakes: true, vocabulary: () => ({ names: ['주현'], people, hints: [] }) }
  for (const draft of ['주현?', '주현 씨는?', '주현이는 누구였지?']) {
    assert.deepEqual(ask(old, draft, [0.94, 0.95], options).turns, [])
  }
  const request = '서관 안내원 주현이가 분실물 보관하는 곳은?'
  const unbound = [
    row(1, '주현이 분실물 보관'),
    row(2, '동관 주현이 분실물 보관'),
    row(3, '서관 주현이 분실물 보관'),
  ]
  assert.deepEqual(ask(unbound, request, [0.95, 0.94, 0.9], options).turns, [3])
  assert.deepEqual(ask(old, request, [0.91, 0.92], options).turns, [1])
  assert.deepEqual(ask(old, request, [0.91], { ...options, historyTurns: 2 }).turns, [1])
})

test('concrete questions check the right units and identifiers, while process questions need no number', () => {
  const old = [row(1, '보관함 번호를 지우고 종이를 교체했다. 뚜껑은 보라색이다. 무게는 3kg이다.')]
  for (const draft of [
    '보관함 번호는?',
    '보관함 이름이 뭐야?',
    '보관함 몇 개야?',
    '보관함 연락처를 알려줘',
    '보관함 설치 연도는?',
    '보관함 점검 날짜는 언제야?',
    '보관함 관리인 이메일 주소는?',
    '보관함에서 누가 지갑을 꺼냈어?',
  ]) {
    assert.deepEqual(ask([row(1, '보관함을 열었다')], draft, [0.98]).turns, [])
  }
  for (const draft of ['보관함 번호를 쓰는 과정이 어떻게 돼?', '보관함 무슨 색이야?', '보관함 몇 kg이지?']) {
    assert.deepEqual(ask(old, draft, [0.94]).turns, [1])
  }
  assert.deepEqual(ask(old, '보관함 몇 층에 있어?', [0.94]).turns, [])
  assert.deepEqual(ask(old, '보관함에 넣은 서류는 뭐였지?', [0.85]).turns, [])
  assert.deepEqual(ask(old, '보관함에 넣은 서류는 뭐였지?', [0.94]).turns, [1])
  const ordered = [row(1, '수연이 원두 한 봉지를 주문했다.'), row(2, '원두 배송은 2천 원이다.')]
  assert.deepEqual(ask(ordered, '원두 배송에 얼마를 냈지?', [0.98, 0.89]).turns, [2])
  assert.deepEqual(ask(ordered, '원두 시음회를 어디서 했지?', [0.98, 0.89]).turns, [])
})

test('past and current selectors cover recent shortfalls and legacy records with actual change cues', () => {
  const meta = { keywords: ['비품'], characters: ['가람'] }
  const property = { key: 'key', subject: '비품', attribute: '장소' }
  const old = [
    row(1, '비품은 창가에 보관한다', { ...meta, states: [{ ...property, current: false }] }),
    row(2, '비품 보관 장소를 금고로 변경했다', { ...meta, states: [{ ...property, current: true }] }),
  ]
  const legacy = old.map((x) => ({ ...x, states: undefined }))
  for (const prompt of ['요새 비품은?', '이번 비품 위치', '바뀐 뒤 비품은?']) {
    assert.deepEqual(ask(old, prompt, [0.91, 0.9]).turns, [2])
    assert.deepEqual(ask(legacy, prompt, [0.91, 0.9]).turns, [2])
  }
  for (const prompt of ['첫 비품 장소', '비품 이전 위치', '바뀌기 전 비품은?']) {
    assert.deepEqual(ask(old, prompt, [0.9], { historyTurns: 2 }).turns, [1])
    assert.deepEqual(ask(legacy, prompt, [0.9, 0.91]).turns, [1])
  }
})
