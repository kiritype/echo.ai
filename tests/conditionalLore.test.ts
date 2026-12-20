import assert from 'node:assert/strict'
import test from 'node:test'
import type { Bot } from '../shared/types.ts'
import { assembleLore } from '../shared/works/lore.ts'
import { botSchema } from '../server/storage/schema.ts'
import { buildContext } from '../server/memory/memory.ts'
import { exportLoreJSON, parseLore } from '../src/editor/lore/loreFiles.ts'

type Entry = Bot['lore'][number]
type Formula = NonNullable<Entry['conditional']>

const work: Bot = {
  id: '11031ae2-1183-4395-b082-c4a6577b5170',
  title: '기록관',
  prompt: '안내',
  greeting: '',
  description: '',
  cover: '',
  tags: [],
  characters: [],
  lore: [],
  components: [],
  images: [],
}
const item: Entry = { id: 'list', title: '목록', enabled: true, always: true, keywords: [], content: '' }
const memory = { summary: '', facts: [], relations: [] }
const options = { userName: '손님', persona: '', contextSize: 10000, platformPrompt: '', loreBudget: 4000 }

// Fragments deliberately cut across a directive, a word and a surrogate pair.
const source =
  '🚉{{#when::{{getvar::rail}}::is::1}}기차{{/when}}와{{#when::{{getvar::sea}}::is::1}}배{{/when}}.'
const land = 'hen::{{getvar::rail}}::is::1}}기'
const sea = '{{#when::{{getvar::sea}}::is::1}}배{{/when}}'
const common = '🚉{{#w차{{/when}}와.'
const split: Formula = {
  parts: [common, land, sea],
  order: [
    [0, 0, 1],
    [0, 1, 5],
    [1, 0, land.length],
    [0, 6, common.length - 7],
    [2, 0, sea.length],
    [0, common.length - 1, 1],
  ],
  variables: [
    { name: 'rail', kind: 'toggle', value: '1' },
    { name: 'sea', kind: 'toggle', value: '1' },
  ],
}
function single(content: string, variables: Formula['variables'] = []): Formula {
  return { parts: [content], order: [[0, 0, content.length]], variables }
}

test('one split entry survives validation, JSON exchange and activation without turning parts into entries', () => {
  const bot = botSchema.parse({ ...work, lore: [{ ...item, conditional: split }] })
  assert.deepEqual(bot.lore[0].conditional, split)
  const exported = parseLore(exportLoreJSON(bot.lore))
  assert.deepEqual(exported[0].conditional, split)
  const ctx = buildContext(bot, memory, [], options)
  assert.deepEqual(ctx.activatedLore, ['list'])
  assert.equal(ctx.loreReport.included[0].chars, '🚉기차와배.'.length)
  assert.ok(ctx.system.endsWith('[로어북 · 목록] 🚉기차와배.'))
  assert.doesNotMatch(ctx.system, /{{|}}/)
  const partial = buildContext(bot, memory, [], { ...options, loreVariables: { rail: '0' } })
  assert.ok(partial.system.endsWith('🚉와배.'))
  assert.equal(assembleLore(split), source)
})

test('school year and date use the latest saved scene, or this room’s manual settings, without trimming lines', () => {
  const content = [
    '{{#when::{{getvar::mode}}::isnot::custom}}',
    '{{#when::{{less::{{getvar::day}}::20280401}}}}이전{{:else}}이후{{/when}}',
    '{{#when::{{equal::{{getvar::year}}::2028}}::and::{{greaterequal::{{getvar::day}}::20280401}}}}봄{{/when}}',
    '{{#when::{{getvar::lang}}::is::en}}hi{{:else}}안녕{{/when}}',
    '{{/when}}',
  ].join('\n')
  const conditional = single(content, [
    { name: 'mode', kind: 'choice', value: 'public', choices: ['public', 'custom'] },
    { name: 'lang', kind: 'choice', value: 'ko', choices: ['en', 'ko'] },
    { name: 'day', kind: 'date', field: 'today', value: '2028-03-31' },
    { name: 'year', kind: 'schoolYear', fromDate: 'day', startMonth: 4 },
  ])
  const story = {
    ...work,
    lore: [{ ...item, conditional }],
    components: [{ id: 's', name: 'Status', code: 'x', description: 'clock' }],
  }
  const scene = [{ role: 'assistant' as const, content: '<Status today="2028-04-01" />' }]
  const run = (loreVariables = {}, messages = scene) =>
    buildContext(story, memory, messages, { ...options, loreVariables })
  assert.ok(run({}, []).system.includes('\n이전\n\n안녕\n'))
  assert.ok(run().system.includes('\n이후\n봄\n안녕\n'))
  assert.ok(run({ lang: 'en', day: '20280331' }).system.includes('\n이전\n\nhi\n'))
  assert.ok(run({ day: '2029-01-01' }).system.includes('봄'))
  assert.ok(!run({ day: '2029-04-01' }).system.includes('봄'))
  assert.deepEqual(run({ mode: 'custom' }).activatedLore, [])
  assert.equal(run({ day: '2028-02-31' }).loreReport.excluded[0].reason, 'variable')
  assert.equal(run({ mode: 'invalid' }).loreReport.excluded[0].reason, 'variable')
})

test('one evaluated item pays both budgets, keeps priority and follows other system instructions at depth zero', () => {
  const text = '가'.repeat(4147)
  const template = '@@depth 0\n{{#when::{{getvar::rail}}::is::1}}' + text + '{{/when}}'
  const roster = { ...item, conditional: single(template, split.variables) }
  const regular = { ...item, id: 'next', title: '활동', content: '안내문' }
  const later = { ...item, id: 'other', title: '추가', conditional: single('@@depth 0\n끝') }
  const run = (loreBudget: number, contextSize = 10000) =>
    buildContext({ ...work, lore: [roster, regular, later] }, memory, [], {
      ...options,
      loreBudget,
      contextSize,
    })
  const pass = run(4151)
  assert.ok(pass.system.endsWith('안내문\n\n[로어북 · 목록] ' + text + '\n\n[로어북 · 추가] 끝'))
  assert.deepEqual(
    pass.loreReport.included.map((v) => v.id),
    ['next', 'list', 'other'],
  )
  assert.equal(pass.loreReport.included[1].chars, 4147)
  assert.deepEqual(run(4147).activatedLore, ['list'])
  assert.deepEqual(run(4000).activatedLore, ['next', 'other'])
  assert.equal(run(4000).loreReport.excluded[0].reason, 'loreBudget')
  assert.equal(run(5000, 1024).loreReport.excluded[0].reason, 'context')
  assert.equal(run(4000, 1024).loreReport.excluded[0].reason, 'bothBudgets')
  assert.doesNotMatch(run(4000).system, /@@|{{|가가가/)
  assert.equal(
    pass.inputParts.lore,
    pass.loreReport.included.reduce((sum, v) => sum + v.tokens, 0),
  )
})

test('malformed order tables and conflicting room controls are rejected before use', () => {
  const one = single('x', split.variables)
  for (const broken of [
    { ...one, order: [[0, 0, 2]] },
    { ...one, order: [[1, 0, 1]] },
    {
      ...one,
      order: [
        [0, 0, 1],
        [0, 0, 1],
      ],
    },
    { ...one, parts: ['xx'] },
    { ...one, parts: ['x', 'y'] },
    single('x'.repeat(100001)),
    single('x', [{ name: 'year', kind: 'schoolYear', fromDate: 'absent' }]),
    single('x', [{ name: 'region', kind: 'choice', choices: ['a', 'a'] }]),
    single('x', [{ name: 'constructor', kind: 'text', value: 'x' }]),
    single('x', [{ name: 'flag', kind: 'toggle', value: 'yes' }]),
  ]) {
    const entry = { ...item, conditional: broken }
    assert.equal(botSchema.safeParse({ ...work, lore: [entry] }).success, false)
    assert.throws(() => parseLore(JSON.stringify([entry])))
  }
  const extra = single('x', [{ name: 'rail', kind: 'text', value: 'bad' }])
  const first = { ...item, conditional: split }
  assert.equal(
    botSchema.safeParse({ ...work, lore: [first, { ...item, id: 'second', conditional: extra }] }).success,
    false,
  )
  assert.equal(botSchema.safeParse({ ...work, lore: [{ ...first, content: 'second body' }] }).success, false)
  assert.ok(
    botSchema.safeParse({ ...work, lore: [{ ...item, conditional: single('x'.repeat(100000)) }] }).success,
  )
})

test('unsupported, incomplete or inactive directives and missing variables never reach the model or unlock dependents', () => {
  const bad = [
    '{{#when::a::is::b}}비밀{{unknown}}{{/when}}',
    '{{#when::a::is::b}}비밀',
    '비밀{{:else}}',
    '{{#when::a::is::a}}비밀{{:else}}{{:else}}{{/when}}',
    '{{#when::a::is::a}}'.repeat(65) + '비밀' + '{{/when}}'.repeat(65),
    '{{#when::{{equal::'.repeat(18) + '비밀',
    '비밀{{getvar::rail}}',
    '비밀{{#when::{{getvar::rail}}::is::1}}오류{{/when}}',
    '@@depth 5\n비밀',
  ]
  for (const content of bad) {
    const blocked = { ...item, conditional: single(content), group: 'route' }
    const dependent = { ...item, id: 'next', dependsOn: ['list'], content: '비밀' }
    const fallback = { ...item, id: 'fallback', group: 'route', content: '공개' }
    const bot = { ...work, lore: [blocked, dependent, fallback] }
    const ctx = buildContext(bot, memory, [], options)
    assert.deepEqual(ctx.activatedLore, ['fallback'])
    assert.ok(['condition', 'position', 'variable'].includes(ctx.loreReport.excluded[0].reason))
    assert.equal(ctx.loreReport.excluded[1].reason, 'dependency')
    assert.doesNotMatch(ctx.system + JSON.stringify(ctx.loreReport), /비밀|@@|{{|rail|unknown/)
  }
  const legacy = { ...item, content: '{{#if::bad}}비밀{{/if}}' }
  const plain = buildContext({ ...work, lore: [legacy] }, memory, [], options)
  assert.doesNotMatch(plain.system, /비밀|{{/)
  assert.equal(plain.loreReport.excluded[0].reason, 'condition')
})
