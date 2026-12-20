import assert from 'node:assert/strict'
import test from 'node:test'
import { rankRecall, type Exchange } from '../server/memory/recallRank.ts'

const pair = (turn: number, input: string, answer = ''): Exchange => ({ turn, input, answer })

test('recall follows recent scene clues across the entire original window and prefers explicit keywords', () => {
  const old = [
    pair(1, '폐역에서 펼쳐.', '시계탑 옆, 노란 우산을 보고 휘파람을 세 번 불었다.'),
    pair(2, '전망대에 갔어.', '유성우를 관측했다.'),
    pair(3, '따뜻한 밀크티 한 잔.'),
  ]
  const recent = Array.from({ length: 10 }, (_, i) => pair(i + 4, '다음'))
  recent[0].answer = '밀크티가 식었다.'
  recent[7].answer = '노란   우산이 보인다.'
  recent[9].input = '폐역으로 돌아와.'
  const hints = ['노란 우산', '시계탑', '유성우']
  const hits = rankRecall(old, recent, '그때 신호가 뭐였지?', [], hints)
  assert.deepEqual(
    hits.map((x) => x.chunk.turn),
    [1, 3],
  )
  assert.deepEqual(hits[0].keywords.sort(), ['노란 우산', '폐역'])
  assert.equal(hits[0].source, 'recent')
  const explicit = rankRecall(old, recent, '유성우는 언제였어?', [], hints)
  assert.equal(explicit[0].chunk.turn, 2)
  assert.equal(explicit[0].source, 'input')
  const both = rankRecall(old, recent, '휘파람은 왜?', [], hints)
  assert.equal(both[0].source, 'both')
  assert.equal(both[0].keywords[0], '휘파람')
})

test('recall treats names, stock text and hints absent from the query as insufficient evidence', () => {
  const old = [
    pair(1, '이루나는 물었다.', '수첩을 열었다.'),
    pair(2, '이루나는 물었다.', '열쇠를 건넸다.'),
    pair(3, '이루나는 물었다.', '종소리가 들렸다.'),
    pair(4, '이루나는 물었다.', '불빛이 보였다.'),
  ]
  const recent = [pair(5, '그때, 그거 기억나?', '이루나는 물었다.')]
  assert.deepEqual(rankRecall(old, recent, '이루나는?', ['이루나'], ['열쇠']), [])
  assert.deepEqual(rankRecall(old, [], '그거 기억나?', ['이루나'], ['열쇠']), [])
  assert.deepEqual(rankRecall([pair(1, 'It is on my table')], [], 'What is it about?', [], []), [])
  const hits = rankRecall(old, recent, '이루나는 열쇠를 어디 뒀지?', ['이루나'], ['열쇠'])
  assert.deepEqual(
    hits.map((x) => x.chunk.turn),
    [2],
  )
})

test('recall normalizes Korean particles, Latin boundaries, width, decimal frequencies and mixed scripts', () => {
  const old = [pair(1, 'education?'), pair(2, 'ＣＡＴ을 보았어.'), pair(3, '99.7 MHz의 고양이가 기다렸다.')]
  assert.deepEqual(
    rankRecall(old, [], 'Cat!', [], []).map((x) => x.chunk.turn),
    [2],
  )
  assert.deepEqual(rankRecall(old, [], 'cat_2', [], []), [])
  const [match] = rankRecall(old, [], '고양이 99.7 mhz', [], ['99.7 MHz'])
  assert.equal(match.chunk.turn, 3)
  assert.ok(match.keywords.includes('고양이'))
  assert.ok(match.keywords.includes('99.7 mhz'))
})

test('recall gives one vote per distinct exchange and suppresses duplicates also found in the recent window', () => {
  const old = [pair(1, 'Amber'), pair(2, 'amber   '), pair(3, 'jade'), pair(4, 'onyx')]
  const recent = [pair(5, 'jade'), pair(6, 'amber', 'onyx '.repeat(40))]
  const hits = rankRecall(old, recent, '', [], [])
  assert.deepEqual(
    hits.map((x) => x.chunk.turn),
    [2, 4],
  )
  assert.deepEqual(rankRecall(old, recent, '', [], []), hits)
  assert.deepEqual(rankRecall([], recent, 'amber', [], []), [])
})

test('an explicit person and object take precedence over the same object involving someone else', () => {
  for (const person of ['소라', '연']) {
    const old = [
      pair(1, person + '에게 전달', '황동 열쇠는 부두'),
      pair(2, '영희에게 전달', '황동 열쇠는 창고'),
      pair(3, person + '가 돌아왔다'),
    ]
    const names = [person, '영희']
    const hits = rankRecall(old, [], person + '의 열쇠는 어디야?', names, [])
    assert.deepEqual(
      hits.map((hit) => hit.chunk.turn),
      [1, 2],
    )
    assert.deepEqual(hits[0].keywords, ['열쇠', person])
    assert.deepEqual(rankRecall(old, [], person + '?', names, []), [])
  }
})
