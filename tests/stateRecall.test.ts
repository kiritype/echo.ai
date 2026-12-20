import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultRecall, type Bot, type Memory, type MemoryFact, type Turn } from '../shared/types.ts'
import { buildContext } from '../server/memory/memory.ts'
import { contextChunks } from '../server/memory/chunks.ts'
import { stateRecall } from '../server/memory/stateRecall.ts'

const bot: Bot = {
  id: 'bot',
  title: '도시',
  description: '',
  cover: '',
  tags: [],
  prompt: '',
  greeting: '',
  characters: [],
  images: [],
  lore: [],
  components: [],
}
function home(turn: number, value: string, extra: Partial<MemoryFact> = {}): MemoryFact {
  return {
    id: String(turn),
    subject: '태린',
    attribute: '거주지: ' + value,
    validFrom: turn,
    pinned: false,
    content: '태린은 ' + value + '에 산다.',
    keywords: ['태린'],
    ...extra,
  }
}
// Old rooms can have three seemingly current entries, all linked by ID.
const facts = [
  home(1, '등대 사택'),
  home(2, '벽돌집'),
  home(3, '은행나무길'),
  home(4, '공방', { attribute: '직업', content: '태린은 유리공이다.' }),
]

test('the lab switch never merges labelled state timelines, including a disabled namesake', () => {
  const people = ['사진사', '화가'].map((role, i) => ({
    id: '00000' + i,
    name: '태린',
    label: '태린 [00000' + i + ']',
    keywords: [role],
  }))
  const [first, second] = people.map((p) => p.label)
  const stored = [
    home(1, '등대', { subject: first, attribute: '거주지' }),
    home(2, '벽돌집', { subject: second, attribute: '거주지' }),
    home(3, '골목집', { attribute: '거주지' }),
    home(4, '약속', { subject: first, pinned: true, content: first + '의 약속', keywords: [first] }),
    home(5, '선물', { subject: second, manual: true, content: second + '의 선물', keywords: [second] }),
    home(6, '오두막', { subject: '[태린]', attribute: '거주지' }),
  ]
  const before = structuredClone(stored)
  const draft = '사진사 태린은 지금 어디에 살아?'
  for (const cast of [people, [people[0], { ...people[1], enabled: false }]]) {
    const { liveFacts, search } = stateRecall(draft, stored, cast, 6)
    assert.deepEqual(
      liveFacts.map((f) => f.id),
      ['4', '5'],
    )
    assert.doesNotMatch(JSON.stringify(liveFacts), /000000|000001/)
    assert.equal(search.targets.size, 0)
    assert.equal(
      search.matches({
        turn: 1,
        summary: '사진사 태린은 등대에 산다.',
        keywords: [],
        characters: ['태린'],
        source: 'model',
        facts: [],
        factIds: ['1'],
        relations: [],
      }),
      false,
    )
  }
  const enabled = stateRecall(draft, stored, people, 6, undefined, true)
  assert.deepEqual([...enabled.search.targets.keys()], [1])
  assert.equal(enabled.search.targets.get(1)?.[0].id, '1')
  assert.ok(enabled.search.targets.get(1)?.[0].evidence.includes(first))
  assert.deepEqual(stored, before)
})
function query(draft: string, extra: Partial<Parameters<typeof buildContext>[3]> = {}, list = facts) {
  const memory: Memory = { facts: list, relations: [], summary: '' }
  const turns: Turn[] = []
  const chunks = contextChunks(
    Array.from({ length: 5 }, (_, i) => {
      const turn = i + 1
      turns.push({ role: 'user', content: '계속' }, { role: 'assistant', content: '산책을 했다.' })
      return {
        turn,
        source: 'model',
        characters: [],
        relations: [],
        factIds: list.filter((f) => f.validFrom === turn).map((f) => f.id),
        keywords: ['태린'],
        summary: turn === 5 ? '산책을 했다.' : '태린이 이야기했다.',
      }
    }),
    memory,
    5,
    new Map(),
  )
  return buildContext(bot, memory, [...turns, { role: 'user', content: draft }], {
    userName: '여행자',
    persona: '',
    contextSize: 4096,
    historyTurns: 1,
    chunkTurns: 0,
    platformPrompt: '',
    chunks,
    semantic: new Map([
      [1, 0.8],
      [2, 0.87],
      [3, 0.98],
      [4, 0.93],
    ]),
    ...extra,
  })
}
const selected = (ctx: ReturnType<typeof query>) => ctx.recallReport.included.map((x) => [x.turn, x.source])

test('first, previous, exact turn, now and comparison resolve distinct records without altering legacy data', () => {
  const before = structuredClone(facts)
  const first = query('태린이 처음 살았던 집은 어디였어?')
  assert.deepEqual(selected(first), [[1, 'past']])
  assert.match(first.system, /등대 사택/)
  assert.doesNotMatch(first.system, /은행나무길|벽돌집|유리공/)
  assert.deepEqual(first.activatedFacts, [])
  assert.deepEqual(selected(query('태린이 이사하기 전에 살았던 곳은 어디야?')), [[2, 'past']])
  assert.deepEqual(selected(query('태린은 이사 전에는 어디 살았어?')), [[2, 'past']])
  assert.deepEqual(selected(query('태린의 1턴 당시 거주지는 어디야?')), [[1, 'past']])
  assert.deepEqual(selected(query('태린의 2턴 당시 거주지는 어디야?')), [[2, 'past']])
  assert.deepEqual(selected(query('태린은 지금 어느 집에 살아?', { factLimit: 0 })), [[3, 'current']])
  const now = query('태린은 지금 어디에 살아?')
  assert.deepEqual(now.activatedFacts, ['3'])
  assert.doesNotMatch(now.system, /등대 사택|벽돌집|유리공/)
  assert.deepEqual(selected(query('태린의 첫 거주지와 현재 거주지를 비교해 줘')), [
    [1, 'past'],
    [3, 'current'],
  ])
  assert.deepEqual(facts, before)
})

test('time and price words in ongoing narration preserve the normal memory window', () => {
  for (const line of [
    '태린이 이름을 적었다.',
    '태린이 물건 가격을 확인했다.',
    '태린이 처음 집에 들어갔다.',
  ]) {
    assert.deepEqual(query(line).activatedFacts.toSorted(), ['3', '4'])
  }
  const future = query('태린의 999턴 당시 주소를 알려줘')
  assert.deepEqual(future.activatedFacts, [])
  assert.deepEqual(selected(future), [])
  assert.deepEqual(
    selected(
      query('태린의 첫 직업은 뭐야?', {}, [
        home(1, '공방', { attribute: '직업', content: '태린의 첫 직업은 유리공이다.' }),
      ]),
    ),
    [[1, 'current']],
  )
})

test('a generic where question leaves the right topic available for semantic retrieval', () => {
  const keys = [
    home(1, '창고', { attribute: '열쇠', content: '태린이 처음 열쇠를 둔 곳은 신발장이다.', validUntil: 2 }),
    home(2, '부엌', { attribute: '열쇠', content: '태린은 열쇠를 부엌 시계 밑에 걸어 두었다.' }),
  ]
  const ctx = query(
    '태린이 문을 여는 키를 예전엔 어디다 뒀더라?',
    {
      semantic: new Map([
        [1, 0.96],
        [2, 0.98],
      ]),
    },
    keys,
  )
  assert.deepEqual(ctx.activatedFacts, [])
  assert.deepEqual(
    ctx.recallReport.included.map((x) => x.turn),
    [1],
  )
  assert.deepEqual(selected(query('태린한테 소포를 보내자. 요즘은 어디서 지내지?')), [[3, 'current']])
})

test('state retrieval respects exclusion, opt-out, search allowance, recent windows and manual inclusion', () => {
  const draft = '태린이 처음 살았던 집은 어디였어?'
  assert.deepEqual(selected(query(draft, { selection: new Map([[1, 'exclude']]) })), [])
  assert.deepEqual(selected(query(draft, { recall: { ...defaultRecall, enabled: false } })), [])
  assert.deepEqual(selected(query(draft, { recall: { ...defaultRecall, budget: 1 } })), [])
  assert.deepEqual(selected(query(draft, { chunks: [] })), [])
  assert.deepEqual(selected(query(draft, { historyTurns: 5 })), [])
  assert.deepEqual(selected(query(draft, { chunkTurns: 4 })), [
    [1, 'chunk'],
    [2, 'chunk'],
    [3, 'chunk'],
    [4, 'chunk'],
  ])
  assert.deepEqual(
    selected(query(draft, { selection: new Map([[2, 'once']]), recall: { ...defaultRecall, limit: 1 } })),
    [[2, 'once']],
  )
  assert.deepEqual(selected(query(draft, { semantic: undefined })), [[1, 'past']])
})

test('a requested value must exist, and a later version is not evidence for a missing earlier one', () => {
  for (const q of [
    '태린의 첫 집 보증금은 얼마야?',
    '태린이 지금 받는 월급은 얼마야?',
    '태린의 첫 직업은 뭐였지?',
  ]) {
    const context = query(q)
    assert.deepEqual(context.activatedFacts, [])
    assert.deepEqual(selected(context), [])
  }
  const q = '태린이 처음 살았던 집은 어디였어?'
  const pending = home(2, '바닷가', { pending: true })
  const pinned = home(4, '오솔길', { pinned: true })
  const missing = query(q, {}, [facts[2], pending, pinned])
  assert.deepEqual(selected(missing), [])
  assert.deepEqual(missing.activatedFacts, ['4'])
  assert.doesNotMatch(missing.system, /은행나무길|바닷가/)
})
