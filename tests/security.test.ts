import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  rmSync,
  existsSync,
  renameSync,
} from 'node:fs'
import { test, type TestContext } from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { Store } from '../server/store.ts'
import { createSecureApp } from '../server/security.ts'
import { keyMask } from '../shared.ts'
import { openBox, seal } from '../server/cryptoBox.ts'
import { readProfile } from '../server/protection.ts'

const cleaners = new WeakMap<TestContext, Array<() => Promise<void>>>()
function project(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'echo-protection-'))
  const close: Array<() => Promise<void>> = []
  cleaners.set(t, close)
  t.after(async () => {
    for (const stop of close) await stop()
    rmSync(root, { recursive: true, force: true })
  })
  return root
}
async function serve(t: TestContext, root: string) {
  let now = Date.now()
  const runtime = createSecureApp(root, () => now)
  const server = createServer(runtime.app).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  let cookie = ''
  let stopped = false
  async function close() {
    if (stopped) return
    stopped = true
    server.closeAllConnections()
    await server[Symbol.asyncDispose]()
    runtime.close()
  }
  cleaners.get(t)!.push(close)
  async function api(path: string, body?: unknown, expected = 200, headers: Record<string, string> = {}) {
    const response = await fetch(origin + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, cookie, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    const data = await response.json()
    assert.equal(response.status, expected, path + ' ' + (data.error ?? response.status))
    const updated = response.headers.get('set-cookie')
    if (updated) {
      assert.match(updated, /HttpOnly/)
      assert.match(updated, /SameSite=Strict/)
      cookie = updated.split(';')[0]
    }
    return data
  }
  const enter = () => api('security/session', { ticket: runtime.createTicket() })
  return {
    api,
    enter,
    close,
    runtime,
    origin,
    cookie: () => cookie,
    advance: (ms: number) => {
      now += ms
    },
  }
}
const secret = () => randomBytes(24).toString('base64url')
const master = (password: string) => ({
  mode: 'password',
  password,
  idleMinutes: 5,
  lockOnWindows: true,
  rememberKeys: true,
  encryptData: true,
})
function assertNotStored(root: string, values: string[]) {
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = readFileSync(join(entry.parentPath, entry.name))
    for (const value of values) assert.ok(!file.includes(value), entry.name + ' contains raw test data')
  }
}

test('tickets are one-use, expire and are required even for loopback reads, assets and event streams', async (t) => {
  const root = project(t)
  const { api, enter, advance, runtime, origin, cookie } = await serve(t, root)
  assert.throws(() => createSecureApp(root), /이미 실행/)
  assert.equal((await api('security/status')).state, 'ticket')
  await api('library', undefined, 401)
  await api('security/setup', { mode: 'session' }, 401)
  const ticket = runtime.createTicket()
  advance(300001)
  await api('security/session', { ticket }, 401)
  const fresh = runtime.createTicket()
  assert.equal((await api('security/session', { ticket: fresh })).state, 'setup')
  await api('security/session', { ticket: fresh }, 401)
  const old = cookie()
  await api('library', undefined, 423)
  assert.equal((await api('security/setup', { mode: 'session' })).state, 'ready')
  await api('library', undefined, 401, { cookie: old })
  await api('library', undefined, 403, { origin: 'https://example.org' })
  await api('library')
  for (const path of ['/uploads/image.webp', '/api/jobs/events', '/api/widgets/' + '0'.repeat(64)]) {
    assert.equal((await fetch(origin + path)).status, 401)
  }
  assert.equal((await enter()).state, 'ready')
  const approval = await api('openrouter/authorize', {
    connectionId: 'example',
    limit: 12.5,
    expiration: '7-days',
  })
  const query = new URL(approval.url).searchParams
  assert.equal(query.get('limit'), '12.50')
  assert.equal(query.get('expiration'), '7-days')
  await api('openrouter/authorize', { connectionId: 'example', limit: -3 }, 400)
  await api('openrouter/authorize', { connectionId: 'example', expiration: 'invalid' }, 400)
})

test('master password protects on restart, auto lock, manual lock, OS lock and rewrap', async (t) => {
  const root = project(t)
  const first = await serve(t, root)
  const password = secret(),
    newPassword = secret(),
    key = secret(),
    name = secret()
  await first.enter()
  await first.api('security/setup', master('123'), 400)
  assert.equal((await first.api('security/setup', master(password))).state, 'ready')
  const original = (await first.api('library')).settings
  const settings = {
    ...original,
    platformPrompt: name,
    chat: { ...original.chat, apiKey: key, provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' },
  }
  const saved = await first.api('settings', settings)
  assert.equal(saved.settings.chat.apiKey, keyMask)
  assertNotStored(root, [password, key, name, 'SQLite format 3'])
  const folder = join(root, readProfile(root)!.folder)
  const file = join(folder, 'echo.sqlite.enc')
  const before = readFileSync(file)
  const previous = first.cookie()
  await first.api('security/configure', { ...master(newPassword), currentPassword: secret() }, 400)
  await first.api('security/configure', { ...master(newPassword), currentPassword: password })
  assert.deepEqual(readFileSync(file), before, 'rewrap only')
  assert.equal((await first.api('security/lock', {})).state, 'locked')
  await first.api('library', undefined, 423)
  await first.api('security/unlock', { password }, 400)
  await first.api('security/unlock', { password: newPassword })
  await first.api('library', undefined, 401, { cookie: previous })
  assert.equal((await first.api('library')).settings.chat.apiKey, keyMask)
  first.advance(240000)
  await first.api('security/activity', {})
  first.advance(100000)
  assert.equal((await first.api('security/status')).state, 'ready')
  first.advance(210000)
  assert.equal((await first.api('security/status')).state, 'locked')
  await first.api('security/unlock', { password: newPassword })
  first.runtime.lock()
  assert.equal((await first.api('security/status')).state, 'locked')
  await first.close()
  const second = await serve(t, root)
  assert.equal((await second.enter()).state, 'locked')
  await second.api('library', undefined, 423)
  await second.api('security/unlock', { password: newPassword })
  assert.equal((await second.api('library')).settings.platformPrompt, name)
  assert.equal((await second.api('security/forget', {})).storedKeys, 0)
  await second.close()
  assertNotStored(root, [password, newPassword, key, name, 'SQLite format 3'])
  const last = await serve(t, root)
  await last.enter()
  await last.api('security/unlock', { password: newPassword })
  assert.equal((await last.api('library')).settings.chat.apiKey, '')
})

test('legacy data, backups, media and widgets round trip without leaving originals in plaintext', async (t) => {
  const root = project(t)
  const marker = secret(),
    password = secret(),
    key = secret()
  const { api, enter } = await serve(t, root)
  await enter()
  await api('security/setup', { mode: 'session' })
  const s = (await api('library')).settings
  await api('settings', { ...s, platformPrompt: marker, chat: { ...s.chat, apiKey: key } })
  mkdirSync(join(root, 'widgets'))
  const assets = [
    'before-uuid-1.sqlite',
    'before-uuid-1-initial-library.json',
    'initial-library.json',
    'uploads/test.webp',
    'widgets/' + '0'.repeat(64) + '.js',
  ]
  for (const asset of assets) writeFileSync(join(root, asset), marker)
  const status = await api('security/configure', master(password))
  assert.equal(status.hasLegacy, false)
  assert.equal(status.storedKeys, 1)
  assert.equal(existsSync(join(root, 'echo.sqlite')), false)
  assertNotStored(root, [marker, password, key, 'SQLite format 3'])
  const widget = 'widgets/' + '0'.repeat(64)
  assert.equal((await api(widget)).script, marker)
  await api('security/lock', {})
  await api('security/unlock', { password })
  assert.equal((await api('library')).settings.platformPrompt, marker)
  assert.equal((await api('library')).settings.chat.apiKey, keyMask)
  await api('security/configure', { mode: 'session', currentPassword: password })
  const plain = join(root, readProfile(root)!.folder)
  for (const asset of assets) assert.equal(readFileSync(join(plain, asset), 'utf8'), marker)
  assertNotStored(root, [key, password])
  assert.equal((await api('library')).settings.platformPrompt, marker)
})

test('ciphertext substitution or a damaged DB fails closed, without reseeding', async (t) => {
  const key = randomBytes(32),
    payload = randomBytes(23)
  const box = seal(key, payload, 'a')
  assert.throws(() => openBox(key, box, 'b'))
  box[20] ^= 1
  assert.throws(() => openBox(key, box, 'a'))
  const root = project(t)
  const password = secret()
  const first = await serve(t, root)
  await first.enter()
  await first.api('security/setup', master(password))
  await first.close()
  const path = join(root, readProfile(root)!.folder, 'echo.sqlite.enc')
  const data = readFileSync(path)
  data[data.length - 1] ^= 1
  writeFileSync(path, data)
  const other = await serve(t, root)
  await other.enter()
  await other.api('security/unlock', { password }, 400)
  await other.api('library', undefined, 423)
  assert.deepEqual(readFileSync(path), data)
  await other.close()
  renameSync(path, path + '.saved')
  assert.throws(() => createSecureApp(root), /손상/)
})

test('first conversion recovers a prior data folder and preserves the original if copying fails', async (t) => {
  const root = project(t)
  const db = new Store(join(root, 'echo.sqlite'))
  const marker = secret()
  db.saveSettings({ ...db.settings, platformPrompt: marker })
  db.db.close()
  const pending = 'store-' + randomUUID()
  mkdirSync(join(root, pending))
  assert.throws(() => readProfile(root), /보안 설정/)
  writeFileSync(join(root, '.echo-setup'), pending)
  const first = await serve(t, root)
  assert.equal((await first.enter()).state, 'setup')
  const invalid = join(root, 'uploads', 'example.webp')
  mkdirSync(invalid, { recursive: true })
  const password = secret()
  await first.api('security/setup', master(password), 400)
  assert.ok(existsSync(join(root, 'echo.sqlite')))
  assert.equal((await first.api('security/status')).state, 'setup')
  rmSync(invalid, { recursive: true })
  await first.api('security/setup', master(password))
  assert.equal((await first.api('library')).settings.platformPrompt, marker)
  assertNotStored(root, [marker, password])
})

test('real settings connection IDs keep separate keys, usage includes no credentials and lock clears it', async (t) => {
  const root = project(t)
  const { api, enter } = await serve(t, root)
  const password = secret()
  await enter()
  await api('security/setup', master(password))
  const initial = (await api('library')).settings
  const keys = [secret(), secret()]
  const connections = keys.map((apiKey, i) => ({
    apiKey,
    id: 'remote' + i,
    provider: 'openrouter',
    name: 'models' + i,
    baseUrl: 'https://openrouter.ai/api/v1',
  }))
  const model = (i: number) => ({
    ...initial.chat,
    provider: 'openrouter',
    baseUrl: connections[i].baseUrl,
    connectionId: connections[i].id,
    model: 'model' + i,
  })
  await api('settings', { ...initial, connections, chat: model(0), memory: model(1), separate: true })
  assertNotStored(root, keys)
  await api('security/lock', {})
  assert.equal((await api('security/unlock', { password })).storedKeys, 2)
  const s = (await api('library')).settings
  assert.equal(s.connections[0].apiKey, keyMask)
  assert.equal(s.memory.apiKey, keyMask)
  const local = globalThis.fetch
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (String(url).startsWith('http://127.0.0.1:')) return local(url, init)
    assert.equal(String(url), 'https://openrouter.ai/api/v1/models/user')
    assert.ok(new Headers(init.headers).get('authorization') === 'Bearer ' + keys[calls++])
    return Response.json({ data: [] })
  })
  for (const slot of ['chat', 'memory']) await api('models', { slot, config: s[slot], inspect: true })
  assert.equal(calls, 2)
  const { entries } = await api('security/usage')
  assert.deepEqual(
    entries.map((e: { model: string }) => e.model),
    ['model1', 'model0'],
  )
  for (const key of keys) assert.ok(!JSON.stringify(entries).includes(key))
  await api('security/lock', {})
  await api('security/unlock', { password })
  assert.deepEqual((await api('security/usage')).entries, [])
})

test(
  'Windows key-only mode persists the masked key outside settings and can stop remembering it',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const root = project(t)
    const first = await serve(t, root)
    await first.enter()
    const input = { mode: 'windows', encryptData: false, rememberKeys: true }
    await first.api('security/setup', input)
    const s = (await first.api('library')).settings
    const key = secret()
    await first.api('settings', { ...s, chat: { ...s.chat, apiKey: key } })
    await first.close()
    assertNotStored(root, [key])
    const second = await serve(t, root)
    assert.equal((await second.enter()).storedKeys, 1)
    assert.equal((await second.api('library')).settings.chat.apiKey, keyMask)
    await second.api('security/configure', { ...input, rememberKeys: false })
    await second.close()
    const last = await serve(t, root)
    assert.equal((await last.enter()).storedKeys, 0)
    assert.equal((await last.api('library')).settings.chat.apiKey, '')
  },
)
