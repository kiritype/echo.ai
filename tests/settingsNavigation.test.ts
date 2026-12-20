import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('settings navigation shares the same six destinations on desktop and mobile', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { SettingsNavigation, isSettingsTab } = await vite.ssrLoadModule('/src/settings/SettingsNavigation.tsx')
  const render = (tab: string, extra = {}) =>
    renderToStaticMarkup(
      createElement(SettingsNavigation, { tab, go: () => {}, busy: false, demo: false, ...extra }),
    ).replace(/<svg.*?<\/svg>/g, '')
  const destinations = {
    models: '모델 배정',
    connections: '연결 관리',
    prompts: '기본 프롬프트',
    program: '프로그램 설정',
    security: '보안 및 개인정보',
    labs: '실험실',
  }
  const html = render('prompts')
  assert.deepEqual(
    Array.from(html.matchAll(/<button[^>]*>([^<]+)<\/button>/g), (m) => m[1]),
    Object.values(destinations),
  )
  assert.deepEqual(
    Array.from(html.matchAll(/<option value="([^"]+)"[^>]*>([^<]+)<\/option>/g), (m) => [m[1], m[2]]),
    Object.entries(destinations),
  )
  assert.match(html, /<optgroup label="AI 설정">.*기본 프롬프트<\/option><\/optgroup>/)
  assert.match(html, /<optgroup label="앱 설정">.*실험실<\/option><\/optgroup>/)
  for (const [id, label] of Object.entries(destinations)) {
    assert.equal(isSettingsTab(id), true)
    const page = render(id)
    assert.equal(page.match(/aria-current="page"/g)?.length, 1)
    assert.ok(page.includes('aria-current="page">' + label + '</button>'))
    assert.ok(page.includes('value="' + id + '" selected="">' + label + '</option>'))
  }
  for (const id of ['personas', 'notes', 'preview', 'jobs', 'actors', 'gallery', 'toString'])
    assert.equal(isSettingsTab(id), false)

  const demo = render('models', { demo: true })
  assert.match(demo, /<button[^>]*disabled="">보안 및 개인정보<\/button>/)
  assert.match(demo, /<option value="security" disabled="">보안 및 개인정보<\/option>/)
  const saving = render('models', { busy: true })
  assert.equal(saving.match(/<button[^>]*disabled/g)?.length, 6)
  assert.match(saving, /<select[^>]*disabled/)
})
