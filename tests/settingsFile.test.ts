import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mobileSettingsAllowed } from '../server/models/connections.ts'
import { prefsSchema, settingsSchema } from '../server/storage/schema.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { chatDefaults, defaultRecall, memoryDefaults, readingDefaults } from '../shared/defaults.ts'
import { connectedSettings } from '../shared/models/modelRoutes.ts'
import {
  generationIssue,
  globalPatch,
  globalValues,
  parseSettingsFile,
  roomPatch,
  roomValues,
  selectValues,
  writeSettingsFile,
} from '../src/settings/settingsFile.ts'

function fixture(t: TestContext) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const settings = connectedSettings(store.settings)
  settings.chat = { ...settings.chat, model: 'example-writer' }
  const bot = { ...seeds[0], roomDefaults: { loreBudget: 7200, summaryGuide: 'sample-private-guide' } }
  store.saveBot(bot)
  const room = store.start(bot)
  return { store, settings, room, bot }
}

test('saving from another section rechecks input, output and temperature for both models', (t) => {
  const { settings } = fixture(t)
  assert.equal(generationIssue(settings), undefined)
  assert.ok(generationIssue({ ...settings, memorySize: 0 }))
  assert.ok(generationIssue({ ...settings, chat: { ...settings.chat, maxTokens: NaN } }))
  assert.ok(generationIssue({ ...settings, memory: { ...settings.memory, temperature: 2.01 } }))
})

test('settings files contain only the selected portable fields even with personal content and secrets in the draft', (t) => {
  const { settings, room, bot } = fixture(t)
  settings.chat.apiKey = 'dummy-secret'
  settings.externalConsent = 'dummy-consent'
  settings.persona = 'sample-private-persona'
  const global = globalValues(settings)
  assert.equal(global.memoryMaxTokens, undefined)
  const json = writeSettingsFile('global', selectValues(global, ['temperature', 'interval']))
  assert.deepEqual(JSON.parse(json), {
    format: 'echo.ai/settings',
    version: 1,
    scope: 'global',
    values: { temperature: chatDefaults.temperature, interval: memoryDefaults.interval },
  })
  const prefs = {
    ...room.prefs,
    persona: settings.persona,
    externalImages: true,
    searchChat: true,
    guidance: 'sample-private-guidance',
    speakerFormat: '<<NPC>>',
    inputLimit: { connectionId: settings.chat.connectionId!, model: settings.chat.model, tokens: 12345 },
  }
  const full = writeSettingsFile('room', roomValues(settings, prefs, bot.roomDefaults))
  assert.doesNotMatch(
    full + writeSettingsFile('global', global),
    /dummy-|sample-private|example-writer|external|apiKey|baseUrl|connection|persona|searchChat|guest|notes|noImpersonation|loreVariables|Prompt|avatars?/i,
  )
  const values = parseSettingsFile('room', full)
  assert.equal(values.inputLimit, 12345)
  assert.equal(values.speakerFormat, '<<NPC>>')
  const other = { ...settings, chat: { ...settings.chat, connectionId: 'other-device', model: 'other' } }
  assert.deepEqual(roomPatch(other, room.prefs, selectValues(values, ['inputLimit'])), {
    inputLimit: { connectionId: 'other-device', model: 'other', tokens: 12345 },
  })
  assert.equal(roomValues(other, prefs, bot.roomDefaults).inputLimit, undefined)
})

test('strict format rejects wrong scope, future versions, hidden fields, and invalid values as a whole', () => {
  const json = writeSettingsFile('room', { fontSize: 17 })
  const file = JSON.parse(json)
  assert.deepEqual(parseSettingsFile('room', '\uFEFF' + json), { fontSize: 17 })
  assert.throws(() => parseSettingsFile('room', '{'), /JSON/)
  assert.throws(() => parseSettingsFile('room', ' '.repeat(65537)), /64KB/)
  assert.throws(() => parseSettingsFile('global', json), /전체/)
  assert.throws(() => parseSettingsFile('room', JSON.stringify({ ...file, version: 2 })), /버전/)
  assert.throws(() => parseSettingsFile('room', JSON.stringify({ ...file, extra: 1 })))
  assert.throws(() => writeSettingsFile('global', {}))
  assert.throws(() => writeSettingsFile('room', { inputLimit: undefined }))
  assert.throws(() => writeSettingsFile('global', { temperature: Number.NaN }))
  assert.throws(() => writeSettingsFile('global', { exchangeRate: 10.055 }))
  assert.throws(() => parseSettingsFile('room', json.replace('"fontSize"', '"__proto__":{},"fontSize"')))
  for (const invalid of [
    { apiKey: 'x' },
    { connections: [] },
    { externalConsent: 'x' },
    { searchChat: true },
    { externalImages: true },
    { noImpersonation: false },
    { persona: 'x' },
    { guestCharacters: [] },
    { inputLimit: { tokens: 2000 } },
    { memoryInterval: -1 },
    { historyTurns: '3' },
    { recallLimit: 13 },
    { textColor: 'url(x)' },
    { speakerFormat: 'not a template' },
    { temperature: 0.001 },
    { contextSize: 10000 },
    { summaryLength: 301 },
    { maxTokens: 127 },
  ])
    assert.throws(() =>
      parseSettingsFile('room', JSON.stringify({ ...file, values: { ...file.values, ...invalid } })),
    )
})

test('a room file round-trips explicit zero, false, and theme overrides without moving the source cast or instructions', (t) => {
  const { store, settings, room, bot } = fixture(t)
  const source = {
    ...room.prefs,
    guidance: 'source guidance',
    externalImages: true,
    searchChat: true,
    memoryInterval: 0,
    recall: { enabled: false, limit: 9, budget: 1536 },
    historyTurns: 0,
    chunkTurns: 5,
    sensitivity: 0,
    searchMode: 'keyword' as const,
    summaryLength: 500,
    textColors: { thought: '#919191' },
    dialogue: false,
    speakerFormat: '',
    fontFamily: 'serif' as const,
    paragraphSpacing: 1.4,
    lineHeight: 2.05,
    guestCharacters: [{ ...bot.characters[0], speakerAliases: ['source alias'] }],
  }
  const target = {
    ...store.start(bot).prefs,
    guidance: 'destination guidance',
    externalImages: false,
    guestCharacters: [bot.characters[1]],
    searchChat: false,
    textColors: { text: '#112233' },
    speakerFormat: '<<NPC>>',
    memoryInterval: 2,
  }
  const file = writeSettingsFile('room', roomValues(settings, source, bot.roomDefaults))
  assert.doesNotMatch(file, /source alias|source guidance/)
  const values = parseSettingsFile('room', file)
  const next = { ...target, ...roomPatch(settings, target, values) }
  assert.deepEqual(roomValues(settings, prefsSchema.parse(next), bot.roomDefaults), values)
  assert.equal(next.guestCharacters, target.guestCharacters)
  assert.equal(next.guidance, target.guidance)
  assert.equal(next.externalImages, false)
  assert.equal(next.searchChat, false)
  assert.equal(next.memoryInterval, 0)
  assert.equal(next.speakerFormat, '')
})

test('model limits are checked on the merged selection before any edit, including shared memory and router budgets', (t) => {
  const { settings, room } = fixture(t)
  settings.contextSize = 4000
  settings.memorySize = 4500
  settings.chat.maxTokens = 2000
  settings.modelCatalog = [
    {
      connectionId: settings.chat.connectionId!,
      model: settings.chat.model,
      info: { contextWindow: 8192, maxOutput: 4096 },
    },
  ]
  const original = structuredClone(settings)
  assert.throws(() => globalPatch(settings, { memoryMaxTokens: 2048 }), /공유/)
  assert.throws(() => globalPatch(settings, { temperature: 0, maxTokens: 4097 }), /총 출력/)
  assert.throws(() => globalPatch(settings, { maxTokens: 4000 }), /기억 입력/)
  assert.throws(() => globalPatch(settings, { contextSize: 6193 }), /대화 입력/)
  assert.throws(() => globalPatch(settings, globalValues(settings, true)), /총 출력/)
  assert.deepEqual(settings, original)
  assert.equal(globalPatch(settings, { maxTokens: 4000, memorySize: 4096 }).chat?.maxTokens, 4000)
  assert.throws(
    () => roomPatch(settings, room.prefs, { fontSize: 16, maxTokens: 4000, inputLimit: 5000 }),
    /방 입력/,
  )
  const router = {
    ...settings,
    chat: { ...settings.chat, provider: 'openrouter' as const, routerReasoning: 1500 },
  }
  assert.throws(() => globalPatch(router, { maxTokens: 1500 }), /추론 예산/)
  assert.throws(() => roomPatch(router, room.prefs, { maxTokens: 1500 }), /추론 예산/)
  assert.equal(room.prefs.fontSize, readingDefaults.fontSize)
})

test('global selective import and reset preserve other fields, credential restrictions, and saved choices on reopen', (t) => {
  const { store } = fixture(t)
  store.saveSettings({
    ...store.settings,
    separate: true,
    chat: { ...store.settings.chat, model: 'writer', apiKey: 'dummy-key', maxTokens: 512 },
    memory: { ...store.settings.memory, model: 'other', maxTokens: 256 },
    costDisplay: { currency: 'USD', extraPercent: 3, exchangeRate: 1370 },
  })
  const s = connectedSettings(store.library().settings)
  const original = structuredClone(s)
  const values = parseSettingsFile(
    'global',
    writeSettingsFile('global', { interval: 6, temperature: 0, currency: 'KRW', namesakes: true }),
  )
  const preview = globalPatch(s, selectValues(values, ['interval', 'temperature', 'currency']))
  assert.deepEqual(s, original)
  assert.equal(store.settings.interval, memoryDefaults.interval)
  const next = { ...s, ...preview }
  const reset = globalPatch(next, selectValues(globalValues(next, true), ['maxTokens', 'memoryTemperature']))
  const draft = { ...next, ...reset }
  const save = settingsSchema.parse({
    ...draft,
    chat: { ...draft.chat, apiKey: '' },
    memory: { ...draft.memory, apiKey: '' },
  })
  assert.ok(mobileSettingsAllowed(save, store.settings))
  assert.equal(mobileSettingsAllowed({ ...save, connections: [] }, store.settings), false)
  store.saveSettings(save)
  assert.equal(store.settings.chat.apiKey, 'dummy-key')
  const reopened = new Store(store.db).settings
  assert.equal(reopened.interval, 6)
  assert.equal(reopened.chat.model, 'writer')
  assert.equal(reopened.chat.temperature, 0)
  assert.equal(reopened.chat.maxTokens, chatDefaults.output)
  assert.equal(reopened.memory.maxTokens, 256)
  assert.equal(reopened.memory.temperature, memoryDefaults.temperature)
  assert.deepEqual(reopened.costDisplay, { currency: 'KRW', extraPercent: 3, exchangeRate: 1370 })
  assert.equal(reopened.labs?.namesakes, false)
})

test('room reset uses new-room defaults, removes only selected overrides and leaves other rooms, history and work intact', (t) => {
  const { store, settings, bot, room } = fixture(t)
  settings.chat.maxTokens = 5000
  settings.chat.temperature = 0.3
  store.saveSettings(settings)
  const other = store.start(bot)
  const originalBot = store.bot(bot.id)
  const old = {
    ...room.prefs,
    inputLimit: { connectionId: settings.chat.connectionId!, model: settings.chat.model, tokens: 3025 },
    memoryInterval: 0,
    maxTokens: 2048,
    temperature: 0.9,
    historyTurns: 10,
    loreBudget: 800,
    fontSize: 20,
    textColors: { text: '#123456', dialogue: '#112233' },
    speakerFormat: '',
    recall: { enabled: false, limit: 12, budget: 800 },
    persona: 'keep',
    externalImages: false,
  }
  store.savePrefs(room, room.title, old)
  const current = store.room(room.id)
  const reset = roomValues(settings, old, bot.roomDefaults, true)
  assert.deepEqual(reset, roomValues(settings, other.prefs, bot.roomDefaults))
  const selected = selectValues(reset, [
    'memoryInterval',
    'inputLimit',
    'maxTokens',
    'loreBudget',
    'historyTurns',
    'recallLimit',
    'textColor',
    'speakerFormat',
  ])
  const patch = roomPatch(settings, old, selected)
  assert.deepEqual(store.room(room.id), current)
  assert.equal(old.memoryInterval, 0)
  const prefs = prefsSchema.parse({ ...old, ...patch })
  store.savePrefs(current, current.title, prefs)
  const reopened = new Store(store.db)
  const saved = reopened.room(room.id)
  assert.equal(saved.prefs.memoryInterval, undefined)
  assert.equal(saved.prefs.inputLimit, undefined)
  assert.equal(saved.prefs.speakerFormat, undefined)
  assert.equal(saved.prefs.maxTokens, 5000)
  assert.equal(saved.prefs.loreBudget, 7200)
  assert.equal(saved.prefs.summaryGuide, old.summaryGuide)
  assert.equal(saved.prefs.fontSize, 20)
  assert.equal(saved.prefs.temperature, 0.9)
  assert.equal(saved.prefs.persona, 'keep')
  assert.equal(saved.prefs.externalImages, false)
  assert.deepEqual(saved.prefs.textColors, { dialogue: '#112233' })
  assert.deepEqual(saved.prefs.recall, { enabled: false, limit: defaultRecall.limit, budget: 800 })
  assert.deepEqual(saved.memory, current.memory)
  assert.deepEqual(saved.messages, current.messages)
  assert.deepEqual(reopened.room(other.id), other)
  assert.deepEqual(reopened.bot(bot.id), originalBot)
})
