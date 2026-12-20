import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { RouterCredit } from '../shared/models/openRouterCredits.ts'

test('the balance button separates accounts, grants, zero, previous readings and missing access', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { balanceReadings, BalanceButton } = await vite.ssrLoadModule('/src/app/RouterBalance.tsx')
  const targets = [
    { role: 'chat', name: '연결 하나', connectionId: 'a' },
    { role: 'memory', name: '연결 둘', connectionId: 'b' },
  ]
  let entries: unknown[] = []
  function read(rows: RouterCredit[]) {
    entries = balanceReadings(targets, rows, entries)
    return renderToStaticMarkup(createElement(BalanceButton, { targets, entries, busy: false }))
  }
  const a = {
    connectionId: 'a',
    balanceUsd: 17.4298,
    grantUsd: 3.2,
    checkedAt: 100,
  }
  const b = { connectionId: 'b', balanceUsd: 0, checkedAt: 101 }
  const both = read([b, a])
  assert.match(both, /대화 · 연결 하나 · \$17\.4298 · 별도 지급 잔액 \$3\.20/)
  assert.match(both, /기억 · 연결 둘 · \$0\.00/)
  assert.doesNotMatch(both, /\$20\.6298/)
  const offline = read([
    { connectionId: 'a', error: 'unavailable' },
    { ...b, balanceUsd: -0.01 },
  ])
  assert.match(offline, /이전 \$17\.4298/)
  assert.match(offline, /-\$0\.01/)
  const denied = read([{ connectionId: 'a', error: 'auth' }])
  assert.match(denied, /권한 확인/)
  assert.match(denied, /조회 실패/)
  assert.doesNotMatch(denied, /\$/)
  const recovered = read([a, { ...b, balanceUsd: 0.000002 }])
  assert.match(recovered, /&lt;\$0\.0001/)
  assert.doesNotMatch(recovered, /이전|실패|권한 확인/)
})
