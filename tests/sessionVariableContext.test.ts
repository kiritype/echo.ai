import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { compose, recordingContext } from '../server/chat/context.ts'
import { createEmbeddings } from '../server/embeddings/embeddings.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { SessionVariables } from '../shared/chat/sessionVariables.ts'
import type { Bot, Turn } from '../shared/types.ts'

const user = (content: string): Turn => ({ role: 'user', content })
const variables = (value = 49): SessionVariables => ({
  variables: [
    { id: 'affinity', key: 'score', label: '호감도', kind: 'integer', value, initial: 45, unit: '점' },
  ],
  rules: [],
  links: [],
})

function scene(t: TestContext) {
  const db = new Store(':memory:')
  const engine = createEmbeddings()
  t.after(() => {
    engine.clear()
    db.db.close()
  })
  const bot: Bot = {
    ...seeds[0],
    prompt: '원본 지침 {{getvar::score}}',
    greeting: '',
    characters: [],
    lore: [],
    images: [],
    components: [],
  }
  db.saveBot(bot)
  const room = db.start(bot)
  const settings = db.settings
  room.prefs.sessionVariables = variables()
  room.prefs.labs = { sessionVariables: true }
  return {
    bot,
    room,
    settings,
    engine,
    request: (input = '계속') =>
      compose(engine, bot, room, settings, [...room.messages, user(input)], new Map()),
    retry: () => compose(engine, bot, room, settings, room.messages.slice(0, -1), new Map()),
  }
}

test('session state uses one mandatory per-turn section outside the shared prefix and preserves the work', async (t) => {
  const { bot, room, request } = scene(t)
  room.prefs.persona = 'A'
  const original = structuredClone(bot)
  const active = await request()
  assert.match(active.system, /호감도.*49.*점/)
  assert.equal(active.system.match(/호감도/g)?.length, 1)
  assert.match(active.system, /원본 지침 \{\{getvar::score\}\}/)
  assert.ok(active.system.indexOf('호감도') > active.cachePrefixLength)
  assert.ok(active.inputParts.variables > 0)
  assert.equal(
    Object.values(active.inputParts).reduce((sum, n) => sum + n, 0),
    active.estimatedTokens,
  )
  assert.deepEqual(active.variableRequest?.config, room.prefs.sessionVariables)
  assert.equal('variableRequest' in JSON.parse(JSON.stringify(active)), false)
  room.prefs.labs = { sessionVariables: false }
  const disabled = await request()
  assert.doesNotMatch(disabled.system, /호감도/)
  assert.equal(disabled.variableRequest, undefined)
  assert.equal(disabled.inputParts.variables, 0)
  assert.equal(
    active.system.slice(0, active.cachePrefixLength),
    disabled.system.slice(0, disabled.cachePrefixLength),
  )
  assert.equal(active.estimatedTokens - disabled.estimatedTokens, active.inputParts.variables)
  assert.deepEqual({ ...active.inputParts, variables: 0 }, disabled.inputParts)
  room.prefs.labs = { sessionVariables: true }
  for (const length of [1, 2, 3]) {
    room.prefs.sessionVariables!.inputTemplate = 'x'.repeat(length)
    const context = await request()
    assert.equal(context.estimatedTokens - disabled.estimatedTokens, context.inputParts.variables)
    assert.deepEqual({ ...context.inputParts, variables: 0 }, disabled.inputParts)
  }
  room.prefs.sessionVariables = { variables: [], rules: [], links: [] }
  assert.deepEqual(await request(), disabled)
  assert.deepEqual(bot, original)
})

test('custom variables identify the linked character by ID and do not borrow another namesake', async (t) => {
  const { room, bot, request } = scene(t)
  bot.characters = ['owner', 'other'].map((id) => ({ ...seeds[0].characters[0], id, name: '유나' }))
  const config = room.prefs.sessionVariables!
  config.variables[0].characterId = 'owner'
  const line = async () => (await request()).system.split('\n').find((s) => s.startsWith('score ('))!
  assert.match(await line(), /유나 \[owner\]/)
  bot.characters[0].name = '유빈'
  assert.match(await line(), /유빈/)
  bot.characters.shift()
  assert.doesNotMatch(await line(), /유나|유빈/)
  const quoted = '‘{{getvar::score}}’ 『{{getvar::score}}』'
  assert.equal((await request(quoted + ' {{getvar::score}}')).messages.at(-1)?.content, quoted + ' 49')
})

test('linked lore respects missing values and all typed conditions without reading a work variable', async (t) => {
  const { room, bot, request } = scene(t)
  const config = variables(50)
  config.variables.push(
    { id: 'flag', key: 'flag', label: '수락', kind: 'boolean', initial: false, value: true },
    {
      id: 'place',
      key: 'place',
      label: '장소',
      kind: 'choice',
      initial: '마을',
      value: '항구',
      choices: ['마을', '항구'],
    },
    { id: 'name', key: 'name', label: '이름', kind: 'text', initial: '시작', value: '현재' },
  )
  room.prefs.sessionVariables = config
  config.links = [link('all'), link('absent'), link('old')]
  config.links[0].conditions.push(
    { variableId: 'affinity', op: 'lt', value: 51 },
    { variableId: 'flag', op: 'eq', value: true },
    { variableId: 'place', op: 'eq', value: '항구' },
    { variableId: 'name', op: 'ne', value: '시작' },
  )
  config.links[1].conditions.push({ variableId: 'gone', op: 'ne', value: 0 })
  const condition = '{{#when::{{getvar::score}}::is::50}}기존 본문{{/when}}'
  bot.lore = [
    lore('all'),
    lore('absent'),
    lore('old', {
      conditional: {
        parts: [condition],
        order: [[0, 0, condition.length]],
        variables: [{ name: 'score', kind: 'text', value: '0' }],
      },
    }),
  ]
  const first = await request()
  assert.deepEqual(first.activatedLore, ['all'])
  assert.equal(first.loreReport.excluded.find((row) => row.id === 'absent')?.reason, 'sessionCondition')
  assert.doesNotMatch(first.system, /기존 본문/)
  config.variables[1].value = false
  room.prefs.loreVariables = { score: '50' }
  const changed = await request()
  assert.deepEqual(changed.activatedLore, ['old'])
  assert.match(changed.system, /기존 본문/)
})

test('a session-only trigger cannot bypass priority, mutes, inverse matching, dependencies or budgets', async (t) => {
  const { room, bot, request, settings } = scene(t)
  bot.characters = [
    { id: 'muted', name: '휴식', description: '숨겨야 함', avatar: '', enabled: false },
    { id: 'hero', name: '등장', description: '소개', avatar: '' },
  ]
  bot.lore = [
    lore('disabled', { enabled: false }),
    lore('muted', { characterId: 'muted' }),
    lore('inverse', { inverse: true }),
    lore('linked', { characterId: 'hero', content: '같은 본문' }),
    lore('copy', { characterId: 'hero', content: '같은 본문' }),
    lore('loser', { group: 'team' }),
    lore('winner', { group: 'team', keywords: ['성문'] }),
    lore('waiting', { dependsOn: ['disabled'] }),
    lore('blank', { content: '' }),
    lore('oversize', { content: '길게'.repeat(400) }),
  ]
  room.prefs.sessionVariables = {
    ...variables(50),
    links: bot.lore.filter((item) => item.id !== 'winner').map((item) => link(item.id)),
  }
  room.prefs.loreBudget = 120
  const planned = await request('성문')
  assert.deepEqual(planned.activatedLore, ['winner', 'inverse', 'linked'])
  assert.deepEqual(planned.activatedCharacters, ['hero'])
  assert.deepEqual(Object.fromEntries(planned.loreReport.excluded.map((row) => [row.id, row.reason])), {
    blank: 'empty',
    copy: 'duplicate',
    loser: 'group',
    waiting: 'dependency',
    oversize: 'loreBudget',
  })
  bot.lore = [lore('inverse', { inverse: true }), lore('oversize', { content: '길게'.repeat(400) })]
  room.prefs.loreBudget = 4000
  settings.contextSize = planned.estimatedTokens + 100
  const tight = await request('항구')
  assert.deepEqual(tight.activatedLore, [])
  assert.equal(tight.loreReport.excluded[0].reason, 'context')
  assert.equal(tight.loreReport.excluded[0].trigger, 'input')
  const under = await request('숲')
  assert.equal(under.loreReport.excluded[0].reason, 'context')
  assert.equal(under.loreReport.excluded[0].trigger, 'session')
  room.prefs.sessionVariables = { ...variables(49), links: [link('inverse', 'restrict')] }
  assert.deepEqual((await request('숲')).activatedLore, [])
})

test('session additions preserve depth-zero lore and the final work prompt after the stable prefix', async (t) => {
  const { room, bot, request } = scene(t)
  bot.autoImageKeys = false
  bot.prompt = '@@depth 0\n작품 끝'
  const tail = '@@depth 0\n로어 끝'
  bot.lore = [
    lore('tail', { conditional: { parts: [tail], order: [[0, 0, tail.length]], variables: [] } }),
    lore('ordinary'),
  ]
  room.prefs.sessionVariables = { ...variables(50), links: [link('tail'), link('ordinary')] }
  const context = await request()
  assert.deepEqual(context.activatedLore, ['ordinary', 'tail'])
  assert.match(
    context.system.slice(context.cachePrefixLength),
    /세션 변수[\s\S]*요청 ordinary[\s\S]*로어 끝\n\n작품 끝$/,
  )
})

test('only the new user input expands, once, and search, lore, retries, history and recording see the saved text', async (t) => {
  const { bot, room, settings, request, retry } = scene(t)
  bot.lore.push({
    id: 'port',
    enabled: true,
    title: '등대',
    keywords: ['항구'],
    content: '바다',
    always: false,
  })
  const config = room.prefs.sessionVariables!
  config.variables.push({
    id: 'place',
    key: 'here',
    kind: 'text',
    label: '장소',
    value: '항구 {{user}} {{getvar::score}}',
    initial: '집',
  })
  room.prefs.userName = '여행자'
  const raw = '{{user}}의 {{getvar::here}}'
  const sent = '여행자의 항구 {{user}} {{getvar::score}}'
  const current = await request(raw)
  assert.equal(current.variableRequest?.sentInput, sent)
  assert.deepEqual(current.messages.at(-1), user(sent))
  assert.deepEqual(current.activatedLore, ['port'])
  assert.equal(current.loreReport.included[0].trigger, 'input')
  assert.equal((await request('{{user}}')).variableRequest?.sentInput, undefined)
  const mixed = await request('“{{user}} {{getvar::score}}” {{getvar::score}}')
  assert.equal(mixed.messages.at(-1)?.content, '“여행자 {{getvar::score}}” 49')
  await assert.rejects(request('이동 {{getvar::missing}}'), /missing/)

  room.messages = [user(raw), { role: 'assistant', content: '기억 {{getvar::here}}' }]
  room.messageIds = ['first', 'reply']
  room.variableInputs = { first: sent }
  room.prefs.userName = '변경됨'
  config.variables[1].value = '산'
  const again = await retry()
  assert.equal(again.variableRequest?.sentInput, sent)
  assert.deepEqual(again.messages, [user(sent)])
  room.prefs.labs = { sessionVariables: false }
  const later = await request(raw)
  assert.deepEqual(later.messages, [user(sent), room.messages[1], user('변경됨의 {{getvar::here}}')])
  assert.equal(later.loreReport.included[0].trigger, 'history')
  assert.equal(room.messages[0].content, raw)
  const memory = recordingContext(bot, room, settings)
  assert.equal(JSON.parse(memory.messages[0].content).turns[0].content, sent)
})

test('preview and send reserve the same mandatory input including active rule markup and reject overflow', async (t) => {
  const { room, settings, request } = scene(t)
  const config = room.prefs.sessionVariables!
  config.inputTemplate = '시작 시점 {{getvar::score}}점'
  config.rules.push({
    id: 'gift',
    enabled: true,
    event: '선물을 받아들였다',
    effects: [{ variableId: 'affinity', delta: 1 }],
  })
  const preview = await request()
  const send = await request()
  assert.match(send.system, /시작 시점 49점/)
  assert.match(send.system, /R1.*선물을 받아들였다/)
  assert.ok(send.system.includes('<echo-events id="' + send.variableRequest!.nonce + '">'))
  assert.notEqual(send.variableRequest!.nonce, preview.variableRequest!.nonce)
  assert.equal(
    send.system.replace(send.variableRequest!.nonce, ''),
    preview.system.replace(preview.variableRequest!.nonce, ''),
  )
  assert.deepEqual(send.inputParts, preview.inputParts)
  settings.contextSize = send.estimatedTokens - 1
  await assert.rejects(request(), /세션 변수.*입력 한도/)
  room.prefs.labs = { sessionVariables: false }
  assert.ok((await request()).estimatedTokens <= settings.contextSize)
})

test('semantic lookup uses the same resolved new input as the request', async (t) => {
  const { room, engine, request } = scene(t)
  room.prefs.historyTurns = 1
  room.prefs.chunkTurns = 1
  room.prefs.searchMode = 'hybrid'
  room.messages = Array.from({ length: 3 }, () => [
    user('질문'),
    { role: 'assistant', content: '응답' } as Turn,
  ]).flat()
  room.chunks = [1, 2, 3].map((turn) => ({
    turn,
    source: 'local',
    summary: '장소',
    keywords: [],
    characters: [],
    factIds: [],
    relations: [],
  }))
  const queries: string[] = []
  engine.score = async (ask) => {
    queries.push(ask)
    return new Map([[1, 0.1]])
  }
  const current = await request('호감도 {{getvar::score}}')
  assert.deepEqual(queries, ['호감도 49'])
  assert.equal(current.messages.at(-1)?.content, queries[0])
})

type Lore = Bot['lore'][number]
const lore = (id: string, extra: Partial<Lore> = {}): Lore => ({
  id,
  title: '동일한 이름',
  enabled: true,
  keywords: ['항구'],
  content: '요청 ' + id,
  always: false,
  ...extra,
})
const link = (loreId: string, mode: 'add' | 'restrict' = 'add'): SessionVariables['links'][number] => ({
  loreId,
  mode,
  conditions: [{ variableId: 'affinity', op: 'gte', value: 50 }],
})

test('direct work slots resolve once, leave old conditions independent and stop the cache before dynamic work', async (t) => {
  const { bot, room, request } = scene(t)
  const config = room.prefs.sessionVariables!
  config.variables[0].delivery = 'referenced'
  config.variables.push({
    id: 'item',
    key: 'item',
    kind: 'text',
    label: '물건',
    value: '{{user}} {{variables::score}}',
    initial: '집',
    delivery: 'referenced',
  })
  room.prefs.userName = '나'
  room.prefs.loreVariables = { score: '1' }
  bot.autoImageKeys = false
  bot.prompt =
    '{{#when::{{getvar::score}}::is::1}}{{user}}의 호감도 {{variables::score}} / {{variables::item}}{{:else}}{{variables::absent}}{{/when}}'
  const original = structuredClone(bot)
  const first = await request()
  assert.match(first.system, /나의 호감도 49 \/ \{\{user\}\} \{\{variables::score\}\}/)
  assert.doesNotMatch(first.system, /\[세션 변수\]|absent/)
  assert.equal(first.inputParts.variables, 0)
  assert.deepEqual(first.variableRequest?.references, new Set(['score', 'item']))
  assert.ok(first.cachePrefixLength > 0)
  assert.ok(first.cachePrefixLength < first.system.indexOf('나의 호감도'))
  config.variables[0].value = 50
  const second = await request()
  assert.match(second.system, /나의 호감도 50/)
  assert.equal(
    first.system.slice(0, first.cachePrefixLength),
    second.system.slice(0, second.cachePrefixLength),
  )
  assert.deepEqual(bot, original)
})

function referencedRule(config: SessionVariables) {
  config.variables[0].delivery = 'referenced'
  config.rules = [
    { id: 'gift', enabled: true, event: '선물을 받음', effects: [{ variableId: 'affinity', delta: 1 }] },
  ]
}

test('only admitted lore can activate a referenced rule and the whole request fits the quoted token budget', async (t) => {
  const { bot, room, settings, request } = scene(t)
  referencedRule(room.prefs.sessionVariables!)
  const slot = '호감도 {{variables::score}}'
  bot.lore = [lore('item', { content: slot })]
  const original = structuredClone(bot)
  const absent = await request('숲')
  assert.doesNotMatch(absent.system, /선물을 받음|echo-events|세션 변수/)
  assert.deepEqual(absent.variableRequest?.references, new Set())
  assert.equal(absent.inputParts.variables, 0)
  room.prefs.loreBudget = '호감도 49'.length
  const included = await request('항구')
  assert.deepEqual(included.activatedLore, ['item'])
  assert.equal(included.loreReport.included[0].chars, '호감도 49'.length)
  assert.match(included.system, /\[이번 답변\][\s\S]*\[세션 변수\][\s\S]*R1 선물을 받음[\s\S]*호감도 49/)
  assert.equal(included.system.match(/호감도/g)?.length, 1)
  assert.deepEqual(included.variableRequest?.references, new Set(['score']))
  assert.equal(included.inputParts.lore, included.loreReport.included[0].tokens)
  assert.ok(included.inputParts.variables > 0)
  assert.equal(
    included.estimatedTokens,
    Object.values(included.inputParts).reduce((sum, value) => sum + value, 0),
  )
  settings.contextSize = included.estimatedTokens
  assert.deepEqual((await request('항구')).inputParts, included.inputParts)
  settings.contextSize--
  const tight = await request('항구')
  assert.deepEqual(tight.activatedLore, [])
  assert.equal(tight.loreReport.excluded[0].reason, 'context')
  assert.deepEqual(tight.variableRequest?.references, new Set())
  assert.equal(tight.inputParts.variables, 0)
  assert.doesNotMatch(tight.system, /선물을 받음|echo-events|세션 변수|호감도/)
  settings.contextSize = 10000
  room.prefs.loreBudget--
  const tooLong = await request('항구')
  assert.equal(tooLong.loreReport.excluded[0].reason, 'loreBudget')
  assert.deepEqual(tooLong.variableRequest?.references, new Set())
  assert.equal(tooLong.inputParts.variables, 0)
  assert.deepEqual(bot, original)
})

test('a second lore condition only unlocks a joint event when both resolved entries and its cost fit', async (t) => {
  const { bot, room, settings, request } = scene(t)
  const config = room.prefs.sessionVariables!
  referencedRule(config)
  config.variables.push({
    id: 'item',
    key: 'item',
    kind: 'integer',
    label: '물약',
    value: 2,
    initial: 2,
    delivery: 'referenced',
  })
  config.rules.push({
    id: 'combo',
    enabled: true,
    event: '물약을 받음',
    effects: [
      { variableId: 'affinity', delta: 2 },
      { variableId: 'item', delta: -1 },
    ],
  })
  const tail =
    '@@depth 0\n{{#when::{{getvar::old}}::is::1}}잔여 {{variables::item}}개{{:else}}{{variables::missing}}{{/when}}'
  bot.lore = [
    lore('score', { always: true, content: '현재 {{variables::score}}' }),
    lore('joint', {
      group: 'detail',
      dependsOn: ['score'],
      conditional: {
        parts: [tail],
        order: [[0, 0, tail.length]],
        variables: [{ name: 'old', kind: 'toggle', value: '1' }],
      },
    }),
    lore('fallback', { group: 'detail', dependsOn: ['score'], content: '보류' }),
  ]
  const all = await request('항구')
  assert.deepEqual(all.activatedLore, ['score', 'joint'])
  assert.match(all.system, /R1 선물을 받음[\s\S]*R2 물약을 받음[\s\S]*잔여 2개$/)
  assert.deepEqual(all.variableRequest?.references, new Set(['score', 'item']))
  settings.contextSize = all.estimatedTokens - 1
  const limited = await request('항구')
  assert.deepEqual(limited.activatedLore, ['score', 'fallback'])
  assert.deepEqual(limited.variableRequest?.references, new Set(['score']))
  assert.doesNotMatch(limited.system, /R2|물약을 받음|잔여 2개/)
  assert.match(limited.system, /R1 선물을 받음/)
  assert.equal(
    limited.estimatedTokens,
    Object.values(limited.inputParts).reduce((sum, value) => sum + value, 0),
  )
  assert.equal(limited.loreReport.excluded[0].reason, 'context')
})

test('local values apply to room conditions only, and absent or private references stay out of optional lore', async (t) => {
  const { bot, room, request } = scene(t)
  const config = variables(50)
  referencedRule(config)
  config.variables[0].delivery = 'local'
  config.links = [link('gate')]
  room.prefs.sessionVariables = config
  bot.prompt = '정보 {{variables::score}}'
  await assert.rejects(request(), /로컬.*score/)
  bot.prompt = '정보 {{variables::missing}}'
  await assert.rejects(request(), /missing/)
  bot.prompt = '기본 지침'
  await assert.rejects(request('{{variables::score}}'), /로컬.*score/)
  await assert.rejects(request('{{getvar::score}}'), /로컬.*score/)
  bot.lore = [
    lore('private', { content: '여기 {{variables::score}}' }),
    lore('missing', { content: '여기 {{variables::missing}}' }),
    lore('unavailable', { dependsOn: ['missing'] }),
    lore('gate', { content: '거래 가능' }),
  ]
  const noMatch = await request('숲')
  assert.deepEqual(noMatch.activatedLore, ['gate'])
  assert.deepEqual(noMatch.loreReport.excluded, [])
  const match = await request('항구')
  assert.deepEqual(match.activatedLore, ['gate'])
  assert.deepEqual(Object.fromEntries(match.loreReport.excluded.map((row) => [row.id, row.reason])), {
    private: 'variable',
    missing: 'variable',
    unavailable: 'dependency',
  })
  assert.deepEqual(match.variableRequest?.references, new Set())
  assert.equal(match.inputParts.variables, 0)
  assert.doesNotMatch(match.system, /호감도|선물을 받음|세션 변수|echo-events|variables::/)
  assert.match(match.system, /거래 가능/)
  room.prefs.labs = { sessionVariables: false }
  const off = await request('항구')
  assert.equal(off.variableRequest, undefined)
  assert.match(off.system, /여기 \{\{variables::score\}\}/)
})

test('input instructions and the pending user turn qualify rules, but output-only references and previous turns do not', async (t) => {
  const { room, request, retry } = scene(t)
  const config = room.prefs.sessionVariables!
  referencedRule(config)
  config.outputTemplate = '남은 값 {{variables::score}}'
  assert.doesNotMatch((await request()).system, /선물을 받음|세션 변수|echo-events/)
  config.inputTemplate = '현재값 {{variables::score}}'
  const input = await request()
  assert.match(input.system, /현재값 49[\s\S]*R1 선물을 받음/)
  assert.deepEqual(input.variableRequest?.references, new Set(['score']))
  delete config.inputTemplate
  const raw = '{{user}} {{variables::score}}'
  room.prefs.userName = '나'
  const active = await request(raw)
  assert.equal(active.variableRequest?.sentInput, '나 49')
  assert.match(active.system, /R1 선물을 받음/)
  room.messages = [user(raw), { role: 'assistant', content: '완료' }]
  room.messageIds = ['one', 'two']
  room.variableInputs = { one: '나 49' }
  room.prefs.userName = '새 이름'
  const again = await retry()
  assert.equal(again.variableRequest?.sentInput, '나 49')
  assert.match(again.system, /R1 선물을 받음/)
  assert.deepEqual(again.variableRequest?.references, new Set(['score']))
  const next = await request()
  assert.doesNotMatch(next.system, /선물을 받음|세션 변수|echo-events/)
  assert.deepEqual(next.variableRequest?.references, new Set())
})

test('protected fragments and non-body fields never create references or expand old getvar markers', async (t) => {
  const { room, bot, request } = scene(t)
  referencedRule(room.prefs.sessionVariables!)
  const protectedText = [
    '“{{variables::score}}”',
    '`{{variables::score}}`',
    '<Widget>{{variables::score}}</Widget>',
    'https://example.org/{{variables::score}}',
    '> {{variables::score}}',
  ].join('\n')
  bot.prompt = '유지 {{getvar::score}}\n' + protectedText
  bot.lore = [
    lore('prose', { always: true, content: protectedText }),
    lore('key', { keywords: ['{{variables::score}}'], content: '키워드가 일치함' }),
  ]
  const context = await request('49')
  assert.equal(context.system.split(protectedText).length, 3)
  assert.match(context.system, /유지 \{\{getvar::score\}\}/)
  assert.doesNotMatch(context.system, /선물을 받음|세션 변수|echo-events|키워드가 일치함/)
  assert.deepEqual(context.variableRequest?.references, new Set())
  assert.ok(context.cachePrefixLength > context.system.indexOf(protectedText))
})

test('session lore adds or restricts by ID at the threshold without double insertion or changing the work', async (t) => {
  const { bot, room, request } = scene(t)
  bot.lore = [lore('add'), lore('restrict'), lore('normal'), lore('always', { always: true })]
  const original = structuredClone(bot)
  for (const score of [49, 50]) {
    room.prefs.sessionVariables = {
      ...variables(score),
      links: [link('add'), link('restrict', 'restrict'), link('always', 'restrict')],
    }
    for (const match of [false, true]) {
      const context = await request(match ? '항구' : '숲')
      const expected = [
        ...(score >= 50 ? ['always'] : []),
        ...(score >= 50 || match ? ['add'] : []),
        ...(match && score >= 50 ? ['restrict'] : []),
        ...(match ? ['normal'] : []),
      ]
      assert.deepEqual(context.activatedLore, expected)
      const report = context.loreReport
      assert.deepEqual(
        report.included.map((row) => row.id),
        expected,
      )
      if (expected.includes('add'))
        assert.equal(report.included.find((row) => row.id === 'add')?.trigger, match ? 'input' : 'session')
      if (score < 50)
        assert.equal(report.excluded.find((row) => row.id === 'always')?.reason, 'sessionCondition')
      assert.doesNotMatch(JSON.stringify(report), /호감도|affinity|요청|세션 변수/)
    }
  }
  room.prefs.labs = { sessionVariables: false }
  assert.deepEqual((await request('숲')).activatedLore, ['always'])
  assert.deepEqual((await request('항구')).activatedLore, ['always', 'add', 'restrict', 'normal'])
  assert.deepEqual(bot, original)
})

test('preview and receipt distinguish an unmet session condition from a candidate rejected by the budget', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { LoreReportPanel } = await vite.ssrLoadModule('/src/chat/context/LoreReport.tsx')
  const { InputBreakdown } = await vite.ssrLoadModule('/src/chat/context/TokenReceipts.tsx')
  const { setPreference, t: label } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const { room, bot, request } = scene(t)
  bot.lore = [lore('story')]
  room.prefs.sessionVariables!.links = [link('story')]
  const excluded = await request()
  room.prefs.sessionVariables!.variables[0].value = 50
  room.prefs.loreBudget = 0
  const crowded = await request()
  for (const lang of ['ko', 'en', 'ja']) {
    setPreference(lang)
    const preview = renderToStaticMarkup(
      createElement(LoreReportPanel, { report: excluded.loreReport, preview: true }),
    )
    assert.ok(preview.includes(label('context.lore.sessionExcludedHint')))
    assert.ok(!preview.includes(label('context.lore.sessionAddedHint')))
    const receipt = renderToStaticMarkup(createElement(LoreReportPanel, { report: crowded.loreReport }))
    assert.ok(receipt.includes(label('context.lore.characterLimitExceeded')))
    assert.ok(receipt.includes(label('context.lore.sessionAddedHint')))
    const parts = renderToStaticMarkup(createElement(InputBreakdown, { parts: crowded.inputParts }))
    assert.ok(parts.includes(label('usage.sessionVariables')))
    const { variables: _, ...legacy } = crowded.inputParts
    assert.ok(
      !renderToStaticMarkup(createElement(InputBreakdown, { parts: legacy })).includes(
        label('usage.sessionVariables'),
      ),
    )
  }
})
