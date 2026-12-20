import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { OtpEnrollment, RemoteStatus } from '../shared/remote.ts'

test('phone login follows the PC enrollment mode and never offers setup or a second login method', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { PairDevice } = await vite.ssrLoadModule('/src/settings/security/RemoteAccess.tsx')
  const { RemoteAuth } = await vite.ssrLoadModule('/src/settings/security/RemoteAuth.tsx')
  const phone = (otpEnabled: boolean) => renderToStaticMarkup(createElement(PairDevice, { otpEnabled }))
  const pairing = phone(false)
  assert.match(pairing, /일회용 연결 코드 8자리/)
  assert.doesNotMatch(pairing, /Google OTP/)
  const otp = phone(true)
  assert.match(otp, /Google OTP 코드 6자리/)
  assert.match(otp, /inputMode="numeric"/i)
  assert.match(otp, /autoComplete="one-time-code"/i)
  assert.doesNotMatch(otp, /QR 코드|8자리|등록|자동 시작/)

  const initial: RemoteStatus = {
    state: 'off',
    connected: 0,
    canProtect: true,
    otpEnabled: false,
    autoStart: false,
  }
  const pc = (options: Partial<RemoteStatus>, enrollment?: OtpEnrollment) =>
    renderToStaticMarkup(createElement(RemoteAuth, { view: { ...initial, ...options }, enrollment }))
  assert.doesNotMatch(pc({ canProtect: false }), /<button|<input/)
  assert.match(pc({}), /Google OTP 등록/)
  assert.doesNotMatch(pc({}), /등록용 QR 코드/)
  const setup = pc({}, { uri: 'local-test-value', expiresAt: Date.now() + 300_000 })
  assert.match(setup, /Google OTP 등록용 QR 코드/)
  assert.match(setup, /등록 확인 코드 6자리/)
  assert.doesNotMatch(setup, /local-test-value/)
  const enabled = pc({ otpEnabled: true, autoStart: true })
  assert.match(enabled, /id="remote-auto-start"[^>]+checked/)
  assert.match(enabled, /OTP 등록 해제/)
  assert.doesNotMatch(enabled, /등록용 QR 코드|등록 확인 코드/)
  const damaged = pc({ authError: '인증 설정을 확인하세요.' })
  assert.match(damaged, /인증 설정 초기화/)
  assert.doesNotMatch(damaged, /Google OTP 등록|remote-auto-start/)
})
