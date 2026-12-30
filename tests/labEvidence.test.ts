import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { TokenReceipt } from '../shared/chat/tokenReceipt.ts'
import type { ModelConnection } from '../shared/types.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'

const google = { id: 'studio', name: 'Studio', provider: 'google' as const, baseUrl: '', apiKey: '' }
const vertex = {
  ...google,
  id: 'vertex',
  provider: 'vertex' as const,
  baseUrl: vertexUrl('example-project', 'global'),
}
const flex: TokenReceipt = {
  kind: 'chat',
  at: 1000,
  provider: 'google',
  connectionId: google.id,
  model: 'models/gemini-example',
  requestedTier: 'flex',
  serviceTier: 'flex',
  position: 1,
  maxTokens: 1024,
  estimatedInput: 20,
  usage: { input: 20, output: 10 },
}

function fixture(t: TestContext, connections: ModelConnection[] = [google]) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const first = connections[0]
  const chat = { ...store.settings.chat, ...first, connectionId: first.id, model: 'gemini-example' }
  store.saveSettings({ ...store.settings, connections, chat, memory: chat, separate: false })
  const bot = { ...seeds[0], greeting: '' }
  store.saveBot(bot)
  const { id } = store.start(bot)
  store.replaceAfter(id, 0, [
    { role: 'user', content: 'Question' },
    { role: 'assistant', content: 'Answer' },
  ])
  return { store, id }
}

test('Flex verification commits with the receipt and survives reopening, with first and latest use only', (t) => {
  const { store, id } = fixture(t)
  store.saveReceipt(id, flex)
  store.saveReceipt(id, { ...flex, kind: 'memory', at: 3000 })
  store.saveReceipt(id, { ...flex, kind: 'retry', at: 2000, model: 'gemini-example' })
  assert.throws(
    () =>
      store.transaction(() => {
        store.saveReceipt(id, { ...flex, at: 4000 })
        throw Error('rollback')
      }),
    /rollback/,
  )
  assert.deepEqual(new Store(store.db).labEvidence(), [
    {
      feature: 'flex',
      provider: 'google',
      connectionId: google.id,
      model: 'gemini-example',
      firstAt: 1000,
      lastAt: 3000,
    },
  ])
})

test('only successful matching Flex reports from a known official connection count', (t) => {
  const proxy = { ...google, id: 'proxy', provider: 'openai' as const, baseUrl: 'https://example.org/v1' }
  const { store, id } = fixture(t, [google, proxy, vertex])
  const invalid: Partial<TokenReceipt>[] = [
    { requestedTier: 'standard' },
    { requestedTier: undefined },
    { serviceTier: undefined },
    { serviceTier: 'standard' },
    { failed: true },
    { provider: 'openai' },
    { provider: 'openai', connectionId: proxy.id },
    { provider: 'vertex', connectionId: vertex.id },
    { connectionId: undefined },
    { connectionId: 'other' },
    { model: 'models/' },
    { at: -1 },
  ]
  for (const patch of invalid) store.saveReceipt(id, { ...flex, ...patch })
  assert.deepEqual(store.labEvidence(), [])
})

test('only global Vertex Interactions chat and retry with a measurable cache hit count', (t) => {
  const region = { ...vertex, id: 'region', baseUrl: vertexUrl('example-project', 'us-east1') }
  const { store, id } = fixture(t, [vertex, region, google])
  const optimized: TokenReceipt = {
    ...flex,
    provider: 'vertex',
    connectionId: vertex.id,
    model: 'publishers/google/models/gemini-4-carbon',
    requestedTier: undefined,
    serviceTier: undefined,
    cacheOptimization: 'interactions',
    usage: { input: 20, cacheRead: 1 },
  }
  const invalid: Partial<TokenReceipt>[] = [
    { kind: 'memory' },
    { failed: true },
    { cacheOptimization: undefined },
    { connectionId: region.id },
    { provider: 'google', connectionId: google.id },
    { usage: { input: 20, cacheRead: 0 } },
    { usage: { cacheRead: 20 } },
    { usage: { input: 20 } },
    { usage: { input: 20, cacheRead: 20, cacheWrite: 1 } },
    { usage: { input: 20, cacheRead: 1.5 } },
  ]
  for (const patch of invalid) store.saveReceipt(id, { ...optimized, ...patch })
  assert.deepEqual(store.labEvidence(), [])
  store.saveReceipt(id, optimized)
  store.saveReceipt(id, { ...optimized, kind: 'retry', model: 'gemini-4-carbon', at: 1200 })
  assert.deepEqual(store.labEvidence(), [
    {
      feature: 'cacheOptimization',
      connectionId: vertex.id,
      provider: 'vertex',
      model: 'gemini-4-carbon',
      firstAt: 1000,
      lastAt: 1200,
    },
  ])
})

test('connections and exact model IDs stay independent across refresh and cannot inherit a deleted route', (t) => {
  const other = { ...google, id: 'second' }
  const openai = { ...google, id: 'openai', provider: 'openai' as const }
  const router = { ...google, id: 'router', provider: 'openrouter' as const }
  const { store, id } = fixture(t, [google, other, openai, router])
  store.saveReceipt(id, flex)
  store.saveReceipt(id, { ...flex, connectionId: other.id, at: 1500 })
  store.saveReceipt(id, {
    ...flex,
    provider: 'openrouter',
    connectionId: router.id,
    model: 'google/gemini-example',
  })
  for (const model of ['gpt-example', 'gpt-example-2026-12-01'])
    store.saveReceipt(id, { ...flex, provider: 'openai', connectionId: openai.id, model })
  const before = store.labEvidence()
  assert.equal(before.length, 5)
  const current = store.settings.connections!
  store.saveSettings({
    ...store.settings,
    labs: { flex: false },
    modelCatalog: [],
    connections: current.map((item) => ({ ...item, name: 'renamed', apiKey: 'fixture' })),
  })
  assert.deepEqual(store.labEvidence(), before)
  const without = current.filter((item) => item.id !== other.id)
  store.saveSettings({ ...store.settings, connections: without })
  store.saveSettings({ ...store.settings, connections: current })
  assert.deepEqual(
    store.labEvidence(),
    before.filter((row) => row.connectionId !== other.id),
  )
  const changed = current.map((item) =>
    item.id === openai.id ? { ...item, baseUrl: 'https://example.org' } : item,
  )
  store.saveSettings({ ...store.settings, connections: changed })
  store.saveSettings({ ...store.settings, connections: current })
  const reopened = new Store(store.db)
  assert.deepEqual(
    reopened.labEvidence(),
    before.filter((row) => [google.id, router.id].includes(row.connectionId)),
  )
})

test('an upgrade reads local receipts once and skips unbound or replaced connection identities', (t) => {
  const { store, id } = fixture(t)
  store.saveReceipt(id, flex)
  store.saveReceipt(id, { ...flex, serviceTier: undefined, at: 1200 })
  store.saveReceipt(id, { ...flex, failed: true, at: 1500 })
  const unbound = store.start(seeds[0])
  store.saveReceipt(unbound.id, { ...flex, at: 2000, kind: 'memory' })
  store.db.prepare("UPDATE rooms SET prefs=json_remove(prefs,'$.models') WHERE id=?").run(unbound.id)
  const replaced = store.start(seeds[0])
  store.saveReceipt(replaced.id, { ...flex, at: 3000, kind: 'memory' })
  store.db
    .prepare("UPDATE rooms SET prefs=json_set(prefs,'$.models.binding','old-route') WHERE id=?")
    .run(replaced.id)
  const incomplete = store.start(seeds[0])
  store.saveReceipt(incomplete.id, { ...flex, at: 4000, kind: 'memory' })
  store.db
    .prepare(
      "UPDATE rooms SET prefs=json_remove(json_set(prefs,'$.models.separate',1),'$.models.memory') WHERE id=?",
    )
    .run(incomplete.id)
  store.db.exec('DROP TABLE lab_evidence')
  const upgraded = new Store(store.db)
  const expected = [
    {
      feature: 'flex',
      connectionId: google.id,
      provider: 'google',
      model: 'gemini-example',
      firstAt: 1000,
      lastAt: 1000,
    },
  ]
  assert.deepEqual(upgraded.labEvidence(), expected)
  assert.deepEqual(new Store(store.db).labEvidence(), expected)
})
