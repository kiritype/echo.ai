import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { Store } from '../server/storage/store.ts'
import { keyMask } from '../shared/types.ts'
import { defaultCostDisplay } from '../shared/models/costDisplay.ts'
import { selectModel } from '../shared/models/modelChoices.ts'
import { connectedSettings } from '../shared/models/modelRoutes.ts'

test('a paired phone can assign models and edit local connections without PC credentials or security controls', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [
      {
        name: 'test-session',
        enforce: 'pre',
        transform(code, id) {
          if (id.endsWith('/src/settings/security/Security.tsx'))
            return code + '\nexport { Security as TestSession }'
        },
      },
    ],
  })
  t.after(() => vite.close())
  const { TestSession } = await vite.ssrLoadModule('/src/settings/security/Security.tsx')
  const { SettingsPanel, changedSettings } = await vite.ssrLoadModule('/src/settings/SettingsPanel.tsx')
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const library = store.library()
  const s = library.settings
  s.connections = [
    {
      id: 'pc',
      name: '로컬',
      provider: 'lmstudio',
      baseUrl: library.defaults.lmstudio,
      apiKey: '',
    },
    {
      id: 'api',
      name: '외부',
      provider: 'openrouter',
      baseUrl: library.defaults.openrouter,
      apiKey: keyMask,
    },
    {
      id: 'keyed',
      name: '인증 로컬',
      provider: 'strata',
      baseUrl: library.defaults.strata,
      apiKey: keyMask,
    },
  ]
  s.chat = { ...s.chat, connectionId: 'pc', model: 'test-model' }
  s.memory = { ...s.chat }
  const render = (tab: string, initialProvider = '', remote = true) =>
    renderToStaticMarkup(
      createElement(
        TestSession.Provider,
        { value: { status: { remote } } },
        createElement(SettingsPanel, { library, tab, initialProvider }),
      ),
    )
  const models = render('models')
  assert.doesNotMatch(models, /ai-footer|자동 갱신 주기 \(턴\)|class="ai-cost |설정 가져오기·내보내기·복원/)
  assert.match(models, /href="\/#settings\/list".*전체 설정 목록/)
  const list = render('list')
  assert.match(list, /ai-listing/)
  assert.doesNotMatch(list, /ai-content|ai-footer/)
  assert.match(render('costs'), /class="ai-cost /)
  assert.match(render('memory'), /자동 갱신 주기 \(턴\)/)
  assert.match(render('transfer'), /내보내기.*가져오기.*기본값 복원/)
  const dirty = render('connections', 'google', false)
  assert.match(dirty, /class="ai-footer".*되돌리기.*전체 설정 저장/)
  assert.equal(changedSettings(s, structuredClone(s)), false)
  assert.equal(changedSettings(s, { ...s, interval: s.interval + 1 }), true)
  assert.equal(changedSettings(s, { ...s, chat: { ...s.chat, model: 'different' } }), true)
  assert.equal(changedSettings(s, { ...s, chat: { ...s.chat, disableReasoning: false } }), false)
  assert.equal(changedSettings(s, { ...s, memory: { ...s.memory, disableReasoning: true } }), true)
  assert.equal(
    changedSettings(s, { ...s, costDisplay: { ...defaultCostDisplay }, modelFavorites: [] }),
    false,
  )
  assert.equal(changedSettings(s, { ...s, costDisplay: { ...defaultCostDisplay, currency: 'USD' } }), true)
  assert.equal(changedSettings(s, { ...s, externalConsent: 'changed' }), true)
  const localSettings = connectedSettings(s)
  const second = selectModel(localSettings, 'chat', { connectionId: 'pc', model: 'other' })
  const restore = (draft: typeof second) =>
    selectModel(draft, 'chat', { connectionId: 'pc', model: 'test-model' })
  assert.equal(changedSettings(localSettings, restore(second)), false)
  assert.equal(changedSettings(localSettings, restore({ ...second, contextSize: 4096 })), true)
  assert.match(models, /대화 생성 모델 ID/)
  assert.match(models, /목록 조회/)
  assert.match(models, /test-model/)
  assert.match(render('prompts'), /플랫폼 프롬프트/)
  for (const paired of [true, false]) {
    const labs = render('labs', '', paired)
    assert.match(labs, /실험실/)
    assert.match(labs, /동명이인 구분/)
    assert.doesNotMatch(labs, /장면 일러스트|그림 생성 서비스|lab-illustrations/)
  }
  assert.doesNotMatch(render('security'), /보안 및 개인정보|value="security"|외부 접속/)
  const local = render('connections', 'lmstudio')
  assert.match(local, /type="url"/)
  assert.match(local, /연결 삭제/)
  assert.match(local, /<option value="custom"/)
  assert.doesNotMatch(local, /type="password"|<option value="openrouter"|키 지우기|보안 및 개인정보/)
  for (const provider of ['openrouter', 'strata']) {
    const protectedConnection = render('connections', provider)
    assert.match(protectedConnection, /목록 조회/)
    assert.doesNotMatch(protectedConnection, /type="password"|type="url"|연결 삭제|키 지우기|브라우저 승인/)
  }
  const desktop = render('connections', 'openrouter', false)
  assert.match(desktop, /type="password"/)
  assert.match(desktop, /키 지우기/)
  assert.match(desktop, /보안 및 개인정보/)
})
