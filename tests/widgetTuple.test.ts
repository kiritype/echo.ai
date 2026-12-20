import assert from 'node:assert/strict'
import { mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { tokens } from '../server/chat/transcript.ts'
import { buildContext } from '../server/memory/memory.ts'
import { botSchema } from '../server/storage/schema.ts'
import { Store } from '../server/storage/store.ts'
import type { Bot, Turn } from '../shared/types.ts'
import { statusFields } from '../shared/widgets/statusFields.ts'
import { tupleGuide, tupleExample } from '../shared/widgets/widgetTuple.ts'
import { widgetInputs } from '../shared/widgets/widgetParser.ts'
import { sceneStatus } from '../src/chat/session/sceneStatus.ts'
import { prepareDraft, validateDraft } from '../src/editor/editorDraft.ts'
import { renderWidget } from '../src/widgets/component.ts'
import { phone, phoneCall, phoneWork, tuple } from './tupleFixture.ts'

const ask: Turn = { role: 'user', content: '계속' }
const answer = (content: string): Turn => ({ role: 'assistant', content })
const scene = (turns: Turn[]) => sceneStatus(turns, phoneWork.components, phone.name, widgetInputs)
const context = (turns: Turn[], work = phoneWork, historyTurns = 0) =>
  buildContext(work, { facts: [], relations: [], summary: '' }, turns, {
    userName: '나',
    persona: '',
    contextSize: 8000,
    historyTurns,
    platformPrompt: '',
  })

test('declarations preserve order on save and reject unsafe, duplicate or excessive names and columns', () => {
  assert.equal(validateDraft(phoneWork, []), undefined)
  const saved = botSchema.parse(prepareDraft(phoneWork, phoneWork))
  assert.deepEqual(saved.components, [phone])
  assert.equal(saved.stateWidget?.name, phone.name)
  const field = tuple.fields[0]
  for (const bad of [
    { ...tuple, prop: 'ref' },
    { ...tuple, version: 0 },
    { ...tuple, version: 2.1 },
    { ...tuple, fields: [] },
    { ...tuple, fields: [field, field] },
    { ...tuple, fields: [{ ...field, name: 'version' }] },
    { ...tuple, fields: [{ ...field, name: '__proto__' }] },
    { ...tuple, fields: [{ ...field, type: [] }] },
    { ...tuple, fields: [{ ...field, type: [field, field] }] },
    { ...tuple, fields: [{ ...field, type: 'expression' }] },
    {
      ...tuple,
      fields: Array.from({ length: 33 }, (_, i) => ({
        ...field,
        name: 'col' + i,
      })),
    },
  ]) {
    const work = {
      ...phoneWork,
      components: [{ ...phone, tuple: bad }],
    } as Bot
    assert.equal(validateDraft(work, [])?.section, 'JSX')
    assert.equal(botSchema.safeParse(work).success, false)
  }
})

test('scene, local summary and selected lore fields share one projection without changing React input', () => {
  const call = phoneCall()
  const { props } = widgetInputs(call)
  const expected = {
    version: 1,
    date: '2026-04-03',
    time: '09:10',
    location: '강당',
    contacts: [
      { id: 3, unread: 2 },
      { id: 8, unread: 0 },
    ],
  }
  assert.deepEqual(Object.fromEntries(statusFields(props, tuple)), expected)
  const view = renderWidget(call, [phone], new Map())
  assert.equal(view.kind, 'summary')
  assert.deepEqual(view.props, props)
  assert.deepEqual(Object.fromEntries(view.fields!), expected)
  assert.deepEqual(Array.from(view.props.keys()), ['d'])
  const messages = [ask, answer('~~~jsx\n' + call + '\n~~~'), ask]
  assert.deepEqual(scene(messages), {
    turn: 1,
    index: 1,
    place: '강당',
    date: '2026-04-03',
    time: '09:10',
    goal: undefined,
  })
  const ctx = context(messages)
  assert.deepEqual(ctx.activatedLore, ['entry0'])
  assert.equal(ctx.loreReport.included[0].trigger, 'state')
  assert.doesNotMatch(ctx.system, /바다|미확인|답장한다/)
  const other = {
    ...tuple,
    prop: 'list',
    version: 2,
    fields: [{ name: 'location', type: 'string' as const }],
  }
  assert.equal(statusFields(widgetInputs('<Watch list={[2,"정원"]} />').props, other).get('location'), '정원')
  assert.doesNotThrow(() => renderWidget(tupleExample(phone.name, tuple), [phone], new Map()))
})

test('invalid and streamed calls never replace the latest complete status or reach a reviewed script', () => {
  const good = phoneCall()
  const next = phoneCall('해변')
  const turns = [ask, answer(good), ask]
  for (const bad of [
    next.replace('[1,', '[2,'),
    next.replace('[1,', '["1",'),
    next.replace(',"09:10"', ''),
    next.replace('"09:10"', '123'),
    next.replace('8,0', '8'),
    next.replace('8,0', '8,0,0'),
    next.replace('8,0', '8,-1'),
    next.replace('8,0', '8,0.5'),
    next.replace('8,0', '8,"0"'),
    next.replace('[8,0]', 'null'),
    next.replace('[8,0]', '[8,1e600]'),
    next.replace('d={', 'other={'),
    next.replace('d={', 'd={run('),
    '<Phone />',
    '<Phone d={"[1,2"} />',
    next.slice(0, -3),
    '~~~jsx\n' + next,
  ]) {
    const messages = [...turns, answer(bad), ask]
    assert.equal(scene(messages)?.index, 1, bad)
    const ctx = context(messages)
    assert.match(ctx.system, /"d":\[1,"2026-04-03","09:10","강당"/, bad)
    assert.equal(ctx.loreReport.included.find((l) => l.trigger === 'state')?.id, 'entry0', bad)
    assert.throws(() => renderWidget(bad, [phone], new Map()), Error, bad)
  }
  assert.equal(scene([...turns, answer(next)])?.place, '해변')
  assert.equal(scene([...turns, { role: 'user', content: next }])?.place, '강당')
})

test('a compact call is restored once only after leaving history and keeps a single usage guide', () => {
  const guide = tupleGuide(phone.name, tuple)
  const turns = [ask, answer(phoneCall()), ask]
  const example = phoneCall('예시').replace(' d=', '\n d = ')
  const withExample = context([ask], { ...phoneWork, prompt: example })
  assert.equal(withExample.system.split('<Phone').length, 2)
  assert.match(withExample.system, /contacts:\[\[id:uint,unread:uint\]\]/)
  for (const work of [
    phoneWork,
    { ...phoneWork, prompt: guide },
    { ...phoneWork, components: [{ ...phone, description: guide }] },
  ]) {
    for (const history of [0, 4]) {
      const ctx = context(turns, work, history)
      assert.equal(ctx.system.split(guide).length, 2)
      assert.equal(ctx.system.includes('[이전 상태창 데이터'), history === 0)
      const sent = [ctx.system, ...ctx.messages.map((m) => m.content)].join('\n')
      assert.equal(sent.split('[[3,2],[8,0]]').length, 2)
    }
  }
})

test('even maximum-width schemas generate examples within the standard widget value budget', () => {
  const columns = Array.from({ length: 32 }, (_, i) => ({ name: 'c' + i, type: 'string' as const }))
  const large = { ...tuple, fields: columns.map(({ name }) => ({ name, type: columns })) }
  const call = tupleExample(phone.name, large)
  assert.equal(statusFields(widgetInputs(call).props, large).size, 33)
})

test('reopening a saved room and its earlier branch reads only valid calls on the respective timelines', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'echo-widget-'))
  t.after(() => dir.remove())
  const path = join(dir.path, 'isolated.sqlite')
  const store = new Store(path)
  let original: string, branch: string
  try {
    store.saveBot(phoneWork)
    original = store.start(phoneWork).id
    const first = [ask, answer(phoneCall())]
    store.replaceAfter(original, 0, [
      ...first,
      ask,
      answer(phoneCall('해변')),
      ask,
      answer('<Phone d={[1]} />'),
    ])
    branch = store.create(phoneWork, store.room(original), first.length).id
  } finally {
    store.db.close()
  }
  const reopened = new Store(path)
  try {
    for (const [id, location, lore] of [
      [original, '해변', 'entry1'],
      [branch, '강당', 'entry0'],
    ]) {
      const room = reopened.room(id)
      const work = reopened.bot(room.botId)
      assert.deepEqual(work.components, [phone])
      assert.equal(
        sceneStatus(room.messages, work.components, work.stateWidget!.name, widgetInputs)?.place,
        location,
      )
      assert.deepEqual(context([...room.messages, ask], work).activatedLore, [lore])
    }
  } finally {
    reopened.db.close()
  }
})

test('object and tuple budgets include their usage examples and preserve the same scene and lore', (t) => {
  const direct = (items: number[][]) =>
    '<Phone data={{"version":1,"date":"2026-04-03","time":"09:10","location":"강당","contacts":' +
    JSON.stringify(items.map(([id, unread]) => ({ id, unread }))) +
    '}} />'
  const guide =
    direct([[0, 0]])
      .replace('2026-04-03', '')
      .replace('09:10', '')
      .replace('강당', '') + ' · id,unread:uint'
  const asObject = {
    ...phoneWork,
    components: [
      {
        ...phone,
        tuple: undefined,
        description: phone.description + ' · ' + guide,
      },
    ],
  }
  const object = direct([
    [3, 2],
    [8, 0],
  ])
  const compact = phoneCall()
  assert.deepEqual(
    sceneStatus([ask, answer(object)], asObject.components, phone.name, widgetInputs),
    scene([ask, answer(compact)]),
  )
  for (const count of [1, 4]) {
    const turns = (text: string) => [...Array.from({ length: count }, () => [ask, answer(text)]).flat(), ask]
    const before = context(turns(object), asObject, 4)
    const after = context(turns(compact), phoneWork, 4)
    assert.deepEqual(before.activatedLore, after.activatedLore)
    assert.ok(after.estimatedTokens < before.estimatedTokens)
    t.diagnostic(
      JSON.stringify({
        count,
        objects: {
          call: tokens(object),
          guide: tokens(guide),
          total: before.estimatedTokens,
        },
        tuples: {
          call: tokens(compact),
          guide: tokens(tupleGuide(phone.name, tuple)),
          total: after.estimatedTokens,
        },
      }),
    )
  }
})
