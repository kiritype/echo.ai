import test from 'node:test'
import assert from 'node:assert/strict'
import { completedTurns, defaultRecall, type Turn, type TurnRecallMode } from '../shared/types.ts'
import { collectRecall } from '../server/memory/recall.ts'
import { tokens } from '../server/chat/transcript.ts'

const user = (content: string): Turn => ({ role: 'user', content })
const answer = (content: string): Turn => ({ role: 'assistant', content })
const pair = (input: string, reply: string) => [user(input), answer(reply)]
const tail = [...pair('산책', '햇빛'), user('지도책')]
const transcript = [
  answer('첫 대사'),
  ...pair('책장', '찻잔'),
  ...pair('옷장', '구두'),
  ...pair('지도책', '항구'),
  ...tail,
]
function search(
  selection: [number, TurnRecallMode | 'once'][],
  options: Partial<Parameters<typeof collectRecall>[0]> = {},
) {
  const messages = options.messages ?? transcript
  return collectRecall({
    messages,
    historyAvailable: completedTurns(messages),
    historyIncluded: 1,
    historyTurns: 1,
    recall: defaultRecall,
    remaining: 8192,
    vocabulary: () => ({ names: [], hints: [] }),
    selection: new Map(selection),
    ...options,
  })
}

test('one-time requests precede automatic hits and raw pins do not enter the quotation budget', () => {
  const { lines, recallReport, recallTerms } = search([
    [1, 'pin'],
    [2, 'once'],
  ])
  assert.deepEqual(
    recallReport.included.map(({ turn, source }) => [turn, source]),
    [
      [2, 'once'],
      [3, 'input'],
    ],
  )
  assert.equal(recallReport.matches, 2)
  assert.match(lines[0], /과거 기록.*\n\[2턴\] .*옷장.*구두/)
  assert.doesNotMatch(lines.join(''), /책장|찻잔/)
  assert.deepEqual(recallTerms, [{ turn: 3, keywords: ['지도책'] }])
  assert.doesNotMatch(JSON.stringify(recallReport), /옷장|책장|지도책/)
  const next = search([[1, 'pin']])
  assert.deepEqual(
    next.recallReport.included.map(({ turn }) => turn),
    [3],
  )
})

test('one-time choices report the retrieval limit separately from the remaining budget', () => {
  const first = search([[2, 'once']], { recall: { ...defaultRecall, limit: 1 } })
  const cost = tokens('\n\n' + first.lines[0])
  const selection: [number, TurnRecallMode | 'once'][] = [
    [2, 'once'],
    [1, 'once'],
  ]
  const limited = search(selection, { recall: { ...defaultRecall, limit: 1 } })
  assert.equal(limited.recallReport.matches, 3)
  assert.deepEqual(limited.recallReport.selected, [
    { turn: 2, mode: 'once', outcome: 'included' },
    { turn: 1, mode: 'once', outcome: 'limit' },
  ])
  const tight = search(selection, { remaining: cost })
  assert.deepEqual(tight.lines, first.lines)
  assert.equal(tight.recallReport.selected?.[1].outcome, 'budget')
  assert.equal(search(selection, { remaining: 0 }).recallReport.selected?.[0].outcome, 'budget')
})

test('exclusions remove candidates and recent clues without shifting the history window', () => {
  const messages = [...pair('지도책', '항구'), ...pair('정원', '수국'), ...pair('산책', '수국'), ...tail]
  const withClues = search([[1, 'exclude']], { messages, historyIncluded: 2, historyTurns: 2 })
  assert.deepEqual(
    withClues.recallReport.included.map(({ turn, source }) => [turn, source]),
    [[2, 'recent']],
  )
  const excluded = search(
    [
      [1, 'exclude'],
      [3, 'exclude'],
      [4, 'once'],
    ],
    {
      messages,
      historyIncluded: 2,
      historyTurns: 2,
    },
  )
  assert.equal(excluded.recallReport.excludedCount, 2)
  assert.deepEqual(excluded.recallReport.selected, [{ turn: 4, mode: 'once', outcome: 'history' }])
  assert.equal(excluded.recallReport.matches, 0)
  assert.deepEqual(excluded.lines, [])
})

test('a direct selection overrides the keyword rule for truncated recent turns and never repeats history', () => {
  const { recallReport, recallTerms } = search(
    [
      [1, 'exclude'],
      [2, 'once'],
      [3, 'once'],
      [4, 'once'],
    ],
    {
      historyTurns: 3,
    },
  )
  assert.equal(recallReport.recentMatches, 2)
  assert.equal(recallReport.matches, 2)
  assert.deepEqual(
    recallReport.included.map(({ turn, recentFallback }) => [turn, recentFallback]),
    [
      [2, true],
      [3, true],
    ],
  )
  assert.deepEqual(recallTerms, [])
  assert.equal(recallReport.selected?.find((item) => item.turn === 4)?.outcome, 'history')
  const allRecent = search([[1, 'once']], { historyIncluded: 4, historyTurns: 4 })
  assert.equal(allRecent.recallReport.selected?.[0].outcome, 'history')
  assert.deepEqual(allRecent.lines, [])
})

test('a one-time passage clips both sides within budget and drops presentation-only data', () => {
  const messages = [
    ...pair('![비밀](https://example.com/1.png)', '{{img::비밀}}\n<Status status="비밀" />'),
    ...pair('기록 ' + '가'.repeat(900), '![비밀](https://example.com/2.png) 약속 ' + '나'.repeat(900)),
    ...tail,
  ]
  const { recallReport, lines } = search(
    [
      [1, 'once'],
      [2, 'once'],
    ],
    {
      messages,
      recall: { ...defaultRecall, budget: 256 },
    },
  )
  assert.equal(recallReport.selected?.[0].outcome, 'empty')
  assert.equal(recallReport.matches, 1)
  const [entry] = recallReport.included
  assert.equal(entry.excerpt, true)
  assert.equal(entry.hits, 0)
  assert.ok(entry.tokens <= 256)
  assert.equal(entry.tokens, tokens('\n\n' + lines[0]))
  assert.match(lines[0], /\[2턴 발췌\] .*기록.*….*약속.*…/)
  assert.doesNotMatch(lines[0], /비밀|Status|img::|example\.com/)
})

test('disabled and shortfall cases report selections without injecting quotes or collecting terms', () => {
  for (const options of [
    { historyTurns: 0, historyIncluded: 0 },
    { recall: { ...defaultRecall, enabled: false } },
    { historyIncluded: 0, remaining: 0 },
  ]) {
    const { recallReport, lines } = search([[2, 'once']], {
      ...options,
      vocabulary: () => assert.fail('unnecessary vocabulary access'),
    })
    assert.equal(recallReport.selected?.[0].outcome, recallReport.enabled ? 'budget' : 'disabled')
    assert.deepEqual(lines, [])
  }
})

test('a reroll prefix cannot retrieve the discarded reply, and stale pins are ignored', () => {
  const messages = transcript.slice(0, -2)
  const { recallReport } = search(
    [
      [4, 'once'],
      [7, 'pin'],
      [8, 'exclude'],
    ],
    { messages },
  )
  assert.deepEqual(recallReport.selected, [{ turn: 4, mode: 'once', outcome: 'unavailable' }])
  assert.equal(recallReport.excludedCount, undefined)
  assert.deepEqual(recallReport.included, [])
})

test('an automatic keyword hit cannot repeat a selected passage with an identical transcript', () => {
  const messages = [...pair('지도책', '항구'), ...pair('지도책', '항구'), ...tail]
  const once = search([[1, 'once']], { messages }).recallReport
  assert.equal(once.matches, 1)
  assert.deepEqual(
    once.included.map(({ turn, source }) => [turn, source]),
    [[1, 'once']],
  )
  const pinned = search([[1, 'pin']], { messages }).recallReport
  assert.equal(pinned.matches, 0)
  assert.deepEqual(pinned.included, [])
})
