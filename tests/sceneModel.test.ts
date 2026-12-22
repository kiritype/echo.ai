import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  defaultIllustration,
  defaultPromptModel,
  usesSceneModel,
  type ScenePromptModel,
} from '../labs/illustrations/config.ts'
import { sceneDraft, sceneExcerpt } from '../labs/illustrations/excerpt.ts'
import { resolveSceneModel, sceneConsentScope } from '../labs/illustrations/model.ts'
import { illustrationConfigSchema } from '../labs/illustrations/schema.ts'
import { consentScope } from '../shared/models/modelRoutes.ts'
import { cacheModels } from '../shared/models/modelCatalog.ts'
import { defaultPrompts, type ModelConfig, type ModelConnection, type Settings } from '../shared/types.ts'

test('a scene draft removes full widgets and code before applying the editor limit', () => {
  const widget = `<Status\n data='{"note":"hidden ${'x'.repeat(2400)}"}'\n/>`
  const answer =
    '등대 앞에서\n' + widget + '\n```txt\nprivate\n```\n![image](https://example.invalid/a)\n배가 떠났다.'
  const draft = sceneDraft(answer)
  assert.match(draft, /^등대 앞에서\s+배가 떠났다\.$/)
  assert.doesNotMatch(draft, /Status|hidden|private|image|example/)
  assert.equal(sceneExcerpt(draft), sceneExcerpt(answer))
  assert.equal(sceneDraft(widget), '')
  assert.equal(sceneExcerpt(answer.slice(0, 2000)), '등대 앞에서')
})

test('scene drafts preserve short tags and both ends of a long answer without breaking emoji', () => {
  const tags = 'harbor,  soft lighting, (silver hair:1.2)'
  assert.equal(sceneDraft(tags), tags)
  assert.equal(sceneDraft('a'.repeat(2000)), 'a'.repeat(2000))
  for (const start of ['첫 장면', '첫 장면!']) {
    const draft = sceneDraft(start + '🌊'.repeat(2000) + '마지막 장면')
    assert.ok(draft.length <= 2000)
    assert.match(draft, /^첫 장면!?🌊+ … 🌊+마지막 장면$/u)
  }
})

const local: ModelConnection = {
  id: 'local',
  name: '로컬',
  provider: 'lmstudio',
  baseUrl: 'http://127.0.0.1:1234/v1',
  apiKey: '',
}
const remote: ModelConnection = {
  id: 'remote',
  name: '모의 서버',
  provider: 'openrouter',
  baseUrl: 'https://example.org/v1',
  apiKey: 'test-value',
}
function assign(c: ModelConnection, model: string): ModelConfig {
  return {
    connectionId: c.id,
    provider: c.provider,
    baseUrl: c.baseUrl,
    apiKey: c.apiKey,
    model,
    maxTokens: 8192,
    temperature: 0.8,
  }
}
function settings(patch: Partial<ScenePromptModel>): Settings {
  return {
    ...defaultPrompts,
    userName: '여행자',
    persona: '',
    chat: assign(local, 'story'),
    memory: assign(remote, 'dialog'),
    connections: [local, remote],
    separate: true,
    interval: 1,
    contextSize: 10000,
    memorySize: 8000,
    illustration: { ...defaultIllustration, promptModel: { ...defaultPromptModel, ...patch } },
  }
}

test('legacy integrated mode does not call another model, separate prompts keep independent limits', () => {
  const s = settings({})
  assert.equal(resolveSceneModel(s), undefined)
  assert.equal(usesSceneModel(s.illustration), false)
  s.illustration = { ...defaultIllustration }
  assert.equal(resolveSceneModel(s), undefined)
  assert.deepEqual(illustrationConfigSchema.parse(s.illustration), s.illustration)
  const target = settings({ source: 'custom', connectionId: 'local', model: 'painter', maxOutput: 80 })
  assert.equal(usesSceneModel(target.illustration), true)
  const model = resolveSceneModel(target)!
  assert.equal(model.model, 'painter')
  assert.equal(model.maxTokens, 80)
  assert.equal(model.disableReasoning, true)
  assert.equal(target.chat.maxTokens, 8192)
  assert.equal(target.memory.maxTokens, 8192)
  assert.equal(sceneConsentScope(target), '')
  target.connections = [remote]
  assert.throws(() => resolveSceneModel(target), /연결과 모델/)
  delete target.connections
  target.illustration!.promptModel!.connectionId = 'legacy-chat'
  assert.throws(() => resolveSceneModel(target), /연결과 모델/)
})

test('a large model list keeps pricing and limits for the selected scene model', () => {
  const s = settings({ source: 'custom', connectionId: 'local', model: 'painter' })
  s.modelCatalog = Array.from({ length: 3000 }, (_, i) => ({
    connectionId: 'local',
    model: 'other-' + i,
    info: { maxOutput: 999 },
  }))
  const selected = { connectionId: 'local', model: 'painter', info: { maxOutput: 100 } }
  s.modelCatalog.push(selected)
  s.modelCatalog = cacheModels(s, {})
  assert.equal(s.modelCatalog.length, 3000)
  assert.deepEqual(s.modelCatalog[0], selected)
  assert.throws(() => resolveSceneModel(s), /한도/)
})

test('scene approval covers only the selected role, connection, endpoint, and model and never its key', () => {
  const s = settings({ source: 'memory' })
  s.externalConsent = consentScope(s)
  const prompt = s.illustration!.promptModel!
  assert.throws(() => resolveSceneModel(s), /외부 전송/)
  prompt.consent = sceneConsentScope(s)
  assert.ok(!prompt.consent.includes(remote.apiKey))
  const route = resolveSceneModel(s)!
  assert.equal(route.apiKey, remote.apiKey)
  assert.equal(route.model, 'dialog')
  assert.equal(route.maxTokens, 150)
  s.memory = { ...s.memory, model: 'new' }
  assert.throws(() => resolveSceneModel(s), /외부 전송/)
  Object.assign(prompt, { source: 'custom', connectionId: remote.id, model: 'dialog' })
  assert.throws(() => resolveSceneModel(s), /외부 전송/)
  prompt.consent = sceneConsentScope(s)
  s.connections = [{ ...remote, apiKey: '' }]
  assert.throws(() => resolveSceneModel(s), /인증 정보/)
  s.connections = [{ ...remote, baseUrl: 'https://example.net/v1' }]
  assert.throws(() => resolveSceneModel(s), /외부 전송/)
  s.connections = [remote]
  prompt.model = 'elsewhere'
  assert.throws(() => resolveSceneModel(s), /외부 전송/)
})

test('the memory route follows a shared chat model and uses supported low effort levels', () => {
  const s = settings({ source: 'memory' })
  s.separate = false
  assert.equal(resolveSceneModel(s)?.model, 'story')
  s.separate = true
  const prompt = s.illustration!.promptModel!
  s.modelCatalog = [
    { connectionId: remote.id, model: 'dialog', info: { routerOptions: ['provider', 'low', 'high', 'off'] } },
  ]
  prompt.consent = sceneConsentScope(s)
  assert.equal(resolveSceneModel(s)?.routerReasoning, 'off')
  s.modelCatalog[0].info = { routerOptions: ['provider', 'minimal', 'low'] }
  assert.equal(resolveSceneModel(s)?.routerReasoning, 'minimal')
  s.modelCatalog[0].info = { maxOutput: 120 }
  assert.throws(() => resolveSceneModel(s), /한도/)
})

test('scene settings reject invalid limits, direct credentials and incomplete model references', () => {
  const valid = {
    ...defaultIllustration,
    promptModel: defaultPromptModel,
    minTurns: 20,
    rememberAppearance: true,
  }
  assert.deepEqual(illustrationConfigSchema.parse(valid), valid)
  for (const minTurns of [0, 1.5, 21])
    assert.ok(!illustrationConfigSchema.safeParse({ ...valid, minTurns }).success)
  for (const bad of [
    { maxInput: 249 },
    { maxInput: 2001 },
    { maxOutput: 63 },
    { maxOutput: 513 },
    { apiKey: 'forbidden' },
    { baseUrl: 'http://localhost' },
    { source: 'custom' },
    { model: '  ' },
  ])
    assert.ok(
      !illustrationConfigSchema.safeParse({ ...valid, promptModel: { ...defaultPromptModel, ...bad } })
        .success,
    )
})
