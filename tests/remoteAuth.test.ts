import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createRemoteAuth, remoteAuthFile, totp } from '../server/security/remoteAuth.ts'

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'echo-remote-auth-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, remoteAuthFile)
  const key = randomBytes(32)
  let now = 1_700_000_000_000
  const auth = createRemoteAuth(root, () => now)
  auth.load(key)
  const advance = (ms: number) => (now += ms)
  function begin() {
    for (;;) {
      const request = auth.begin()
      assert.equal(request.expiresAt, now + 300_000)
      const uri = new URL(request.uri)
      assert.equal(uri.protocol, 'otpauth:')
      assert.equal(uri.host, 'totp')
      assert.equal(decodeURIComponent(uri.pathname), '/Echo AI:Tailscale')
      assert.equal(uri.searchParams.get('issuer'), 'Echo AI')
      assert.equal(uri.searchParams.get('algorithm'), 'SHA1')
      assert.equal(uri.searchParams.get('digits'), '6')
      assert.equal(uri.searchParams.get('period'), '30')
      const encoded = uri.searchParams.get('secret')!
      assert.ok(/^[A-Z2-7]{32}$/.test(encoded))
      const bits = Array.from(encoded, (ch) =>
        'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5, '0'),
      ).join('')
      const secret = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)))
      const code = (offset = 0) => totp(secret, now + offset * 30_000)
      // Avoid ambiguous expectations if a random test seed yields two identical codes.
      const values = Array.from({ length: 12 }, (_, i) => code(i - 1))
      if (new Set(values).size === values.length) return { encoded, secret, code }
    }
  }
  return { auth, advance, begin, key, path }
}

test('six-digit TOTP matches the final six digits of RFC 6238 Appendix B SHA-1 vectors', () => {
  const seed = Buffer.from('12345678901234567890')
  for (const [seconds, expected] of [
    [59, '287082'],
    [1_111_111_109, '081804'],
    [1_111_111_111, '050471'],
    [1_234_567_890, '005924'],
    [2_000_000_000, '279037'],
    [20_000_000_000, '353130'],
  ] as const) {
    assert.equal(totp(seed, seconds * 1000), expected)
  }
})

test('enrollment requires protection, stays in memory and ends on cancel, timeout or five failures', (t) => {
  const { auth, advance, begin, key, path } = setup(t)
  auth.load(undefined)
  assert.equal(auth.status().canProtect, false)
  assert.throws(() => auth.begin(), /보호/)
  assert.throws(() => auth.setAutoStart(true), /보호/)
  auth.load(key)
  const canceled = begin()
  auth.cancel()
  assert.throws(() => auth.confirm(canceled.code()), /다시 등록/)
  const expired = begin()
  advance(300_000)
  assert.throws(() => auth.confirm(expired.code()), /다시 등록/)
  const failed = begin()
  for (let i = 0; i < 4; i++) assert.throws(() => auth.confirm('12345'), /6자리/)
  assert.throws(() => auth.confirm('12345678'), /초과/)
  assert.throws(() => auth.confirm(failed.code()), /다시 등록/)
  assert.equal(auth.verify(failed.code()), false)
  assert.equal(auth.status().otpEnabled, false)
  assert.equal(existsSync(path), false)
})

test('encrypted enrollment and consumed codes survive reload and auto-start changes', (t) => {
  const { auth, advance, begin, key, path } = setup(t)
  const originalKey = Buffer.from(key)
  const { code, encoded, secret } = begin()
  auth.confirm(code())
  assert.throws(() => auth.begin(), /해제/)
  assert.equal(auth.verify(code()), false)
  const bytes = readFileSync(path)
  assert.ok(!bytes.includes(secret) && !bytes.includes(encoded))
  auth.setAutoStart(true)
  auth.clear()
  assert.equal(auth.status().canProtect, false)
  assert.ok(key.equals(originalKey))
  auth.load(key)
  assert.deepEqual(auth.status(), {
    canProtect: true,
    autoStart: true,
    otpEnabled: true,
    authError: undefined,
  })
  assert.equal(auth.verify(code()), false)
  advance(90_000)
  for (const invalid of [null, {}, Number(code()), [code()], code() + ' ', code(-2), code(2)])
    assert.equal(auth.verify(invalid), false)
  assert.ok(auth.verify(code(-1)))
  assert.ok(auth.verify(code(1)))
  assert.equal(auth.verify(code()), false)
  auth.load(key)
  assert.equal(auth.verify(code(1)), false)
  advance(-90_000)
  assert.equal(auth.verify(code(1)), false)
  auth.disable()
  auth.load(key)
  assert.equal(auth.status().otpEnabled, false)
  assert.equal(auth.status().autoStart, true)
  assert.equal(auth.verify(code()), false)
  auth.setAutoStart(false)
  assert.equal(existsSync(path), false)
})

test('incorrect key and damaged settings block changes until explicit local reset', (t) => {
  const { auth, begin, key, path } = setup(t)
  auth.setAutoStart(true)
  const { code } = begin()
  auth.confirm(code())
  auth.load(randomBytes(32))
  assert.ok(auth.status().authError)
  assert.equal(auth.status().autoStart, false)
  auth.load(key)
  assert.ok(auth.status().otpEnabled)
  const bytes = readFileSync(path)
  bytes[bytes.length - 1] ^= 1
  writeFileSync(path, bytes)
  auth.load(key)
  assert.ok(auth.status().authError)
  assert.equal(auth.status().autoStart, false)
  assert.equal(auth.verify(code(1)), false)
  assert.throws(() => auth.begin(), /초기화/)
  assert.throws(() => auth.setAutoStart(true), /초기화/)
  auth.disable()
  assert.equal(existsSync(path), false)
  assert.equal(auth.status().authError, undefined)
  assert.equal(auth.status().otpEnabled, false)
})

test('a failed save cannot authorize a login or disable protection', (t) => {
  const { auth, advance, begin, path } = setup(t)
  const { code } = begin()
  auth.confirm(code())
  advance(30_000)
  renameSync(path, path + '.previous')
  mkdirSync(path)
  assert.throws(() => auth.verify(code()), /저장/)
  assert.throws(() => auth.disable())
  assert.equal(auth.status().otpEnabled, true)
  rmdirSync(path)
  renameSync(path + '.previous', path)
  assert.ok(auth.verify(code()))
  assert.equal(auth.verify(code()), false)
})
