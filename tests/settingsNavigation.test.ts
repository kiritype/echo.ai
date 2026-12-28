import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('settings navigation groups defaults, shared settings and app settings on desktop and mobile', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { SettingsNavigation, isSettingsTab } = await vite.ssrLoadModule(
    '/src/settings/SettingsNavigation.tsx',
  )
  const render = (tab: string, extra = {}) =>
    renderToStaticMarkup(
      createElement(SettingsNavigation, {
        tab,
        go: () => {},
        busy: false,
        demo: false,
        ...extra,
      }),
    ).replace(/<svg.*?<\/svg>/g, '')
  const destinations = {
    models: '모델 배정',
    connections: '연결·카탈로그·가격',
    costs: '비용 표시',
    prompts: '기본 프롬프트',
    memory: '기억 갱신',
    program: '프로그램 설정',
    security: '보안 및 개인정보',
    labs: '실험실',
    transfer: '설정 이전',
  }
  const html = render('prompts')
  assert.deepEqual(
    Array.from(html.matchAll(/<a href="\/#settings\/(\w+)"[^>]*>([^<]+)<\/a>/g), (m) => [m[1], m[2]]),
    Object.entries(destinations),
  )
  assert.match(html, /aria-label="새 채팅 기본값">.*모델 배정<\/a><\/div>/)
  assert.match(
    html,
    /aria-label="공통 설정">.*연결·카탈로그·가격.*비용 표시.*기본 프롬프트.*기억 갱신<\/a><\/div>/,
  )
  assert.match(html, /aria-label="앱 설정">.*실험실.*설정 이전<\/a><\/div>/)
  assert.doesNotMatch(render('list'), /aria-current/)
  for (const [id, label] of Object.entries(destinations)) {
    assert.equal(isSettingsTab(id), true)
    const page = render(id)
    assert.equal(page.match(/aria-current="page"/g)?.length, 1)
    assert.ok(page.includes('aria-current="page">' + label + '</a>'))
  }
  for (const id of ['personas', 'notes', 'preview', 'jobs', 'actors', 'gallery', 'toString'])
    assert.equal(isSettingsTab(id), false)

  const demo = render('models', { demo: true })
  assert.match(demo, /<button[^>]*disabled="">보안 및 개인정보<\/button>/)
  assert.doesNotMatch(demo, /href="\/#settings\/security"/)
  assert.doesNotMatch(render('models', { remote: true }), /security|보안 및 개인정보/)
  const saving = render('models', { busy: true })
  assert.equal(saving.match(/<button[^>]*disabled/g)?.length, Object.keys(destinations).length)
  assert.doesNotMatch(saving, /<a href=/)

  const { resolveHash } = await vite.ssrLoadModule('/src/app/Navigation.tsx')
  const { rememberSettingsTab, settingsScroll, rememberSettingsScroll } = await vite.ssrLoadModule(
    '/src/settings/SettingsNavigation.tsx',
  )
  const values = new Map<string, string>()
  const storage = {
    setItem: (key: string, value: string) => values.set(key, value),
    getItem: (key: string) => values.get(key) ?? null,
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: storage, matchMedia: () => ({ matches: true }) },
  })
  t.after(() => Reflect.deleteProperty(globalThis, 'window'))
  assert.deepEqual(resolveHash('#settings'), { path: 'settings/list' })
  rememberSettingsTab('prompts')
  rememberSettingsScroll('prompts', 316)
  assert.deepEqual(resolveHash('#settings'), { path: 'settings/prompts' })
  assert.equal(settingsScroll('prompts'), 316)
  assert.equal(settingsScroll('models'), 0)
  for (const path of ['list', 'models/memory-output', 'connections/google', ...Object.keys(destinations)])
    assert.deepEqual(resolveHash('#settings/' + path), {
      path: 'settings/' + path,
    })
  assert.deepEqual([...values.values()], ['prompts', '316'])
  storage.getItem = () => 'toString'
  assert.deepEqual(resolveHash('#settings'), { path: 'settings/list' })
  assert.equal(settingsScroll('prompts'), 0)
  storage.getItem = () => {
    throw Error('storage disabled')
  }
  assert.deepEqual(resolveHash('#settings'), { path: 'settings/list' })
})
