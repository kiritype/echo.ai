import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { defaultRecall, type Bot, type Memory, type Turn } from '../shared/types.ts'
import { buildContext } from '../server/memory/memory.ts'
import { tokens } from '../server/chat/transcript.ts'
import { Store } from '../server/storage/store.ts'
import { prefsSchema } from '../server/storage/schema.ts'
import { emptyInputParts, summarizeReceipts, type TokenReceipt } from '../shared/chat/tokenReceipt.ts'

const bot: Bot = {
  id: randomUUID(),
  title: '기록실',
  tags: [],
  description: '',
  prompt: '이어 쓰기',
  cover: '',
  greeting: '첫 장면',
  characters: [{ id: 'actor', name: '소라', avatar: '', description: '기록관', always: false }],
  lore: [
    { id: 'book', title: '문서고', keywords: ['지도책'], enabled: true, always: false, content: '로어 본문' },
  ],
  components: [],
  images: [],
}
const opts = { userName: '민지', persona: '', platformPrompt: '', contextSize: 8192, historyTurns: 10 }
const memory: Memory = { summary: '', relations: [], facts: [] }
const user = (content: string): Turn => ({ role: 'user', content })
const assistant = (content: string): Turn => ({ role: 'assistant', content })
const recent = Array.from({ length: 10 }, (_, i) => [user('산책 ' + i), assistant('걸었다 ' + i)]).flat()

test('pins preserve complete exchanges in order, outside the retrieval cap and without duplicating recent history', () => {
  const older = [
    user('첫 질문\n' + '가'.repeat(410) + ' 중간 단서 ' + '나'.repeat(410)),
    assistant('처음\n{{img::정원}}\n<Status text="달빛" />\n마지막'),
    user('두 번째 질문'),
    assistant('두 번째 답변'),
  ]
  const messages = [assistant('첫 장면'), ...older, ...recent, user('계속')]
  const options = {
    ...opts,
    historyTurns: 1,
    chunkTurns: 0,
    recall: { ...defaultRecall, enabled: false, limit: 1, budget: 256 },
    selection: new Map([
      [12, 'pin'],
      [2, 'pin'],
      [1, 'pin'],
    ] as const),
  }
  const pinned = buildContext(bot, memory, messages, options)
  assert.deepEqual(pinned.messages, [...older, ...messages.slice(-3)])
  assert.equal(pinned.historyIncluded, 1)
  assert.equal(pinned.historyAvailable, 12)
  assert.equal(pinned.turnNumber, 13)
  assert.equal(pinned.inputParts.recall, 0)
  assert.equal(pinned.recallReport.included.length, 0)
  assert.doesNotMatch(pinned.system + JSON.stringify(pinned.recallReport), /단서|달빛|두 번째 답변/)
  const selected = pinned.recallReport.selected!
  assert.equal(selected.length, 3)
  for (const turn of [1, 2, 12]) {
    const input = messages[turn * 2 - 1]
    const reply = messages[turn * 2]
    assert.deepEqual(
      selected.find((entry) => entry.turn === turn),
      {
        turn,
        mode: 'pin',
        outcome: turn === 12 ? 'history' : 'included',
        originalTokens: tokens(input.content) + tokens(reply.content) + 12,
      },
    )
  }
  assert.equal(
    Object.values(pinned.inputParts).reduce((a, b) => a + b, 0),
    pinned.estimatedTokens,
  )
  const noHistory = buildContext(bot, memory, messages, { ...options, historyTurns: 0 })
  assert.equal(noHistory.historyIncluded, 0)
  assert.deepEqual(noHistory.messages, pinned.messages)
  assert.ok(noHistory.recallReport.selected?.every((entry) => entry.outcome === 'included'))
  const fullHistory = buildContext(bot, memory, messages, { ...options, historyTurns: 12 })
  const withoutPins = buildContext(bot, memory, messages, {
    ...options,
    historyTurns: 12,
    selection: undefined,
  })
  assert.deepEqual(fullHistory.messages, messages.slice(1))
  assert.equal(fullHistory.estimatedTokens, withoutPins.estimatedTokens)
  assert.ok(fullHistory.recallReport.selected?.every((entry) => entry.outcome === 'history'))
})

test('a full pinned pair fits the exact input boundary and is never clipped to make it fit', () => {
  const pair = [user('묻다'), assistant('여행 계획 ' + '길'.repeat(500))]
  const messages = [...pair, ...recent, user('다음')]
  const options = { ...opts, historyTurns: 1, selection: new Map([[1, 'pin']] as const) }
  const run = (contextSize: number) => buildContext(bot, memory, messages, { ...options, contextSize })
  const cost = run(opts.contextSize).estimatedTokens
  const exact = run(cost)
  assert.deepEqual(exact.messages, [...pair, ...messages.slice(-3)])
  assert.equal(exact.estimatedTokens, cost)
  assert.ok(!exact.pinShortfall)
  const short = run(cost - 1)
  assert.equal(short.pinShortfall, 1)
  assert.equal(short.recallReport.selected?.[0].outcome, 'budget')
  assert.ok(short.estimatedTokens <= cost - 1)
  assert.doesNotMatch(short.system + JSON.stringify(short.messages), /묻다|여행 계획|길길/)
})

test('the cutoff counts completed pairs only and does not chain recall into more activations', () => {
  const older = [assistant('첫 장면의 팔찌'), user('등대에서'), assistant('소라의 지도책에 등대 위치 표시')]
  const facts = [{ id: 'extra', keywords: ['지도책'], content: '자동 연쇄 금지', pinned: false }]
  const draft = user('등대가 어디지')
  const context = buildContext(bot, { ...memory, facts }, [...older, ...recent, draft], opts)
  assert.equal(context.turnNumber, 12)
  assert.deepEqual(context.messages, [...recent, draft])
  assert.equal(context.recallReport.matches, 1)
  assert.equal(context.recallReport.included[0].turn, 1)
  assert.match(context.system, /소라의 지도책/)
  assert.doesNotMatch(context.system, /첫 장면의 팔찌|기록관|로어 본문|자동 연쇄 금지/)
  assert.deepEqual(context.activatedFacts, [])
  assert.deepEqual(context.activatedCharacters, [])
  assert.deepEqual(context.activatedLore, [])
  const exact = buildContext(bot, memory, [...older, ...recent.slice(2), draft], opts)
  assert.equal(exact.recallReport.matches, 0)
  assert.equal(exact.historyIncluded, 10)
  assert.equal(exact.inputParts.recall, 0)
  const empty = buildContext(bot, memory, [...older, ...recent.slice(0, -1), assistant('등대')], opts)
  assert.equal(empty.recallReport.included[0].source, 'recent')
  assert.equal(empty.messages.length, 20)
})

test('a small retrieval budget centers excerpts on a late hit, strips display data, and balances estimates', () => {
  const messages = [
    user('손잡이 검사'),
    assistant('이전 '.repeat(400) + '수정열쇠를 보관했다. ' + '다음 '.repeat(450)),
    user('인사'),
    assistant('![수정열쇠](https://example.com/foo.png)\n<Status status="수정열쇠" />\n{{img::수정열쇠}}'),
    ...recent,
    user('수정열쇠를 찾자'),
  ]
  const context = buildContext(bot, memory, messages, { ...opts, recall: { ...defaultRecall, budget: 256 } })
  const { included, matches } = context.recallReport
  assert.equal(matches, 1)
  assert.equal(included[0].excerpt, true)
  assert.match(context.system, /손잡이 검사/)
  assert.match(context.system, /수정열쇠를 보관했다/)
  assert.doesNotMatch(context.system, /example.com|Status|img::/)
  const cost = context.inputParts.recall
  assert.equal(cost, included[0].tokens)
  assert.ok(cost <= 256 && cost > 0)
  assert.equal(cost, tokens('\n\n' + context.system.slice(context.system.indexOf('[과거 대화 검색]'))))
  assert.equal(
    Object.values(context.inputParts).reduce((a, b) => a + b, 0),
    context.estimatedTokens,
  )
  const tight = buildContext(bot, memory, messages, { ...opts, contextSize: context.estimatedTokens - cost })
  assert.equal(tight.historyIncluded, 10)
  assert.equal(tight.recallReport.matches, 1)
  assert.equal(tight.inputParts.recall, 0)
  assert.deepEqual(tight.recallTerms, [])
  const short = buildContext(bot, memory, messages, { ...opts, contextSize: tight.estimatedTokens - 1 })
  assert.equal(short.historyIncluded, 9)
  assert.deepEqual(short.messages, messages.slice(-19))
  assert.equal(short.historyShortfall, 0)
})

test('custom limits keep recent raw messages ahead of optional material, and zero history never sends old chunks', () => {
  const messages = [
    user('석판 발견'),
    assistant('남쪽 광장'),
    user('석판 복원'),
    assistant('북쪽 광장'),
    ...recent,
    user('석판 위치'),
  ]
  const context = buildContext(bot, memory, messages, { ...opts, recall: { ...defaultRecall, limit: 1 } })
  assert.equal(context.recallReport.matches, 2)
  assert.equal(context.recallReport.included.length, 1)
  assert.equal(context.recallReport.included[0].turn, 2)
  const off = buildContext(bot, memory, messages, { ...opts, historyTurns: 0 })
  assert.equal(off.recallReport.enabled, false)
  assert.doesNotMatch(off.system, /광장/)
  assert.deepEqual(off.messages, messages.slice(-1))
  const full = buildContext(bot, memory, messages, { ...opts, historyTurns: 2 })
  assert.deepEqual(full.messages, messages.slice(-5))
  const room = { ...memory, summary: '가'.repeat(100) }
  const tight = buildContext(bot, room, messages, {
    ...opts,
    contextSize: context.estimatedTokens - context.inputParts.recall + 2,
  })
  assert.equal(tight.historyIncluded, 10)
  assert.equal(tight.memoryUsage.summary, false)
})

test('normal facts follow the configured full window while legacy lore keeps its own lookback', () => {
  const facts = [{ id: 'map', keywords: ['지도책'], content: '장소 기록', pinned: false }]
  const transcript = [user('지도책'), ...recent.slice(1), user('그래')]
  const run = (config: Partial<typeof opts & { historyTurns: number; recall: typeof defaultRecall }>) =>
    buildContext(bot, { ...memory, facts }, transcript, { ...opts, ...config })
  assert.deepEqual(run({}).activatedFacts, ['map'])
  assert.deepEqual(run({}).activatedLore, [])
  assert.deepEqual(run({ historyTurns: 9 }).activatedFacts, [])
  assert.deepEqual(run({ recall: { ...defaultRecall, enabled: false } }).activatedFacts, [])
})

test('omitted recent pairs require an explicit draft hit and cannot act as their own search clues', () => {
  const omitted = [user('회중시계'), assistant('금고에 넣었다. 산책 ' + '긴'.repeat(4500))]
  const messages = [...omitted, ...recent.slice(2)]
  const run = (turns: Turn[]) => buildContext(bot, memory, turns, { ...opts, contextSize: 4096 })
  const result = run([...messages, user('회중시계는 어디야?')])
  assert.equal(result.historyAvailable, 10)
  assert.equal(result.historyIncluded, 9)
  assert.equal(result.recallReport.recentMatches, 1)
  assert.equal(result.recallReport.included.length, 1)
  const [hit] = result.recallReport.included
  assert.equal(hit.turn, 1)
  assert.equal(hit.recentFallback, true)
  assert.equal(hit.excerpt, true)
  assert.equal(hit.source, 'input')
  assert.match(result.system, /금고에 넣었다/)
  assert.ok(result.estimatedTokens <= 4096)
  assert.equal(run(messages).recallReport.matches, 0)
  assert.equal(run([...messages, user('계속')]).recallReport.matches, 0)
  const mixed = run([user('금고'), assistant('정원'), ...messages, user('회중시계')])
  assert.deepEqual(
    mixed.recallReport.included.map((item) => item.turn),
    [2],
  )
  const blocked = run([...omitted, user('회중시계')])
  assert.ok(blocked.historyShortfall > 0)
  assert.equal(blocked.inputParts.recall, 0)
})

test('short matches leave the rest of the search budget available to higher ranked passages', () => {
  const old = Array.from({ length: 4 }, (_, i) => [user('시장 ' + i), assistant('사과를 판매한다.')]).flat()
  const run = (size: number, budget = defaultRecall.budget) =>
    buildContext(
      bot,
      memory,
      [
        ...old,
        user('항구'),
        assistant('사과나무 아래에서 ' + '바'.repeat(size) + ' 사과를 자개함에 보관했다.'),
        ...recent,
        user('사과 어디?'),
      ],
      { ...opts, recall: { ...defaultRecall, budget } },
    )
  const full = run(1100)
  assert.equal(full.recallReport.included.length, 5)
  assert.ok(full.recallReport.included.every((entry) => !entry.excerpt))
  assert.match(full.system, /사과나무 아래에서.*사과를 자개함에/)
  const clipped = run(5000)
  assert.equal(clipped.recallReport.included.length, 5)
  assert.equal(clipped.recallReport.included[0].excerpt, true)
  assert.ok(clipped.inputParts.recall > 4000 && clipped.inputParts.recall <= defaultRecall.budget)
  assert.match(clipped.system, /사과를 자개함에/)
  assert.doesNotMatch(clipped.system, /사과나무/)
  assert.equal(
    clipped.inputParts.recall,
    clipped.recallReport.included.reduce((sum, item) => sum + item.tokens, 0),
  )
  const small = run(5000, 256)
  assert.equal(small.recallReport.included.length, 5)
  assert.ok(small.inputParts.recall <= 256)
  assert.match(small.system, /사과를 자개함에/)
})

test('a narrow excerpt anchors to a matched English token instead of the first substring', () => {
  const context = buildContext(
    bot,
    memory,
    [
      user('출발'),
      assistant('education ' + 'x'.repeat(4000) + ' The cat is in the crate.'),
      ...recent,
      user('cat?'),
    ],
    { ...opts, recall: { ...defaultRecall, budget: 256 } },
  )
  assert.match(context.system, /cat is in the crate/)
  assert.doesNotMatch(context.system, /education/)
})

test('old room defaults are resolved on read, explicit overrides survive and invalid budgets are rejected', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  store.saveBot(bot)
  const room = store.create(bot)
  const { recall, ...prefs } = room.prefs
  assert.equal(prefs.historyTurns, 6)
  assert.equal(prefs.chunkTurns, 6)
  assert.equal(prefs.sensitivity, 50)
  assert.deepEqual(recall, { enabled: true, limit: 8, budget: 4096 })
  for (const n of [8, 0, 1, 20]) {
    const raw = JSON.stringify({ ...prefs, historyTurns: n })
    store.db.prepare('UPDATE rooms SET prefs=? WHERE id=?').run(raw, room.id)
    const upgraded = store.room(room.id)
    assert.deepEqual(upgraded.prefs.recall, defaultRecall)
    assert.equal(upgraded.prefs.historyTurns, n === 8 ? 6 : n)
    assert.equal(store.db.prepare('SELECT prefs FROM rooms WHERE id=?').get(room.id)?.prefs, raw)
  }
  for (const explicit of [
    { ...prefs, historyTurns: 8, recall: { enabled: false, budget: 512, limit: 3 } },
    { ...prefs, historyTurns: 10, chunkTurns: 20, recall: { ...defaultRecall, limit: 5 } },
    { ...prefs, historyTurns: 10, chunkTurns: 10, sensitivity: 75, recall: { ...defaultRecall, limit: 12 } },
  ]) {
    assert.ok(prefsSchema.safeParse(explicit).success)
    store.savePrefs(room, room.title, explicit)
    assert.deepEqual(store.room(room.id).prefs, explicit)
  }
  for (const invalid of [{ budget: 255 }, { budget: 16385 }, { limit: 0 }, { limit: 13 }, { enabled: 0 }])
    assert.ok(!prefsSchema.safeParse({ ...prefs, recall: { ...defaultRecall, ...invalid } }).success)
})

test('receipts predating recall contribute zero to the new subtotal', () => {
  const { recall, ...legacy } = emptyInputParts()
  const entry: TokenReceipt = {
    usage: {},
    estimatedInput: 10,
    provider: 'lmstudio',
    kind: 'chat',
    model: 'demo',
    position: 1,
    at: 1,
    maxTokens: 256,
  }
  const old = JSON.parse(JSON.stringify({ ...entry, inputParts: { ...legacy, history: 10 } }))
  const current = { ...entry, inputParts: { ...emptyInputParts(), recall: 7, history: 3 } }
  assert.deepEqual(summarizeReceipts([old, current]).parts, { ...legacy, history: 13, recall: 7 })
})
