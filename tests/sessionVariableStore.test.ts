import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { answerPreview } from '../server/storage/answerVersions.ts'
import type { Room } from '../shared/types.ts'
import type { SessionVariables, VariableResult } from '../shared/chat/sessionVariables.ts'

const defaults: SessionVariables = {
  variables: [
    { id: 'item', key: 'potion', label: '회복 물약', kind: 'integer', initial: 3, value: 3, min: 0 },
    { id: 'npc', key: 'affinity', label: '호감도', kind: 'integer', initial: 45, value: 45 },
  ],
  rules: [],
  links: [],
}
const gift: VariableResult = {
  changes: [
    { variableId: 'item', label: '회복 물약', before: 3, after: 2, reason: '전달' },
    { variableId: 'npc', label: '호감도', before: 45, after: 50, reason: '전달' },
  ],
  display: '남은 물약 2개',
}

function fixture(t: TestContext) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = { ...seeds[0], greeting: '' }
  store.saveBot(bot)
  const room = store.start(bot)
  store.savePrefs(room, room.title, { ...room.prefs, sessionVariables: defaults })
  const read = () => store.room(room.id)
  const give = () =>
    store.transaction(() => {
      store.replaceAfter(room.id, 0, [
        { role: 'user', content: '{{getvar::potion}}개 중 1개를 건넨다.' },
        { role: 'assistant', content: '물약을 받았다.' },
      ])
      store.saveVariableResult(room.id, defaults, gift, '3개 중 1개를 건넨다.')
    })
  const decline = () =>
    store.transaction(() => {
      const before = store.variableStart(read(), 1)!
      store.replaceAnswer(read(), { role: 'assistant', content: '거절했다.' }, {})
      store.saveVariableResult(room.id, before, { changes: [] }, '3개 중 1개를 건넨다.')
    })
  const version = (n: number) => answerPreview(store.db, room.id, read().messageIds![1], n).version
  const edit = (change: (config: SessionVariables) => void) => {
    const snapshot = read()
    const config = structuredClone(snapshot.prefs.sessionVariables!)
    change(config)
    store.savePrefs(snapshot, snapshot.title, { ...snapshot.prefs, sessionVariables: config })
  }
  return { store, bot, read, give, decline, version, edit }
}

const values = (room: Room) => room.prefs.sessionVariables!.variables.map((v) => v.value)

test('a stored answer keeps the original input, resolved input, values and display after restart', (t) => {
  const { store, read, give } = fixture(t)
  give()
  const room = new Store(store.db).room(read().id)
  const [input, answer] = room.messageIds!
  assert.deepEqual(values(room), [2, 50])
  assert.equal(room.messages[0].content, '{{getvar::potion}}개 중 1개를 건넨다.')
  assert.equal(room.variableInputs?.[input], '3개 중 1개를 건넨다.')
  assert.equal(room.chunks![0].summary, '3개 중 1개를 건넨다. → 물약을 받았다.')
  assert.deepEqual(room.variableResults?.[answer], gift)
  assert.deepEqual(store.variableStart(room, 1), defaults)
})

test('saving from a preview commits the chosen branch and keeps earlier results on their own pages', (t) => {
  const { store, read, give, decline, version, bot } = fixture(t)
  give()
  decline()
  const initial = read()
  const accept = version(1)
  const preview = store.previewSelection(initial, accept)
  const next = preview.prefs.sessionVariables!
  const used: VariableResult = { changes: [{ variableId: 'item', label: '회복 물약', before: 2, after: 1 }] }
  store.transaction(() => {
    store.selectAnswer(initial, accept)
    store.replaceAfter(initial.id, 2, [
      { role: 'user', content: '남은 {{getvar::potion}}개 중 하나를 사용한다.' },
      { role: 'assistant', content: '물약 하나가 남았다.' },
    ])
    store.saveVariableResult(initial.id, next, used, '남은 2개 중 하나를 사용한다.')
  })
  const saved = read()
  const [firstInput, firstAnswer, secondInput, secondAnswer] = saved.messageIds!
  assert.deepEqual(values(saved), [1, 50])
  assert.deepEqual(store.variableStart(saved, 3), next)
  const first = store.roomPage(saved.id, saved.updated, 0, 2)
  assert.deepEqual(first.variableInputs, { [firstInput]: '3개 중 1개를 건넨다.' })
  assert.deepEqual(first.variableResults, { [firstAnswer]: gift })
  const second = store.roomPage(saved.id, saved.updated, 2, 4)
  assert.deepEqual(second.variableInputs, { [secondInput]: '남은 2개 중 하나를 사용한다.' })
  assert.deepEqual(second.variableResults, { [secondAnswer]: used })
  assert.deepEqual(values(store.create(bot, saved, 2)), [2, 50])
  assert.deepEqual(values(store.deletePair(saved, secondInput, secondAnswer)), [2, 50])
})

test('each candidate uses the same starting values and a preview never commits the selection', (t) => {
  const { store, read, give, decline, version } = fixture(t)
  give()
  decline()
  const room = read()
  assert.deepEqual(values(room), [3, 45])
  assert.deepEqual(version(1).variableResult, gift)
  assert.deepEqual(version(2).variableResult, { changes: [] })
  assert.deepEqual(values(store.previewSelection(room, version(1))), [2, 50])
  assert.deepEqual(read(), room)
  for (const n of [1, 2, 1]) {
    store.selectAnswer(read(), version(n))
    assert.deepEqual(values(read()), n === 1 ? [2, 50] : [3, 45])
  }
})

test('manual history distinguishes creation, returning to the initial value and removal', (t) => {
  const { read, give, edit } = fixture(t)
  const actions = () =>
    read()
      .variableHistory?.at(-1)
      ?.changes.map((c) => c.action)
  assert.deepEqual(actions(), ['add', 'add'])
  give()
  edit((c) => {
    c.variables[0].value = c.variables[0].initial
  })
  assert.deepEqual(actions(), ['reset'])
  edit((c) => {
    c.variables.shift()
  })
  assert.deepEqual(actions(), ['delete'])
})

test('manual values are absolute, but renaming alone carries through the candidate value', (t) => {
  const { store, read, give, decline, version, edit } = fixture(t)
  give()
  edit((c) => {
    c.variables[0].label = '약'
    c.variables[1].value = 60
  })
  assert.deepEqual(read().variableHistory?.at(-1)?.changes, [
    { variableId: 'npc', label: '호감도', before: 50, after: 60 },
  ])
  assert.equal(read().variableHistory?.at(-1)?.position, 2)
  decline()
  assert.deepEqual(store.variableStart(read(), 1), defaults)
  assert.deepEqual(values(read()), [3, 60])
  assert.equal(read().prefs.sessionVariables!.variables[0].label, '약')
  store.selectAnswer(read(), version(1))
  assert.deepEqual(values(read()), [2, 60])
  assert.deepEqual(version(1).variableResult, gift)
  edit((c) => {
    c.variables = []
  })
  store.selectAnswer(read(), version(2))
  assert.deepEqual(values(read()), [])
  assert.deepEqual(version(1).variableResult, gift)
})

test('branches remap only the chosen results, original input and definitions at that answer', (t) => {
  const { store, bot, read, give, decline, version, edit } = fixture(t)
  give()
  decline()
  edit((c) => {
    c.variables[0].label = '변경'
    c.variables[1].value = 80
  })
  store.replaceAfter(read().id, 2, [
    { role: 'user', content: '계속' },
    { role: 'assistant', content: '다음' },
  ])
  const source = read()
  const branch = store.create(bot, source, 2)
  assert.deepEqual(branch.prefs.sessionVariables, defaults)
  assert.deepEqual(branch.variableHistory, source.variableHistory?.slice(0, 1))
  assert.deepEqual(branch.variableResults, { [branch.messageIds![1]]: { changes: [] } })
  const first = version(1)
  const alt = store.transaction(() => {
    const prefix = store.create(bot, source, 2, first)
    store.replaceAfter(prefix.id, 1, [{ role: 'assistant', content: first.content }])
    store.copyVariableAlternative(source, prefix.id, 1, first.id)
    return store.room(prefix.id)
  })
  assert.deepEqual(values(alt), [2, 50])
  assert.notEqual(alt.messageIds![1], source.messageIds![1])
  assert.deepEqual(alt.variableResults, { [alt.messageIds![1]]: gift })
  assert.deepEqual(alt.variableInputs, { [alt.messageIds![0]]: '3개 중 1개를 건넨다.' })
  assert.deepEqual(store.variableStart(alt, 1), defaults)
  assert.deepEqual(read(), source)
})

test('deleting the pair removes candidate effects and rebases subsequent corrections in order', (t) => {
  const { store, read, give, decline, version, edit } = fixture(t)
  give()
  decline()
  store.selectAnswer(read(), version(1))
  edit((c) => {
    c.variables[1].value = 58
  })
  edit((c) => {
    c.variables[1].value = 57
  })
  const room = read()
  const [input, answer] = room.messageIds!
  const after = store.deletePair(room, input, answer)
  assert.deepEqual(values(after), [3, 57])
  assert.deepEqual(
    after.variableHistory?.map((h) => h.position),
    [0, 0, 0],
  )
  assert.equal(after.variableInputs, undefined)
  assert.equal(after.variableResults, undefined)
})

test('editing text does not recalculate events or replace edited inputs with old expansions', (t) => {
  const { store, read, give } = fixture(t)
  give()
  const { id, messageIds } = read()
  store.replaceAfter(id, 1, [{ role: 'assistant', content: '수정한 답변' }])
  assert.deepEqual(read().variableInputs, { [messageIds![0]]: '3개 중 1개를 건넨다.' })
  store.replaceAfter(id, 0, [{ role: 'user', content: '수정한 입력' }, read().messages[1]])
  const room = read()
  assert.equal(room.variableInputs, undefined)
  assert.deepEqual(room.variableResults, { [messageIds![1]]: gift })
  assert.deepEqual(values(room), [2, 50])
  assert.equal(room.chunks![0].summary, '수정한 입력 → 수정한 답변')
})

test('a stale job cannot overwrite newer values, and an old client omitting variables preserves state', (t) => {
  const { store, read, give, edit } = fixture(t)
  const stale = read()
  edit((c) => {
    c.variables[0].value = 8
  })
  const corrected = read()
  assert.throws(() => store.savePrefs(stale, stale.title, stale.prefs))
  assert.throws(give)
  assert.deepEqual(read(), corrected)
  const legacy = { ...corrected.prefs }
  delete legacy.sessionVariables
  store.savePrefs(corrected, '제목 변경', legacy)
  assert.deepEqual(read().prefs.sessionVariables, corrected.prefs.sessionVariables)
  assert.deepEqual(read().variableHistory, corrected.variableHistory)
})

test('duplicate results, failed jobs and cancelled pending selections are atomic', (t) => {
  const { store, read, give, decline, version } = fixture(t)
  give()
  decline()
  const saved = read()
  assert.throws(() => store.saveVariableResult(saved.id, defaults, gift))
  assert.throws(
    () =>
      store.transaction(() => {
        store.selectAnswer(saved, version(1))
        const selected = read()
        store.replaceAfter(saved.id, 2, [
          { role: 'user', content: '추가' },
          { role: 'assistant', content: '답변' },
        ])
        store.saveVariableResult(saved.id, selected.prefs.sessionVariables!, { changes: [] })
        throw new Error('cancelled')
      }),
    /cancelled/,
  )
  assert.deepEqual(read(), saved)
})

test('old pairs and disabled turns are never assigned new definitions retroactively', (t) => {
  const { store, read, bot } = fixture(t)
  const fresh = store.start(bot)
  const pair = [
    { role: 'user' as const, content: '질문' },
    { role: 'assistant' as const, content: '답변' },
  ]
  store.replaceAfter(fresh.id, 0, pair)
  const first = store.room(fresh.id)
  store.savePrefs(first, first.title, { ...first.prefs, sessionVariables: defaults })
  const configured = store.room(fresh.id)
  assert.equal(store.variableStart(configured, 1), undefined)
  const old = store.create(bot, configured, 2)
  assert.equal(old.prefs.sessionVariables, undefined)
  assert.equal(old.variableHistory, undefined)
  store.replaceAfter(fresh.id, 2, pair)
  const second = store.room(fresh.id)
  assert.equal(store.variableStart(second, 3), undefined)
  assert.deepEqual(store.create(bot, second, 4).prefs.sessionVariables, defaults)
  assert.deepEqual(read().prefs.sessionVariables, defaults)
})

test('retry while paused restores the start, and enabling again keeps the original starting point', (t) => {
  const { store, read, give, version, bot } = fixture(t)
  const toggle = (active: boolean) => {
    const room = read()
    store.savePrefs(room, room.title, { ...room.prefs, labs: { sessionVariables: active } })
  }
  toggle(true)
  give()
  assert.deepEqual(values(read()), [2, 50])
  toggle(false)
  store.replaceAnswer(read(), { role: 'assistant', content: '일시 정지 중 답변' }, {})
  assert.deepEqual(values(read()), [3, 45])
  assert.equal(read().variableResults, undefined)
  const paused = read()
  assert.deepEqual(paused.variableInputs, { [paused.messageIds![0]]: '3개 중 1개를 건넨다.' })
  const fork = store.create(bot, paused, 2)
  assert.deepEqual(fork.variableInputs, { [fork.messageIds![0]]: '3개 중 1개를 건넨다.' })
  assert.deepEqual(values(fork), [3, 45])
  store.selectAnswer(read(), version(1))
  assert.deepEqual(values(read()), [2, 50])
  store.selectAnswer(read(), version(2))
  assert.deepEqual(values(read()), [3, 45])
  toggle(true)
  const before = store.variableStart(read(), 1)
  assert.deepEqual(before, defaults)
  store.transaction(() => {
    store.replaceAnswer(read(), { role: 'assistant', content: '물약을 받았다.' }, {})
    store.saveVariableResult(read().id, before, gift, '3개 중 1개를 건넨다.')
  })
  assert.deepEqual(values(read()), [2, 50])
  assert.deepEqual(version(3).variableResult, gift)
})
