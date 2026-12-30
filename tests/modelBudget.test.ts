import { strict as assert } from 'node:assert'
import test from 'node:test'
import { routerInfo } from '../shared/models/catalogSource.ts'
import {
  cacheModels,
  costUsd,
  limits,
  modelInfo,
  priceLabel,
  requestBudget,
  usd,
} from '../shared/models/modelCatalog.ts'
import { selectModel, shareMemory } from '../shared/models/modelChoices.ts'
import { connectedSettings } from '../shared/models/modelRoutes.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'
import { Store } from '../server/storage/store.ts'
import { prefsSchema, settingsSchema } from '../server/storage/schema.ts'
import { generate, inspectModels } from '../server/models/providers.ts'
import type { ModelConfig } from '../shared/models/config.ts'
import { setStatusTurn } from '../server/chat/statusTurn.ts'
import { widgetInputs } from '../shared/widgets/widgetParser.ts'
import type { Bot } from '../shared/types.ts'

test('linking memory preserves both models’ independent budgets', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const s = connectedSettings(db.settings)
  s.chat.model = 'writer'
  s.memory = { ...s.chat, model: 'archivist', maxTokens: 1536 }
  s.memorySize = 4096
  s.separate = true
  const linked = shareMemory(s, true)
  linked.memorySize = 16384
  const split = shareMemory(linked, false)
  assert.equal(split.memorySize, 4096)
  assert.equal(split.memory.maxTokens, 1536)
  assert.equal(shareMemory(split, true).memorySize, 16384)
})

test('unified, independent and locally loaded context limits use the active route and output', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const s = connectedSettings(db.settings)
  const g = { ...s.chat, provider: 'google' as const, baseUrl: '', model: 'gemini-4-carbon', maxTokens: 8000 }
  const carbon = modelInfo(s, g)
  assert.deepEqual(limits(carbon, 8000), { maxOutput: 65536, maxInput: 1040576 })
  assert.equal(costUsd(carbon.rates, { input: 65536, output: 8000 }), 0.422144)
  assert.equal(
    modelInfo(s, { ...g, provider: 'vertex', baseUrl: vertexUrl('echo-example', 'us-central1') }).rates
      ?.input,
    4.4,
  )
  assert.equal(
    modelInfo(s, { ...g, provider: 'vertex', baseUrl: vertexUrl('echo-example', 'global') }).rates?.input,
    4,
  )
  assert.equal(modelInfo(s, { ...g, provider: 'custom' }).rates, undefined)
  const loose = { ...s, chat: g, contextSize: 1040576 }
  assert.equal(requestBudget(loose, 'chat', 16000).input, 1032576)
  assert.throws(() => requestBudget(loose, 'chat', 65537), /출력/)
  assert.equal(requestBudget(loose, 'memory').input, s.memorySize)
  assert.equal(
    limits(
      modelInfo(s, { ...g, model: 'other' }, { id: 'other', contextSize: 8192, info: { maxOutput: 2048 } }),
      1000,
    ).maxInput,
    8192,
  )
  assert.equal(
    limits(modelInfo(s, { ...g, provider: 'lmstudio' }, { id: g.model, contextSize: 8192 }), 1000).maxInput,
    7192,
  )
  assert.ok(
    settingsSchema.safeParse({ ...loose, chat: { ...g, maxTokens: 65536 }, contextSize: 983040 }).success,
  )
  assert.ok(prefsSchema.shape.maxTokens.safeParse(65536).success)
  assert.equal(
    modelInfo(s, { ...g, provider: 'openrouter', model: 'google/gemini-4-carbon' }).contextWindow,
    1048576,
  )
})

test('the initial chat budget reserves 8,000 output tokens and respects shared context limits', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const settings = connectedSettings(db.settings)
  const connectionId = settings.chat.connectionId!
  settings.modelCatalog = cacheModels(settings, {
    [connectionId]: {
      options: [
        { id: 'tiny', contextSize: 8192 },
        { id: 'small', contextSize: 16384 },
        { id: 'large', contextSize: 131072 },
      ],
    },
  })
  const tiny = selectModel(settings, 'chat', { connectionId, model: 'tiny' })
  assert.equal(tiny.chat.maxTokens, 7168)
  assert.equal(tiny.contextSize, 1024)
  assert.equal(tiny.memorySize, 1024)
  const small = selectModel(settings, 'chat', { connectionId, model: 'small' })
  assert.equal(small.chat.maxTokens, 8000)
  assert.equal(small.contextSize, 8384)
  assert.equal(requestBudget(small, 'memory').output, 8000)
  db.saveSettings(small)
  const reopened = connectedSettings(new Store(db.db).settings)
  const large = selectModel(reopened, 'chat', { connectionId, model: 'large' })
  assert.equal(large.contextSize, 100_000)
  assert.equal(large.memorySize, 8192)
  assert.equal(large.chat.maxTokens, 8000)
  assert.equal(requestBudget(large, 'chat', 40_000).input, 91072)
  assert.equal(requestBudget(large, 'chat', 3072, { connectionId, model: 'large', tokens: 6000 }).input, 6000)
})

test('typing a new model ID uses the default without saving budgets for partial IDs', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const settings = connectedSettings(db.settings)
  const connectionId = settings.chat.connectionId!
  db.saveSettings({ ...settings, chat: { ...settings.chat, model: 'writer' }, contextSize: 6000 })
  let draft = connectedSettings(db.settings)
  for (const model of ['o', 'ot', 'other']) {
    draft = selectModel(draft, 'chat', { connectionId, model }, 'typing')
  }
  db.saveSettings(draft)
  const reopened = connectedSettings(new Store(db.db).settings)
  assert.equal(reopened.contextSize, 100_000)
  assert.deepEqual([...new Set(reopened.modelBudgets?.map((item) => item.model))].sort(), ['other', 'writer'])
  assert.equal(selectModel(reopened, 'chat', { connectionId, model: 'writer' }, 'typing').contextSize, 6000)
})

test('per-connection budgets and sanitized catalog survive reopening, quick switches and unavailable lookups', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const s = connectedSettings(db.settings)
  const id = s.chat.connectionId!
  s.chat.model = 'writer'
  s.contextSize = 24000
  s.chat.maxTokens = 8192
  s.modelCatalog = cacheModels(s, {
    [id]: {
      options: [
        { id: 'writer', contextSize: 32768, name: 'omit this text' },
        { id: 'other', contextSize: 16384 },
      ],
    },
  })
  const second = selectModel(s, 'chat', { connectionId: id, model: 'other' })
  assert.equal(second.contextSize, 8192)
  db.saveSettings(
    settingsSchema.parse({ ...second, contextSize: 5000, chat: { ...second.chat, maxTokens: 2048 } }),
  )
  const reopened = connectedSettings(new Store(db.db).settings)
  assert.doesNotMatch(JSON.stringify(reopened.modelCatalog), /omit this text/)
  const original = selectModel(reopened, 'chat', { connectionId: id, model: 'writer' })
  assert.equal(original.chat.maxTokens, 8192)
  assert.equal(original.contextSize, 24000)
  assert.deepEqual(
    cacheModels(original, {})
      .map((x) => x.model)
      .sort(),
    ['other', 'writer'],
  )
  const next = selectModel(original, 'chat', { connectionId: id, model: 'other' })
  assert.equal(next.contextSize, 5000)
  assert.equal(next.chat.maxTokens, 2048)
})

test('rates distinguish unknown and zero, apply cache and reasoning once and prefer reported charges', () => {
  const info = routerInfo({
    context_length: 300000,
    top_provider: { context_length: 200000, max_completion_tokens: 120000 },
    pricing: { prompt: '0.000004', completion: '0.00002', input_cache_read: '0.0000002', overrides: [{}] },
  })
  assert.equal(info.contextWindow, 200000)
  assert.equal(info.maxOutput, 120000)
  assert.equal(info.rates?.variable, true)
  assert.equal(costUsd(info.rates, { input: 4000, cacheRead: 1000, output: 1000, reasoning: 800 }), 0.0322)
  assert.equal(costUsd({ input: 0, output: 0 }, { input: 40, output: 30 }), 0)
  assert.equal(costUsd({ input: 0 }, { input: 40, output: 30 }), undefined)
  assert.equal(costUsd(info.rates, { input: 4000 }), undefined)
  assert.equal(costUsd(undefined, { costUsd: 0.002 }), 0.002)
  assert.equal(routerInfo({ pricing: { prompt: '-1', completion: 'bad' } }).rates, undefined)
  assert.equal(usd(undefined), '미확인')
  assert.ok(priceLabel({ input: 0, output: 0, request: 0.04 }).includes('요청당 $0.04'))
})

test('a live dynamic OpenRouter price cannot be replaced with the bundled quote', async (t) => {
  const model = 'google/gemini-4-carbon'
  const config: ModelConfig = {
    provider: 'openrouter',
    apiKey: 'mock',
    baseUrl: '',
    model,
    maxTokens: 512,
    temperature: 1,
  }
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: [{ id: model, pricing: { prompt: '-1', completion: '-1' } }] }),
  )
  const [option] = await inspectModels(config)
  const info = modelInfo({}, config, option)
  assert.equal(costUsd(info.rates, { input: 20, output: 40 }), undefined)
  assert.equal(info.rates?.variable, true)
})

test('provider metadata and final charge use the HTTP response without retaining secrets', async (t) => {
  const config: ModelConfig = {
    apiKey: 'mock',
    model: 'writer',
    maxTokens: 1700,
    temperature: 1,
    provider: 'openrouter',
    baseUrl: '',
  }
  const packets = [
    Response.json({
      data: [
        {
          id: 'writer',
          context_length: 16384,
          top_provider: { max_completion_tokens: 4000 },
          pricing: { prompt: '0.000002', completion: '0.000007' },
        },
      ],
    }),
    Response.json({
      choices: [{ message: { content: 'ok' } }],
      usage: {
        prompt_tokens: 180,
        completion_tokens: 8,
        cost: 0.002,
        prompt_tokens_details: { cached_tokens: 10 },
      },
    }),
  ]
  t.mock.method(globalThis, 'fetch', async () => packets.shift()!)
  const [model] = await inspectModels(config)
  assert.equal(model.info?.maxOutput, 4000)
  assert.equal(model.info?.rates?.output, 7)
  let seen = false
  await generate(
    config,
    'test',
    [{ role: 'user', content: 'hi' }],
    () => {},
    undefined,
    undefined,
    (u) => {
      seen = true
      assert.equal(u.costUsd, 0.002)
      assert.equal(u.cacheRead, 10)
    },
  )
  assert.ok(seen)
})

test('the app writes the computed turn only into registered, static status fields', () => {
  const bot = { components: [{ name: 'Status' }] } as Bot
  const a = '<Status data=\'{"turn":1,"nested":{"turn":8},"code":"A1"}\' />'
  const b = setStatusTurn(bot, a, 2)
  assert.deepEqual(widgetInputs(b).props.get('data'), { turn: 2, nested: { turn: 8 }, code: 'A1' })
  const literal = '<Status data={{turn:1,code:"A1"}} />'
  assert.equal(setStatusTurn(bot, literal, 2), literal.replace('turn:1', 'turn:2'))
  const source = '지문 1\n~~~jsx\n' + a + '\n~~~\n~~~txt\n' + a + '\n~~~'
  assert.equal(setStatusTurn(bot, source, 2), source.replace(a, b))
  assert.equal(setStatusTurn({ ...bot, components: [] }, a, 3), a)
  assert.equal(setStatusTurn(bot, '<Status turn={foo()} />', 2), '<Status turn={foo()} />')
})
