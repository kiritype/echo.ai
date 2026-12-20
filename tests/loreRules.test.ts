import assert from 'node:assert/strict'
import test from 'node:test'
import { removeActor } from '../shared/characters/actors.ts'
import { forRoom } from '../shared/characters/cast.ts'
import { characterLabels } from '../shared/characters/characterNames.ts'
import { loreDependencyIssue, selectLore } from '../shared/works/lore.ts'
import { buildContext } from '../server/memory/memory.ts'
import { extractionPrompt } from '../server/memory/extraction.ts'
import { botSchema } from '../server/storage/schema.ts'
import type { Bot, Turn } from '../shared/types.ts'

type Lore = Bot['lore'][number]
const item = (id: string, settings: Partial<Lore> = {}): Lore => ({
  id,
  title: id,
  content: id,
  enabled: true,
  always: false,
  keywords: ['항구'],
  ...settings,
})
const work: Bot = {
  id: '42dcee63-d744-45fd-8e72-1437f1fb687d',
  title: '안개',
  prompt: '이야기를 이어 갑니다.',
  tags: [],
  greeting: '',
  cover: '',
  description: '',
  images: [],
  components: [],
  characters: [],
  lore: [],
}
const user = (content: string): Turn => ({ role: 'user', content })
const reply = (content: string): Turn => ({ role: 'assistant', content })
const options = { userName: '나', persona: '', contextSize: 4096, platformPrompt: '', historyTurns: 0 }
const memory = { summary: '', facts: [], relations: [] }
function active(lore: Lore[], turns: Turn[], loreBudget?: number) {
  return buildContext({ ...work, lore, loreIncludeOpening: false }, memory, turns, { ...options, loreBudget })
    .activatedLore
}

test('lore turn windows coexist with the legacy four-message scan and per-entry opening overrides', () => {
  const lore = [item('legacy'), item('long', { scanTurns: 3 }), item('short', { scanTurns: 1 })]
  const turns = [user('항구'), reply('어디?'), user('안개'), reply('무슨 일이지?'), user('이동')]
  assert.deepEqual(active(lore, turns), ['long'])
  assert.deepEqual(active(lore, turns.slice(0, 3)), ['legacy', 'long'])
  assert.deepEqual(active(lore, turns.slice(0, 2)), ['legacy', 'long', 'short'])
  assert.deepEqual(active(lore, [...turns, reply('그래'), user('끝')]), [])
  const scene = [reply('항구다'), user('다음')]
  const openings = [...lore, item('opening', { includeOpening: true, scanTurns: 2 })]
  assert.deepEqual(active(openings, scene), ['opening'])
  const overridden = [item('a'), item('b', { includeOpening: false })]
  assert.deepEqual(buildContext({ ...work, lore: overridden }, memory, scene, options).activatedLore, ['a'])
})

test('lore groups select the most recent eligible match, then list order, and fall back when over budget', () => {
  const earlier = item('a', { scanTurns: 20, group: '장소' })
  const later = item('bb', { scanTurns: 1, group: '장소', keywords: ['숲'] })
  const turns = [user('항구'), reply('네'), user('숲')]
  assert.deepEqual(active([earlier, later], turns), ['bb'])
  assert.deepEqual(active([earlier, later], [user('숲으로 갈까, 항구로 갈까?')]), ['a'])
  assert.deepEqual(active([earlier, later], turns, 1), ['a'])
  assert.deepEqual(active([{ ...earlier, always: true }, later], turns), ['a'])
  assert.deepEqual(active([earlier, later], turns, 0), [])
})

test('inverse activation still requires keys and passes through the same dependency and group filters', () => {
  const lore = [
    item('empty', { inverse: true, keywords: [] }),
    item('except', { inverse: true, group: '날씨' }),
    item('sun', { keywords: ['맑음'], group: '날씨' }),
    item('disabled', { inverse: true, enabled: false }),
  ]
  assert.deepEqual(active(lore, [user('비')]), ['except'])
  assert.deepEqual(active(lore, [user('맑음')]), ['sun'])
  assert.deepEqual(active(lore, [user('항구')]), [])
})

test('only admitted prerequisites unlock dependents, including out-of-order chains and groups', () => {
  const lore = [
    item('z', { always: true, dependsOn: ['x', 'y'] }),
    item('x', { dependsOn: ['y'] }),
    item('y', { group: '지역' }),
  ]
  const turns = [user('항구')]
  assert.deepEqual(active(lore, turns), ['y', 'x', 'z'])
  assert.deepEqual(active(lore, turns, 1), ['y'])
  assert.deepEqual(active(lore, [user('산')]), [])
  assert.deepEqual(active([...lore, item('w', { always: true, group: '지역' })], turns), ['w'])
  assert.deepEqual(active([...lore.slice(0, 2), item('y', { content: '긴 본문' })], turns, 3), [])
})

test('work validation rejects invalid dependencies and malformed lore options', () => {
  const entry = item('a', {
    includeOpening: true,
    inverse: true,
    group: '지역',
    scanTurns: 20,
    dependsOn: ['b'],
  })
  const lore = [entry, item('b')]
  assert.deepEqual(botSchema.parse({ ...work, lore }).lore, lore)
  for (const invalid of [
    [entry],
    [entry, item('b', { dependsOn: ['a'] })],
    [item('a', { dependsOn: ['a'] })],
    [item('a', { dependsOn: ['b', 'b'] }), item('b')],
  ]) {
    assert.ok(loreDependencyIssue(invalid))
    assert.ok(!botSchema.safeParse({ ...work, lore: invalid }).success)
  }
  for (const invalid of [{ scanTurns: 0 }, { scanTurns: 21 }, { scanTurns: 1.5 }, { group: ' ' }])
    assert.ok(!botSchema.safeParse({ ...work, lore: [item('a', invalid)] }).success)
})

test('lore and saved facts still share recency order, including pinned and unkeyed facts', () => {
  const lore = [
    item('old', { scanTurns: 3 }),
    item('new', { keywords: ['숲'] }),
    item('pin', { always: true }),
  ]
  const records = {
    ...memory,
    facts: [
      { id: 'p', content: '기억1', keywords: [], pinned: true },
      { id: 'f', content: '기억2', keywords: ['숲'], pinned: false },
      { id: 'u', content: '기억3', keywords: [], pinned: false },
    ],
  }
  const turns = [user('항구'), reply('이동'), user('숲')]
  const result = buildContext({ ...work, lore }, records, turns, options)
  assert.match(result.system, /pin.*기억1.*new.*기억2.*old.*기억3/s)
  assert.deepEqual(result.activatedLore, ['pin', 'new', 'old'])
  assert.deepEqual(result.activatedFacts, ['p', 'f', 'u'])
  assert.equal(
    Object.values(result.inputParts).reduce((sum, n) => sum + n, 0),
    result.estimatedTokens,
  )
})

test('long reversed chains validate and activate without recursive calls', () => {
  const lore = Array.from({ length: 10000 }, (_, i) =>
    item(String(i), { dependsOn: i ? [String(i - 1)] : [] }),
  ).reverse()
  assert.equal(loreDependencyIssue(lore), undefined)
  assert.deepEqual(
    selectLore(lore, () => 2),
    lore.map((l) => l.id).reverse(),
  )
})

const person = {
  id: 'lead',
  name: '운하',
  description: '이전 설정',
  avatar: '',
  always: true,
  keywords: ['옛별명'],
}
const profile = item('profile', { characterId: person.id, content: '새로운 설정', includeOpening: false })
const linked: Bot = {
  ...work,
  characters: [person],
  lore: [profile],
  images: [{ id: 'i', characterId: person.id, name: '항해', url: '/art/zero.webp' }],
}

test('linked cast profiles use only lore rules, including mutes, budget and opening search', () => {
  const scene = [reply('항구'), user('운하와 옛별명이 등장한다.')]
  const hit = [user('항구로 가요')]
  const inactive = [
    buildContext(linked, memory, scene, options),
    buildContext({ ...linked, lore: [{ ...profile, enabled: false }] }, memory, hit, options),
    buildContext(linked, memory, hit, { ...options, loreBudget: 0 }),
    buildContext(forRoom(linked, { disabledCharacterIds: [person.id] }), memory, hit, options),
    buildContext({ ...linked, characters: [{ ...person, enabled: false }] }, memory, hit, options),
  ]
  for (const context of inactive) {
    assert.deepEqual(context.activatedLore, [])
    assert.deepEqual(context.activatedCharacters, [])
    assert.doesNotMatch(context.system, /이전 설정|새로운 설정|asset:항해/)
  }
  const context = buildContext({ ...linked, lore: [{ ...profile, always: true }] }, memory, scene, options)
  assert.deepEqual(context.activatedLore, [profile.id])
  assert.deepEqual(context.activatedCharacters, [person.id])
  assert.match(context.system, /새로운 설정.*asset:항해/s)
  assert.doesNotMatch(context.system, /이전 설정/)
  assert.ok(context.inputParts.lore > 0)
  assert.equal(context.inputParts.characters, 0)
})

test('a matched lore ID restores the right namesake, relationship and image without sending duplicate profiles', () => {
  const second = { ...person, id: 'other', always: false, keywords: [] }
  const characters = [second, { ...person, description: profile.content }]
  const relation = { fromId: person.id, toId: second.id, label: '동료', detail: '항해' }
  const records = {
    ...memory,
    relations: [{ ...relation, id: 'r', from: person.name, to: second.name }],
  }
  const bot = {
    ...linked,
    characters,
    initialRelations: [relation],
    lore: [profile, { ...profile, id: 'copy' }],
  }
  const labels = characterLabels(characters)
  const turns = [user('항구로 가자.')]
  const result = buildContext(bot, records, turns, { ...options, distinguishNamesakes: true })
  assert.deepEqual(result.activatedCharacters, [person.id])
  assert.equal(result.system.match(/새로운 설정/g)?.length, 1)
  assert.ok(result.system.includes('[등장인물] ' + labels.get(person.id)))
  assert.ok(result.system.includes(labels.get(person.id) + ' → ' + labels.get(second.id) + ' · 동료'))
  assert.match(result.system, /asset:항해/)
  const off = forRoom(bot, { disabledCharacterIds: [person.id] })
  assert.doesNotMatch(buildContext(off, records, turns, { ...options, distinguishNamesakes: true }).system, /새로운 설정|동료|asset:항해/)
  const extraction = extractionPrompt(bot, memory, [user('옛별명과 항구')], options.userName, undefined, {
    summaryLength: 300, summaryGuide: '', distinguishNamesakes: true,
  })
  assert.deepEqual(JSON.parse(extraction.messages[0].content).namesakes, [
    { name: labels.get(person.id), aliases: ['항구'] },
  ])
})

test('invalid cast links are rejected and removing a character keeps its former lore safely disabled', () => {
  assert.equal(botSchema.parse(linked).lore[0].characterId, person.id)
  assert.ok(!botSchema.safeParse({ ...linked, characters: [], images: [] }).success)
  const removed = removeActor(linked, person.id)
  assert.equal(removed.lore[0].characterId, undefined)
  assert.equal(removed.lore[0].enabled, false)
  assert.equal(removed.lore[0].content, profile.content)
  assert.equal(linked.lore[0].characterId, person.id)
  assert.ok(botSchema.safeParse(removed).success)
})

test('lore report records the winning trigger and exact insertion order without keys or source content', () => {
  const lore = [
    item('dependent', { always: true, dependsOn: ['now', 'board'] }),
    item('opening', { keywords: ['첫단서'], includeOpening: true }),
    item('answer', { keywords: ['응답단서'] }),
    item('prior', { keywords: ['이전단서'] }),
    item('now', { keywords: ['현재단서'], group: '장소', content: '{{user}}만 아는 비공개' }),
    item('board', { keywords: ['@상태단서'] }),
    item('explicit', { keywords: ['@직접단서'] }),
    item('unmatched', { inverse: true, keywords: ['부재단서'] }),
    item('fixed', { always: true }),
    item('off', { keywords: ['첫단서'] }),
  ]
  const story = {
    ...work,
    lore,
    loreIncludeOpening: false,
    components: [{ id: 'w', name: 'Board', code: '', description: '' }],
    stateWidget: { name: 'Board', keywordProps: ['line'] },
  }
  const turns = [
    reply('첫단서'),
    user('이전단서'),
    reply('응답단서\n<Board line="@상태단서 @직접단서" />'),
    user('현재단서 @직접단서'),
  ]
  const result = buildContext(story, memory, turns, options)
  const { included, excluded } = result.loreReport
  assert.equal('budget' in result.loreReport, false)
  assert.deepEqual(excluded, [])
  assert.deepEqual(included.map((entry) => entry.id), result.activatedLore)
  assert.deepEqual(included.map((entry) => [entry.id, entry.trigger]), [
    ['fixed', 'always'],
    ['explicit', 'input'],
    ['board', 'state'],
    ['now', 'input'],
    ['dependent', 'always'],
    ['answer', 'history'],
    ['prior', 'history'],
    ['opening', 'opening'],
    ['unmatched', 'inverse'],
  ])
  assert.equal(included[4].dependencies, 2)
  const content = '나만 아는 비공개'
  assert.deepEqual(included[3], {
    id: 'now', title: 'now', trigger: 'input', group: '장소', chars: content.length,
    tokens: Math.ceil(Buffer.byteLength('\n\n[로어북 · now] ' + content) / 3),
  })
  assert.equal(included.reduce((sum, entry) => sum + entry.tokens, 0), result.inputParts.lore)
  assert.doesNotMatch(JSON.stringify(result.loreReport), /단서|비공개|{{user}}/)
  assert.deepEqual(result.messages, [turns.at(-1)])

  const previous = buildContext(story, memory, [user('시작'), reply('@직접단서\n<Board line="@상태단서" />')], options)
  assert.equal(previous.loreReport.included.find((entry) => entry.id === 'explicit')?.trigger, 'history')
  const first = buildContext(story, memory, [turns[0]], options)
  assert.equal(first.loreReport.included.find((entry) => entry.id === 'opening')?.trigger, 'opening')
})

test('lore exclusions distinguish budgets, failed prerequisites and group winners without changing selection', () => {
  const lore = [
    item('blank', { content: '  ' }),
    item('inactive', { enabled: false }),
    item('miss', { keywords: ['숲'] }),
    item('does-not-fit', { content: '긴'.repeat(600), group: '지역' }),
    item('winner', { content: '항만', group: '지역' }),
    item('lost', { group: '지역' }),
    item('locked', { always: true, dependsOn: ['winner', 'lost'] }),
    item('too-long', { content: '긴'.repeat(599) }),
    item('missing', { dependsOn: ['miss'] }),
  ]
  const result = buildContext({ ...work, lore }, memory, [user('항구')], {
    ...options, contextSize: 300, loreBudget: 600,
  })
  assert.deepEqual(result.activatedLore, ['winner'])
  const { included, excluded, budget } = result.loreReport
  assert.equal(budget, 600)
  assert.equal(included[0].tokens, result.inputParts.lore)
  assert.equal(included[0].chars, 2)
  assert.equal(excluded.find((e) => e.id === 'too-long')?.chars, 599)
  assert.equal(excluded.find((e) => e.id === 'locked')?.dependencies, 2)
  assert.deepEqual(Object.fromEntries(excluded.map((e) => [e.id, e.reason])), {
    blank: 'empty',
    'does-not-fit': 'context',
    lost: 'group',
    locked: 'dependency',
    'too-long': 'loreBudget',
    missing: 'dependency',
  })
  assert.doesNotMatch(result.system, /긴|locked|missing|lost|blank/)
  const zero = buildContext({ ...work, lore: [item('one')] }, memory, [user('항구')], { ...options, loreBudget: 0 })
  assert.equal(zero.loreReport.budget, 0)
  assert.equal(zero.loreReport.excluded[0].reason, 'loreBudget')
  assert.equal(zero.inputParts.lore, 0)
})

test('only linked lore is traced with character labels, including duplicate and stripped bodies', () => {
  const story = {
    ...linked,
    prompt: '이미지 금지',
    characters: [...linked.characters, { ...person, id: 'other', name: '노아' }],
    lore: [
      profile,
      { ...profile, id: 'copy' },
      { ...profile, id: 'image', content: '![](/images/운하/1.webp)' },
    ],
  }
  const turns = [user('항구')]
  const ctx = buildContext(story, memory, turns, options)
  assert.deepEqual(ctx.activatedCharacters, ['other', person.id])
  assert.deepEqual(ctx.loreReport.included, [{
    id: profile.id, title: profile.title, trigger: 'input', linked: true, chars: profile.content.length,
    tokens: Math.ceil(Buffer.byteLength('\n\n[로어북 · profile] [등장인물] 운하 ' + profile.content) / 3),
  }])
  assert.deepEqual(ctx.loreReport.excluded.map((entry) => [entry.id, entry.reason, entry.linked]), [
    ['copy', 'duplicate', true],
    ['image', 'empty', true],
  ])
  const muted = buildContext(forRoom(story, { disabledCharacterIds: [person.id] }), memory, turns, options)
  assert.deepEqual(muted.loreReport, { included: [], excluded: [] })
})
