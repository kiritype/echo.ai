import { randomUUID } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  completedTurns,
  currentFact,
  type Bot,
  type Memory,
  type MemoryFact,
  type Turn,
  type TurnChunk,
} from '../shared/types.ts'
import {
  applyObservations,
  effectiveFacts,
  manualFacts,
  type RecordingOwners,
} from '../server/memory/facts.ts'
import { buildContext } from '../server/memory/memory.ts'
import { extractionPrompt, mergeExtraction } from '../server/memory/extraction.ts'
import { participantDirectory } from '../server/memory/prompt.ts'
import { snapshotMapper } from '../server/storage/records.ts'
import { Store } from '../server/storage/store.ts'

const bot: Bot = {
  id: randomUUID(),
  title: '항구',
  description: '',
  cover: '',
  tags: [],
  prompt: '이어 쓰기',
  greeting: '',
  characters: [],
  images: [],
  lore: [],
  components: [],
}
const empty: Memory = { facts: [], relations: [], summary: '' }
const opt = { userName: '여행자', persona: '', platformPrompt: '', contextSize: 4096 }
const user = (content: string): Turn => ({ role: 'user', content })
const answer = (content: string): Turn => ({ role: 'assistant', content })
const exchange = [user('열쇠는?'), answer('방문했다.')]
const state = (value: string) => ({
  subject: '은빛 열쇠',
  attribute: '위치',
  content: '은빛 열쇠는 ' + value + '에 있다.',
  keywords: ['열쇠'],
})
const fact = (value: string): MemoryFact => ({
  ...state(value),
  id: randomUUID(),
  pinned: false,
  validFrom: 1,
})
const window = { firstTurn: 8, throughTurn: 10, previousIds: [] }

const home = (place: string) => ({
  subject: '태린',
  attribute: '거주지: ' + place,
  content: '태린은 ' + place + '에 산다.',
  keywords: ['태린'],
})

test('a recorder putting the value inside the attribute still creates one residence timeline', () => {
  const before = home('흰 등대 사택')
  const after = home('초록 지붕집')
  const changes = applyObservations(
    [],
    [
      { ...after, turn: 2, attribute: '거주지 ： 초록 지붕집' },
      { ...before, turn: 1 },
      { ...after, turn: 3, attribute: '거주지' },
    ],
    window,
  )
  assert.deepEqual(
    changes.map(({ attribute, content, validFrom, validUntil }) => [
      attribute,
      content,
      validFrom,
      validUntil,
    ]),
    [
      ['거주지', before.content, 8, 9],
      ['거주지', after.content, 9, undefined],
    ],
  )
  const valueOnly = applyObservations([], [{ ...before, content: '태린이 이사했다.' }], window)
  assert.equal(valueOnly[0].attribute, '거주지')
  assert.match(valueOnly[0].content, /흰 등대 사택/)
})

test('old unclosed residences have a non-mutating chronological view tied to the snapshot', () => {
  const earlier = { ...fact(''), ...home('흰 등대 사택'), validFrom: 1 }
  const current = { ...fact(''), ...home('초록 지붕집'), validFrom: 5 }
  const stored = [current, earlier]
  const original = structuredClone(stored)
  const projected = effectiveFacts(stored)
  assert.deepEqual(
    projected.map((f) => [f.id, f.attribute, f.validUntil]),
    [
      [current.id, '거주지', undefined],
      [earlier.id, '거주지', 5],
    ],
  )
  assert.deepEqual(effectiveFacts(projected), projected)
  assert.equal(currentFact(effectiveFacts([earlier])[0]), true)
  const previous: string[] = []
  const prompt = extractionPrompt(
    bot,
    { ...empty, facts: stored },
    [user('태린은?'), answer('이사했다.')],
    '여행자',
    4096,
    {
      summaryLength: 300,
      summaryGuide: '',
      onPreviousFact: (id) => previous.push(id),
    },
  )
  assert.deepEqual(previous, [current.id])
  assert.deepEqual(JSON.parse(prompt.messages[0].content).previousFacts, [
    { ...home('초록 지붕집'), attribute: '거주지' },
  ])
  assert.deepEqual(applyObservations(stored, [state('광장')], window).slice(0, 2), original)
  const changed = applyObservations(stored, [home('물안개 골목')], window)
  assert.deepEqual(
    changed.map((f) => f.validUntil),
    [10, 5, undefined],
  )
  assert.deepEqual(
    changed.filter(currentFact).map((f) => f.content),
    [home('물안개 골목').content],
  )
  assert.deepEqual(stored, original)
})

test('repairs never rewrite protected records or combine arbitrary qualified attributes', () => {
  for (const patch of [{ manual: true }, { pinned: true }, { validFrom: undefined }]) {
    const old = { ...fact(''), ...home('흰 등대 사택'), ...patch }
    const changes = applyObservations([old], [home('초록 지붕집')], window)
    assert.deepEqual(changes[0], old)
    assert.equal(changes[1].pending, true)
    assert.equal(changes[1].replaces, old.id)
    assert.deepEqual(effectiveFacts(changes), changes)
  }
  const related = ['관계: 여울', '관계: 은수', '소지품=열쇠', '소지품=책'].map((attribute) => ({
    ...home(''),
    attribute,
    content: attribute,
  }))
  assert.deepEqual(
    applyObservations([], related, window)
      .filter(currentFact)
      .map((f) => f.attribute),
    related.map((f) => f.attribute),
  )
})

test('a recorder wrapping a unique name still updates one residence and binds the same participant', () => {
  const character = { id: 'a', name: '태린', avatar: '', description: '' }
  const story = { ...bot, characters: [character] }
  const people = participantDirectory(story, opt.userName)
  for (const distinguishNamesakes of [false, true]) {
    const chunks: TurnChunk[] = []
    const next = mergeExtraction(
      empty,
      JSON.stringify({
        chunks: [
          {
            turn: 1,
            summary: '첫 집',
            characters: ['[태린]'],
            facts: [{ ...home('흰 등대 사택'), subject: '[태린]' }],
            relations: [{ from: '[태린]', to: opt.userName, label: '이웃' }],
          },
          { turn: 2, summary: '이사', facts: [home('초록 지붕집')] },
        ],
      }),
      people,
      { ...window, distinguishNamesakes },
      (chunk) => chunks.push(chunk),
    )
    assert.deepEqual(chunks[0].characters, ['태린'])
    assert.deepEqual(chunks[0].participants, [{ label: '태린', id: 'a' }])
    assert.equal(next.relations[0].fromId, 'a')
    assert.deepEqual(
      next.facts.map((f) => [f.subject, f.attribute, f.validUntil]),
      [
        ['태린', '거주지', 9],
        ['태린', '거주지', undefined],
      ],
    )
  }
})

test('viewing an old bracketed subject keeps snapshots, protected facts and literal names intact', () => {
  const character = { id: 'a', name: '태린', avatar: '', description: '' }
  const people = participantDirectory({ ...bot, characters: [character] }, opt.userName)
  const early = { ...fact(''), ...home('흰 등대 사택'), subject: '[태린]', attribute: '거주지' }
  const late = { ...fact(''), ...home('골목집'), attribute: '거주지', validFrom: 4 }
  const original = structuredClone(early)
  const viewed = effectiveFacts([early, late], people)
  assert.deepEqual(viewed, [{ ...early, subject: '태린', validUntil: 4 }, late])
  assert.deepEqual(applyObservations([early], [state('광장')], window, people)[0], original)
  const moved = applyObservations([early], [home('골목집')], window, people)
  assert.deepEqual(moved[0], { ...original, validUntil: 10 })
  assert.deepEqual(early, original)
  for (const patch of [{ manual: true }, { pinned: true }, { pending: true }, { validFrom: undefined }]) {
    const protectedFact = { ...early, ...patch }
    assert.deepEqual(effectiveFacts([protectedFact, late], people), [protectedFact, late])
  }
  for (const name of ['태린', '[태린]']) {
    for (const enabled of [false, true]) {
      const story = { ...bot, characters: [character, { ...character, id: 'b', name, enabled }] }
      const directory = participantDirectory(story, opt.userName, undefined, true)
      assert.deepEqual(effectiveFacts([early, late], directory), [early, late])
      const result = mergeExtraction(
        empty,
        JSON.stringify({
          facts: [early],
          relations: [{ from: early.subject, to: opt.userName, label: '친구' }],
        }),
        directory,
        window,
      )
      if (name === '[태린]' && enabled) {
        assert.equal(result.facts[0].subject, '[태린]')
        assert.equal(result.relations[0].fromId, 'b')
      } else assert.deepEqual(result, empty)
    }
  }
})

test('recording without the lab switch hides internal labels and never guesses shared identities', () => {
  const characters = ['abc1234', 'def4567'].map((id) => ({
    id, name: '태린', avatar: '', description: '', keywords: ['사진사'],
  }))
  const story = { ...bot, characters }
  const label = '태린 [abc123]'
  const old = { ...fact(''), ...home('등대'), subject: label }
  const pinned = { ...old, id: randomUUID(), pinned: true, attribute: '직업', content: label + '은 사진사다.' }
  const other = { ...fact('정원'), content: label + '이 둔 은빛 열쇠는 정원에 있다.', keywords: [label, '열쇠'] }
  const memory = {
    summary: label + '이 왔다.',
    facts: [old, pinned, other],
    relations: [{ id: 'r', fromId: characters[0].id, from: '태린', to: opt.userName, label: '친구', detail: '' }],
  }
  const copy = structuredClone(memory)
  const owners: RecordingOwners = new Map()
  const previousIds: string[] = []
  const prompt = extractionPrompt(
    story,
    memory,
    [user('사진사 태린의 열쇠는?'), answer('정원에 있어.')],
    opt.userName,
    4096,
    {
      summaryLength: 300,
      summaryGuide: '',
      owners,
      onPreviousFact: (id) => previousIds.push(id),
    },
  )
  const data = JSON.parse(prompt.messages[0].content)
  assert.doesNotMatch(prompt.system + prompt.messages[0].content, /동명이인|namesakes|abc123|def456/)
  assert.deepEqual(data.participants, [opt.userName])
  assert.deepEqual(data.previousRelations, [])
  assert.deepEqual(previousIds, [pinned.id, other.id])
  assert.equal(data.previousFacts[0].content, '태린은 사진사다.')
  assert.equal(owners.size, 0)
  owners.set(1, new Map([['태린', [label]]]))
  const subjects = [label, '태린', '[태린]', '[ 태린 ]', '태린 [임의]']
  const chunks: TurnChunk[] = []
  const next = mergeExtraction(
    memory,
    JSON.stringify({
      chunks: [{
        turn: 1,
        summary: '정원의 열쇠',
        facts: subjects.map((subject) => ({ ...home('골목집'), subject })),
        characters: subjects,
        relations: subjects.map((from) => ({ from, to: opt.userName, label: '경계' })),
      }],
    }),
    participantDirectory(story, opt.userName),
    { ...window, owners, previousIds },
    (chunk) => chunks.push(chunk),
  )
  assert.deepEqual(chunks[0].characters, [])
  assert.deepEqual(chunks[0].factIds, [])
  assert.deepEqual(chunks[0].relations, [])
  assert.deepEqual(next, copy)
  assert.deepEqual(memory, copy)
})

test('only verified namesake labels can update their own state, even with a wrong previous index', () => {
  const first = '태린 [abc123]'
  const second = '태린 [def456]'
  const people = new Map([
    [first, { name: '태린', id: 'a' }],
    [second, { name: '태린', id: 'b' }],
  ])
  const old = { ...fact(''), ...home('흰 등대 사택'), subject: first }
  const chunks: TurnChunk[] = []
  const result = mergeExtraction(
    { ...empty, facts: [old] },
    JSON.stringify({
      chunks: [
        {
          turn: 1,
          summary: '이사했다.',
          facts: [
            { ...home('초록 지붕집'), subject: second, previous: 1 },
            { ...home('잘못된 집'), subject: '태린', previous: 1 },
            { ...home('가짜 집'), subject: '태린 [abcdef]', previous: 1 },
          ],
        },
        { turn: 2, summary: '다시 이사했다.', facts: [{ ...home('골목집'), subject: second, previous: 1 }] },
      ],
    }),
    people,
    { ...window, previousIds: [old.id], distinguishNamesakes: true },
    (chunk) => chunks.push(chunk),
  )
  assert.deepEqual(result.facts[0], old)
  assert.deepEqual(
    result.facts.map((f) => [f.subject, f.validUntil]),
    [
      [first, undefined],
      [second, 9],
      [second, undefined],
    ],
  )
  for (const chunk of chunks) {
    assert.deepEqual(chunk.characters, [second])
    assert.deepEqual(chunk.participants, [{ label: second, id: 'b' }])
    assert.equal(chunk.factIds.length, 1)
  }
})

test('the role next to a shared name corrects a valid but wrong participant returned by the recorder', () => {
  const characters = ['사진사', '인쇄소 사장'].map((role, i) => ({
    name: '도현',
    id: i ? 'f901cb1' : '36a5171',
    avatar: '',
    description: role,
    includeName: true,
    keywords: [role],
  }))
  const story = { ...bot, characters }
  const photographer = '도현 [36a517]'
  const printer = '도현 [f901cb]'
  const owners: RecordingOwners = new Map()
  const messages = [
    user('사진사 도현이 사진을 보냈어.'),
    answer('사진을 받았다.'),
    user('인쇄소 사장 도현은 시험 인쇄에서 색판을 맞췄어.'),
    answer('인쇄소 사장 도현이 색판을 맞췄다.'),
    user('도현은 어때?'),
    answer('어느 사람을 말해?'),
  ]
  const prompt = extractionPrompt(story, empty, messages, opt.userName, 4096, {
    summaryLength: 300,
    summaryGuide: '',
    owners,
    distinguishNamesakes: true,
  })
  assert.deepEqual(JSON.parse(prompt.messages[0].content).namesakes, [
    { turn: 1, name: photographer, aliases: ['사진사'] },
    { turn: 2, name: printer, aliases: ['인쇄소 사장'] },
  ])
  const chunks: TurnChunk[] = []
  const generated = ['사진사', '인쇄소 사장', '다른 직업'].map((role, i) => ({
    turn: i + 1,
    summary: photographer + '은 ' + role + '이다.',
    characters: [photographer],
    facts: [{ subject: photographer, attribute: '직업', content: photographer + '은 ' + role + '이다.' }],
    relations: [{ from: opt.userName, to: photographer, label: role }],
  }))
  const result = mergeExtraction(
    empty,
    JSON.stringify({ chunks: generated }),
    participantDirectory(story, opt.userName),
    { ...window, owners, distinguishNamesakes: true },
    (chunk) => chunks.push(chunk),
  )
  assert.deepEqual(
    result.facts.map((f) => [f.subject, currentFact(f)]),
    [
      [photographer, true],
      [printer, true],
    ],
  )
  assert.deepEqual(
    result.relations.map((r) => r.toId),
    characters.map((c) => c.id),
  )
  assert.deepEqual(
    chunks.map((chunk) => chunk.characters),
    [[photographer], [printer], []],
  )
  assert.equal(chunks[1].participants?.[0].id, characters[1].id)
  assert.ok(chunks[1].summary.includes(printer))
  assert.ok(result.facts[1].content.includes(printer))
  assert.deepEqual(chunks[2].factIds, [])
})

test('a shared role alone cannot identify a namesake, two distinct roles can support a directed relationship', () => {
  const story = {
    ...bot,
    characters: ['선장', '항해사'].map((role, i) => ({
      name: '여울',
      id: i ? 'bcdefg' : 'abcdef',
      avatar: '',
      description: role,
      includeName: true,
      keywords: [role, '선원'],
    })),
  }
  const people = participantDirectory(story, opt.userName)
  const left = '여울 [abcdef]'
  const right = '여울 [bcdefg]'
  const owners: RecordingOwners = new Map()
  extractionPrompt(
    story,
    empty,
    [
      user('선원 여울에게 안부를 물었다.'),
      answer('선원이 대답했다.'),
      user('선장 여울이 항해사 여울에게 항로를 알려줬다.'),
      answer('항해사가 확인했다.'),
    ],
    opt.userName,
    4096,
    { summaryLength: 300, summaryGuide: '', owners, distinguishNamesakes: true },
  )
  const chunks: TurnChunk[] = []
  const next = mergeExtraction(
    empty,
    JSON.stringify({
      chunks: [1, 2].map((turn) => ({
        turn,
        summary: '배 위의 일',
        characters: [left, right],
        relations: [{ from: left, to: right, label: '동료' }],
      })),
    }),
    people,
    { ...window, owners, distinguishNamesakes: true },
    (chunk) => chunks.push(chunk),
  )
  assert.deepEqual(chunks[0].characters, [])
  assert.deepEqual(chunks[0].relations, [])
  assert.deepEqual(chunks[1].characters, [left, right])
  assert.equal(chunks[1].relations.length, 1)
  assert.deepEqual(
    next.relations.map((r) => [r.fromId, r.toId]),
    [['abcdef', 'bcdefg']],
  )
})

test('only current state reaches the writer and the next recorder, with authoritative batch turn bounds', () => {
  const m = mergeExtraction(
    empty,
    JSON.stringify({
      facts: [
        { ...state('광장'), turn: 2 },
        { ...state('항구'), subject: '은빛   열쇠', turn: 1 },
        { ...state('창고'), turn: 8888, validFrom: 9999, manual: true, pinned: true, id: randomUUID() },
        {
          content: '금빛 열쇠는 탑에 있다.',
          subject: '금빛 열쇠',
          attribute: '위치',
          keywords: ['열쇠'],
          turn: 1,
        },
      ],
    }),
    undefined,
    window,
  )
  assert.deepEqual(
    m.facts.map((f) => [f.validFrom, f.validUntil]),
    [
      [8, 9],
      [8, undefined],
      [9, 10],
      [10, undefined],
    ],
  )
  assert.ok(m.facts.every((f) => !f.manual && !f.pinned))
  const context = buildContext(bot, m, [user('은빛 열쇠는?')], opt)
  assert.equal(context.memoryUsage.facts, 2)
  assert.match(context.system, /창고/)
  assert.doesNotMatch(context.system, /광장|항구/)
  const sent = JSON.parse(extractionPrompt(bot, m, exchange, '여행자').messages[0].content)
  assert.deepEqual(
    sent.previousFacts.map((f: MemoryFact) => f.subject),
    ['금빛 열쇠', '은빛 열쇠'],
  )
  assert.doesNotMatch(JSON.stringify(sent.previousFacts), /광장|항구|validFrom|id"/)
  const again = applyObservations(m.facts, [state('항구')], { ...window, throughTurn: 11 })
  assert.equal(again.filter(currentFact).length, 2)
  assert.equal(again.at(-1)?.validFrom, 11)
  assert.notEqual(again[0].id, again.at(-1)?.id)
  assert.equal(m.facts.at(-1)?.validUntil, undefined)
})

test('manual, pinned and undated records need confirmation, and references never transfer across branches', () => {
  for (const patch of [{ manual: true }, { pinned: true }, { validFrom: undefined }]) {
    const old = { ...fact('광장'), ...patch }
    const result = applyObservations([old], [state('창고'), state('창고')], window)
    assert.equal(result.length, 2)
    assert.equal(result[0].validUntil, undefined)
    assert.equal(result[1].replaces, old.id)
    assert.equal(result[1].pending, true)
    const memory = { ...empty, facts: result }
    const writer = buildContext(bot, memory, [user('열쇠')], opt)
    assert.match(writer.system, /광장/)
    assert.doesNotMatch(writer.system, /창고/)
    const recorder = extractionPrompt(bot, memory, exchange, '여행자')
    assert.doesNotMatch(recorder.messages[0].content, /창고/)
    const branch = snapshotMapper()({ processed: 2, memory }).memory.facts
    assert.notEqual(branch[1].replaces, old.id)
    assert.equal(branch[1].replaces, branch[0].id)
  }
})

test('legacy unclassified records can be matched only by the recording request reference and need review', () => {
  const old = { id: randomUUID(), pinned: false, keywords: ['열쇠'], content: '오래된 열쇠 기록' }
  const result = applyObservations([old], [{ ...state('창고'), previous: 1 }], {
    ...window,
    previousIds: [old.id],
  })
  assert.equal(result[1].pending, true)
  assert.equal(result[1].replaces, old.id)
  assert.deepEqual(result[0], old)
  const other = applyObservations([fact('정원')], [{ ...state('창고'), subject: '금빛 열쇠', previous: 1 }], {
    ...window,
    previousIds: [old.id],
  })
  assert.equal(other.filter(currentFact).length, 2)
})

test('manual edits protect only edited facts and reject impossible intervals or duplicate current keys', () => {
  const original = [fact('항구')]
  assert.deepEqual(manualFacts(original, original, 2), original)
  assert.equal(manualFacts(original, [{ ...original[0], content: '직접 수정' }], 2)[0].manual, true)
  assert.throws(() => manualFacts(original, [{ ...original[0], attribute: '' }], 2), /대상과 속성/)
  assert.throws(() => manualFacts(original, [...original, fact('창고')], 2), /여러 개/)
  assert.throws(() => manualFacts(original, [{ ...original[0], validUntil: 3 }], 2), /유효 기간/)
  assert.throws(() => manualFacts(original, [{ ...original[0], validUntil: 0 }], 2), /유효 기간/)
  assert.equal(completedTurns([answer('첫 장면'), ...exchange, user('대기')]), 1)
  assert.equal(completedTurns([answer('첫 장면'), ...exchange], 2), 0)
})

test('a format-3 database without fact metadata opens unchanged, and rollback restores state across restart', (t) => {
  const store = new Store(':memory:')
  const db = store.db
  t.after(() => db.close())
  store.saveBot(bot)
  const room = store.create(bot)
  store.replaceAfter(room.id, 0, exchange)
  const old = { id: randomUUID(), content: '예전 사실', keywords: [], pinned: false }
  store.saveMemory(store.room(room.id), { processed: 2, memory: { ...empty, facts: [old] } }, '기존 기록')
  db.exec('DROP TABLE fact_state')
  const upgraded = new Store(db)
  assert.deepEqual(upgraded.room(room.id).memory.facts, [old])
  const one = { ...empty, facts: [old, fact('부두')] }
  upgraded.saveMemory(upgraded.room(room.id), { processed: 2, memory: one }, '첫 상태', 'model')
  upgraded.replaceAfter(room.id, 2, exchange)
  const next = applyObservations(one.facts, [state('공원')], {
    firstTurn: 2,
    throughTurn: 2,
    previousIds: [],
  })
  upgraded.saveMemory(
    upgraded.room(room.id),
    { processed: 4, memory: { ...empty, facts: next } },
    '상태 변경',
    'model',
  )
  const reopened = new Store(db)
  const saved = reopened.room(room.id)
  assert.deepEqual(saved.memory.facts, next)
  assert.equal(reopened.create(bot, saved, 2).memory.facts[1].validUntil, undefined)
  const rollback = reopened.deletePair(saved, saved.messageIds![2], saved.messageIds![3])
  assert.deepEqual(rollback.memory, one)
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0)
  assert.ok(reopened.history('room:' + room.id).some((x) => x.invalidated && x.note === '상태 변경'))
})

test('scene context competes fairly with raw messages and the preview flags excluded records', () => {
  const scene = {
    ...bot,
    characters: [
      { id: 'x', name: '미나', avatar: '', always: false, description: '항해사. ' + '나'.repeat(180) },
    ],
    lore: [
      {
        id: 'l1',
        title: '위험',
        keywords: [],
        enabled: true,
        always: true,
        content: '입장 금지' + '마'.repeat(175),
      },
    ],
  }
  const memory = {
    ...empty,
    summary: '가'.repeat(200),
    facts: [{ id: 'key', content: '은제품은 사용 금지.' + '다'.repeat(170), pinned: true, keywords: [] }],
  }
  const turns = Array.from({ length: 10 }, (_, i) => [user('이어줘 ' + i), answer('말'.repeat(380))])
    .flat()
    .concat([user('미나는?')])
  const options = { ...opt, historyTurns: 10 }
  const ctx = buildContext(scene, memory, turns, options)
  assert.equal(ctx.historyIncluded, 8)
  assert.deepEqual(ctx.memoryUsage, { summary: true, facts: 1, relations: 0 })
  assert.deepEqual(ctx.activatedCharacters, ['x'])
  assert.deepEqual(ctx.activatedLore, ['l1'])
  const tight = buildContext(scene, memory, turns, { ...options, contextSize: 560 })
  assert.equal(tight.historyIncluded, 1)
  assert.equal(tight.recallReport.omittedCharacters, 1)
  assert.equal(tight.recallReport.omittedPinned, 1)
  assert.equal(tight.recallReport.omittedSummary, true)
  assert.ok(tight.estimatedTokens <= 560)
})
