import assert from 'node:assert/strict'
import test from 'node:test'
import type { ContextChunk } from '../shared/types.ts'
import { hybridRank } from '../server/memory/hybridRank.ts'
import { answerEvidence } from '../server/memory/recallEvidence.ts'
import { identifyPeople, type Person } from '../server/memory/recallPeople.ts'

function pair(left: string, right: string): Person[] {
  return [left, right].map((role, i) => ({
    id: 'person' + i,
    name: '주아',
    label: '주아 [00000' + i + ']',
    keywords: ['주아', role],
  }))
}
function scene(turn: number, summary: string, person: Person, keywords: string[] = []): ContextChunk {
  return {
    turn,
    summary,
    characters: [person.label],
    characterIds: [person.id],
    keywords,
    source: 'model',
    facts: [],
    factIds: [],
    relations: [],
  }
}
function recall(
  draft: string,
  people: Person[],
  records: ContextChunk[],
  scores: number[],
  distinguishNamesakes?: boolean,
) {
  const { pool } = hybridRank({
    draft,
    people,
    distinguishNamesakes,
    names: people.map((p) => p.name),
    sensitivity: 50,
    candidates: records.map(({ turn, summary }) => ({ turn, input: summary, answer: '' })),
    records: new Map(records.map((r) => [r.turn, r])),
    semantic: new Map(records.map((r, i) => [r.turn, scores[i]])),
    eligible: [],
    recent: [],
  })
  return pool.map((m) => m.chunk.turn)
}

test('a profession described before a name resolves close matches and atomic facts consistently', () => {
  for (const [left, right, description] of [
    ['사진작가', '편집장', '카메라를 메고 다니는'],
    ['인쇄소 사장', '사진사', '책을 찍어 내는'],
    ['사진사', '인쇄소 사장', '카메라를 들고 다니는'],
    ['이발사', '미용사', '수염을 다듬는'],
    ['목수', '화가', '나무를 깎는'],
    ['교사', '기자', '학생들을 가르치는'],
    ['제빵사', '주방장', '빵 굽는'],
  ]) {
    const people = pair(left, right)
    const draft = description + ' 주아 씨가 단골에게 뭘 줬지?'
    const records = [
      scene(1, '주아는 단골에게 수첩을 줬다.', people[0]),
      scene(2, '주아는 단골에게 손수건을 줬다.', people[1]),
    ]
    assert.deepEqual(recall(draft, people, records, [0.86, 0.93], true), [1], description)
    const { allowsFact } = identifyPeople(draft, people, undefined, true)
    assert.equal(allowsFact(people[0].label, '수첩을 줬다.'), true)
    assert.equal(allowsFact('주아', left + ' 주아는 수첩을 줬다.'), true)
    assert.equal(allowsFact('주아', right + ' 주아는 손수건을 줬다.'), false)
    assert.equal(allowsFact(people[1].label, left + '에게 손수건을 줬다.'), false)
    assert.equal(allowsFact('주아', '선물은 열쇠였다.'), false)
  }
})

test('a shared profession or a bare prop cannot break a tie, explicit labels override descriptions', () => {
  const people = pair('서쪽 사진사', '동쪽 사진사')
  const records = people.map((p, i) => scene(i + 1, '주아의 약속 장소 ' + i, p))
  assert.deepEqual(recall('사진 찍는 주아 약속 장소', people, records, [0.9, 0.9], true), [])
  assert.deepEqual(recall('사진 찍는 주아 [000001] 약속 장소', people, records, [0.93, 0.86], true), [2])
  const other = pair('사진사', '교사')
  assert.deepEqual(recall('카메라 가격을 알아본 주아 약속 장소', other, records, [0.9, 0.9], true), [])
  const { allowsFact } = identifyPeople('서쪽 사진사 주아의 약속 장소는?', people, ['주아', '소라'], true)
  assert.equal(allowsFact('소라', '소라가 카페에서 기다렸다.'), false)
  assert.equal(allowsFact(undefined, '서쪽 주아가 카페에서 기다렸다.'), true)
  assert.equal(allowsFact('음료 가격', '레몬차 3천 원'), true)
})

test('ordinary scene search ignores identity clues by default while still filtering unrelated people', () => {
  const people = pair('사진사', '교사')
  const other = { ...people[1], id: 'third', name: '소라', label: '소라' }
  const cast = [...people, other]
  const records = cast.map((p, i) => scene(i + 1, p.name + '의 산책길 ' + i, p))
  for (const draft of [
    '사진사 주아의 산책길',
    '카메라를 메고 다니는 주아의 산책길',
    '주아 [000000] 산책길',
  ]) {
    assert.deepEqual(recall(draft, cast, records, [0.9, 0.9, 0.99]), [2, 1])
    assert.deepEqual(recall(draft, cast, records, [0.9, 0.9, 0.99], false), [2, 1])
    assert.deepEqual(recall(draft, cast, records, [0.9, 0.9, 0.99], true), [1])
  }
})

test('concrete facts need a value, never just a keyword for a similar scene', () => {
  const people = pair('재단사', '작가')
  const record = scene(1, '재단사 주아가 재봉틀을 빌렸다.', people[0], ['브랜드', '제목', '보증인', '3만 원'])
  for (const [draft, attribute, content] of [
    ['재단사 주아의 재봉틀은 어느 회사 제품이야?', '제조사', '비단공방'],
    ['재단사 주아의 계약에 보증을 선 사람은 누구야?', '보증인', '수연'],
    ['재단사 주아가 재봉틀을 빌린 대여료는?', '대여료', '3만 원'],
    ['재단사 주아가 읽은 그림책 제목이 뭐야?', '도서 제목', '새벽빛'],
  ]) {
    assert.deepEqual(recall(draft, people, [record], [0.99]), [])
    assert.equal(answerEvidence(draft)(record.summary), false)
    assert.equal(answerEvidence(draft)(content, attribute), true)
    assert.equal(answerEvidence(draft)('기록이 없다.', attribute), false)
    assert.equal(answerEvidence(draft)(draft), false)
  }
  assert.equal(answerEvidence('재봉틀은 어느 브랜드야?')('재봉틀은 단비사 제품이다.'), true)
  assert.equal(answerEvidence('보증인이 누구야?')('민호가 보증을 섰다.'), true)
})

test('one event can be identified by condition or action alongside similar evidence for the same actor', () => {
  const [first, second] = pair('악사', '가수')
  const records = [
    scene(1, '창문을 가리키고 잠시 생각한 다음 폭설로 창문을 세 번 두드렸다.', first),
    scene(2, '안개가 끼자 창문을 열었다.', first),
    scene(3, '약속을 지켰다.', second),
  ]
  for (const ask of ['폭설 때문에 창문에 무슨 일이 있었지?', '창문을 두드린 건 무슨 뜻이야?']) {
    assert.deepEqual(recall(ask, [first, second], records, [0.9, 0.906, 0.904]), [3, 1])
  }
  assert.deepEqual(
    recall('폭설 때문에 생긴 일과 안개가 낀 날 비교해줘', [first], records.slice(0, 2), [0.9, 0.906]),
    [2, 1],
  )
})
