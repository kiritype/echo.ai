import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, request, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer, text } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { createSecureApp } from '../server/security/security.ts'
import { remoteAuthFile, totp } from '../server/security/remoteAuth.ts'
import type { ServeDriver } from '../server/security/tailscale.ts'
import { seeds } from '../server/storage/seeds.ts'
import { keyMask } from '../shared/types.ts'

const host = 'echo.test-net.ts.net'
const origin = 'https://' + host
const login = 'user@example.org'
const forwarded = {
  host,
  origin,
  'x-forwarded-host': host,
  'x-forwarded-proto': 'https',
  'x-forwarded-for': '100.64.10.16',
  'tailscale-user-login': login,
}
const config = 'security/remote'
const otp = config + '/otp'
const off = {
  state: 'off',
  connected: 0,
  canProtect: false,
  otpEnabled: false,
  autoStart: false,
}

function enrollmentKey(uri: string) {
  const encoded = new URL(uri).searchParams.get('secret')!
  const bits = Array.from(encoded, (c) =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'),
  ).join('')
  return Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)))
}

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return 'http://127.0.0.1:' + address.port
}

async function setup(t: TestContext, password = false) {
  const root = await mkdtemp(join(tmpdir(), 'echo-mobile-'))
  await writeFile(join(root, 'initial-library.json'), JSON.stringify(seeds.slice(0, 2)))
  let now = Date.now()
  let port = 0
  let stops = 0
  let end!: () => void
  const serve: ServeDriver = async (local, signal, events) => {
    port = local
    events.ready({ origin, login })
    await new Promise<void>((resolve) => {
      end = resolve
      signal.addEventListener(
        'abort',
        () => {
          ++stops
          resolve()
        },
        { once: true },
      )
    })
  }
  let runtime = createSecureApp(root, () => now, undefined, serve)
  let local = createServer(runtime.app)
  let desktop = await listen(local)
  async function shutdown() {
    runtime.close()
    local.closeAllConnections()
    await local[Symbol.asyncDispose]()
  }
  t.after(async () => {
    await shutdown()
    await rm(root, { recursive: true, force: true })
  })
  let desktopCookie = ''
  let mobileCookie = ''
  async function restart() {
    await shutdown()
    port = 0
    runtime = createSecureApp(root, () => now, undefined, serve)
    local = createServer(runtime.app)
    desktop = await listen(local)
    desktopCookie = ''
    return () => pc('security/session', { ticket: runtime.createTicket() })
  }
  async function pc(path: string, body?: unknown, expected = 200) {
    const r = await fetch(desktop + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      body: JSON.stringify(body),
      headers: {
        origin: desktop,
        cookie: desktopCookie,
        'content-type': 'application/json',
      },
    })
    const data = await r.json()
    assert.equal(r.status, expected, path + ': ' + (data.error ?? ''))
    desktopCookie = r.headers.get('set-cookie')?.split(';')[0] ?? desktopCookie
    return data
  }
  function mobile(path: string, body?: unknown, headers: Record<string, string> = {}) {
    const req = request({
      hostname: '127.0.0.1',
      port,
      path,
      method: body === undefined ? 'GET' : 'POST',
      agent: false,
      headers: {
        ...forwarded,
        cookie: mobileCookie,
        'content-type': 'application/json',
        ...headers,
      },
      timeout: 3000,
    })
    req.on('timeout', () => req.destroy(Error('timeout')))
    const response = once(req, 'response')
    req.end(JSON.stringify(body))
    return response.then(([r]) => r as import('node:http').IncomingMessage)
  }
  async function phone(path: string, body?: unknown, expected = 200, headers: Record<string, string> = {}) {
    const r = await mobile('/api/' + path, body, headers)
    const result = await text(r)
    assert.equal(r.statusCode, expected, path + ': ' + result.slice(0, 120))
    const set = r.headers['set-cookie']?.[0]
    if (set) {
      assert.match(set, /^__Host-echo_mobile=/)
      for (const f of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) assert.ok(set.includes(f))
      mobileCookie = set.split(';')[0]
    }
    return result.startsWith('{') || result.startsWith('[') ? JSON.parse(result) : result
  }
  await pc(config, undefined, 401)
  await pc(otp, { action: 'begin' }, 401)
  await pc('security/session', { ticket: runtime.createTicket() })
  await pc(config, { action: 'start' }, 423)
  await pc(
    'security/setup',
    password
      ? {
          mode: 'password',
          password: 'test-passphrase',
          idleMinutes: 5,
          lockOnWindows: true,
        }
      : { mode: 'session' },
  )
  assert.deepEqual(await pc(config), { ...off, canProtect: password })
  async function start() {
    assert.equal((await pc(config, { action: 'start' })).state, 'starting')
    const status = await pc(config)
    assert.equal(status.state, 'ready')
    assert.equal(status.origin, origin)
    assert.match(status.code, /^\d{8}$/)
    return status.code as string
  }
  const pair = (code: string, expected = 200) => phone('security/pair', { code }, expected)
  return {
    root,
    restart,
    now: () => now,
    listening: () => !!port,
    noOrigin: () =>
      fetch(desktop + '/api/' + otp, {
        method: 'POST',
        headers: { cookie: desktopCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'begin' }),
      }),
    pc,
    phone,
    mobile,
    start,
    pair,
    runtime,
    advance: (ms: number) => {
      now += ms
    },
    stops: () => stops,
    end: () => end(),
    desktopCookie: () => desktopCookie,
    mobileCookie: () => mobileCookie,
  }
}

test('OTP replaces pending links and existing phone sessions, and only a local session can reset it', async (t) => {
  const { pc, phone, start, pair, now, advance, noOrigin } = await setup(t, true)
  assert.equal((await noOrigin()).status, 403)
  await pair(await start())
  const old = (await pc(config, { action: 'pair' })).code
  await phone(otp, { action: 'begin' }, 403)
  const { uri } = await pc(otp, { action: 'begin' })
  const secret = enrollmentKey(uri)
  assert.ok(!JSON.stringify(await pc(config)).includes('otpauth'))
  await pc(otp, { action: 'confirm', code: 'invalid' }, 400)
  const code = totp(secret, now())
  const ready = await pc(otp, { action: 'confirm', code })
  assert.equal(ready.otpEnabled, true)
  assert.equal(ready.connected, 0)
  assert.ok(!ready.code && !ready.uri && !ready.expiresAt)
  await phone('library', undefined, 401)
  await pc(config, { action: 'pair' }, 400)
  await pc(otp, { action: 'begin' }, 400)
  const view = await phone('security/status')
  assert.equal(view.otpEnabled, true)
  assert.ok(!view.uri && !view.autoStart && !view.code)
  await pair(old, 400)
  await pair(code, 400)
  advance(30_000)
  const next = totp(secret, now())
  await pair(next)
  await pair(next, 400)
  await phone(otp, { action: 'disable' }, 403)
  await phone(otp, { action: 'auto-start', enabled: true }, 403)
  assert.equal((await phone('security/logout', {})).otpEnabled, true)
  await phone('library', undefined, 401)
  advance(30_000)
  await pair(totp(secret, now()))
  const reset = await pc(otp, { action: 'disable' })
  assert.equal(reset.otpEnabled, false)
  assert.equal(reset.connected, 0)
  await phone('library', undefined, 401)
  await pair(reset.code)
})

test('OTP throttles failed logins across IPs, then admits a fresh code after the cooldown', async (t) => {
  const { pc, start, phone, pair, now, advance } = await setup(t, true)
  await start()
  const secret = enrollmentKey((await pc(otp, { action: 'begin' })).uri)
  await pc(otp, { action: 'confirm', code: totp(secret, now()) })
  advance(30_000)
  for (const ip of ['100.64.10.16', '100.64.10.17', '100.64.10.18']) {
    const headers = { 'x-forwarded-for': ip }
    for (let i = 0; i < 5; i++) await phone('security/pair', { code: 'invalid' }, 400, headers)
    await phone('security/pair', { code: totp(secret, now()) }, 429, headers)
  }
  await phone('security/pair', { code: totp(secret, now()) }, 429, {
    'x-forwarded-for': '100.64.10.19',
  })
  advance(60_000)
  await pair(totp(secret, now()))
})

test('password-protected auto-start waits for unlock, rejects replay on restart and forgets manual stops', async (t) => {
  const { pc, start, runtime, restart, listening, pair, phone, now, advance } = await setup(t, true)
  await start()
  const password = 'test-passphrase'
  const secret = enrollmentKey((await pc(otp, { action: 'begin' })).uri)
  await pc(otp, { action: 'confirm', code: totp(secret, now()) })
  await pc(otp, { action: 'auto-start', enabled: true })
  await pc('security/configure', { mode: 'session', currentPassword: password }, 400)
  advance(30_000)
  const used = totp(secret, now())
  await pair(used)
  runtime.lock()
  await pc(otp, { action: 'disable' }, 423)
  await pc('security/unlock', { password })
  assert.equal((await pc(config)).state, 'ready')
  await phone('library', undefined, 401)
  const launch = await restart()
  assert.ok(!listening())
  assert.equal((await launch()).state, 'locked')
  assert.ok(!listening())
  await pc('security/unlock', { password })
  assert.equal((await pc(config)).state, 'ready')
  await pair(used, 400)
  advance(30_000)
  await pair(totp(secret, now()))
  const stopped = await pc(config, { action: 'stop' })
  assert.equal(stopped.autoStart, false)
  assert.equal(stopped.otpEnabled, true)
  await (
    await restart()
  )()
  await pc('security/unlock', { password })
  assert.equal((await pc(config)).state, 'off')
  await pc(otp, { action: 'disable' })
  await pc('security/configure', {
    mode: 'session',
    currentPassword: password,
  })
  await pc(otp, { action: 'begin' }, 400)
  await pc(otp, { action: 'auto-start', enabled: true }, 400)
})

test('an unreadable OTP file blocks sharing until an explicit local reset', async (t) => {
  const { root, pc, restart, start } = await setup(t, true)
  await writeFile(join(root, remoteAuthFile), 'damaged')
  await (
    await restart()
  )()
  await pc('security/unlock', { password: 'test-passphrase' })
  assert.ok((await pc(config)).authError)
  await pc(config, { action: 'start' }, 400)
  await pc(otp, { action: 'disable' })
  await start()
})

test(
  'Windows auto-start works before opening a desktop browser, without authorizing the desktop',
  {
    skip: process.platform !== 'win32',
  },
  async (t) => {
    const { pc, restart, listening, phone, pair, now, advance } = await setup(t)
    await pc('security/configure', { mode: 'windows' })
    const secret = enrollmentKey((await pc(otp, { action: 'begin' })).uri)
    await pc(otp, { action: 'confirm', code: totp(secret, now()) })
    const manual = await restart()
    assert.ok(!listening())
    await manual()
    assert.ok((await pc(config)).otpEnabled)
    await pc(otp, { action: 'auto-start', enabled: true })
    const launch = await restart()
    assert.ok(listening())
    await pc(config, undefined, 401)
    await phone('library', undefined, 401)
    advance(30_000)
    await pair(totp(secret, now()))
    await phone('library')
    await launch()
    assert.equal((await pc(config)).connected, 1)
    await pc(config, { action: 'stop' })
  },
)

test('Serve requires the PC owner and a fresh code, isolates desktop credentials and blocks security and OAuth', async (t) => {
  const { pc, phone, start, pair, desktopCookie, mobileCookie } = await setup(t)
  const code = await start()
  for (const headers of [
    { host: 'other.ts.net' },
    { 'tailscale-user-login': 'someone@example.org' },
    { 'tailscale-user-login': '' },
    { 'tailscale-funnel-request': '?1' },
    { 'x-forwarded-host': 'localhost' },
    { 'x-forwarded-proto': 'http' },
    { origin: 'https://example.org' },
    { 'sec-fetch-site': 'same-site' },
    { 'x-forwarded-for': 'bad' },
  ] as Record<string, string>[])
    await phone('security/status', undefined, 403, headers)
  assert.equal((await phone('security/status')).state, 'ticket')
  await phone('library', undefined, 401, { cookie: desktopCookie() })
  await phone('jobs/events', undefined, 401)
  await phone('openrouter/credits', undefined, 401)
  await phone('security/session', { ticket: 'test' }, 401)
  assert.equal((await pair(code)).remote, true)
  assert.deepEqual(await phone('openrouter/credits'), [])
  await phone('openrouter/credits', {}, 403)
  await pair(code, 400)
  assert.notEqual(desktopCookie(), mobileCookie())
  await phone('library', undefined, 401, { 'x-forwarded-for': '100.64.10.17' })
  await phone('security/activity', {}, 403, { origin: '' })
  for (const path of [
    config,
    'security/forget',
    'security/setup',
    'security/unlock',
    'security/configure',
    'security/lock',
    'security/usage',
    'security/session',
    'openrouter/authorize',
    'openrouter/status',
    'works/export',
  ]) {
    await phone(path, undefined, 403)
    await phone(path, {}, 403)
  }
  const before = await pc('library')
  const room = await phone('bots/' + before.bots[0].id + '/rooms', {})
  const data = await phone('library')
  assert.deepEqual(data.bots, before.bots)
  assert.equal(data.settings.connections, undefined)
  assert.equal(data.settings.externalConsent, undefined)
  assert.equal(data.settings.chat.apiKey, '')
  const path = 'rooms/' + room.id
  assert.equal((await phone(path)).id, room.id)
  const work = 'bots/' + room.botId
  for (const item of ['vault', 'gallery', 'actors', 'security/program', work + '/history'])
    assert.deepEqual(await phone(item), await pc(item))
  await phone(work + '/favorite', {})
  const changed = { ...before.bots[0], title: '모바일에서 편집한 작품' }
  await phone('bots', changed)
  assert.equal(
    (await pc('library')).bots.find((bot: { id: string }) => bot.id === room.botId).title,
    changed.title,
  )
  await phone('upload', {}, 415)
  await phone('works/import', {}, 415)
  for (const action of ['history', 'relations', 'settings']) await phone(path + '/' + action, {}, 403)
  await phone(path + '/delete', { baseUpdated: room.updated })
  assert.equal((await pc('library')).rooms.length, 0)
  const version = (await pc('library')).bots.find((b: { id: string }) => b.id === room.botId).updated
  await phone(work + '/delete', { baseUpdated: version })
  assert.equal((await pc('library')).bots.length, 1)
  await phone('security/logout', {})
  await phone('jobs', undefined, 401)
  assert.equal((await pc(config)).connected, 0)
  assert.equal((await pc('security/status')).state, 'ready')
})

test('uploaded AVIF images are available only to paired phones', async (t) => {
  const { root, mobile, start, pair } = await setup(t)
  const image = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#99abcd' } })
    .avif()
    .toBuffer()
  await writeFile(join(root, 'uploads', 'scene.avif'), image)
  const code = await start()
  const denied = await mobile('/uploads/scene.avif')
  denied.resume()
  assert.equal(denied.statusCode, 401)
  await pair(code)
  const allowed = await mobile('/uploads/scene.avif')
  assert.equal(allowed.statusCode, 200)
  assert.equal(allowed.headers['content-type'], 'image/avif')
  assert.deepEqual(await buffer(allowed), image)
})

test('paired phones can read the same lab evidence but cannot submit results', async (t) => {
  const { phone, start, pair } = await setup(t)
  const code = await start()
  await phone('labs/evidence', undefined, 401)
  await pair(code)
  assert.deepEqual(await phone('labs/evidence'), [])
  await phone('labs/evidence', {}, 403)
})

test('only a paired phone can request a valid image pack key', async (t) => {
  const { phone, start, pair } = await setup(t)
  const base = 'image-packs/' + randomUUID() + '/'
  const path = base + encodeURIComponent('예시.기본')
  const code = await start()
  await phone(path, undefined, 401)
  await pair(code)
  // A valid but absent key reaches the pack lookup, a path or write is blocked at the gateway.
  await phone(path, undefined, 404)
  await phone(base + '..%2Fimage.png', undefined, 403)
  await phone(path, {}, 403)
})

test('a paired phone edits room settings and cast without changing the work, global settings or credentials', async (t) => {
  const { pc, phone, start, pair, restart } = await setup(t)
  const initial = await pc('library')
  const model = 'local-chat'
  const connectionId = 'local-1'
  const chat = {
    ...initial.settings.chat,
    connectionId,
    model,
    baseUrl: 'http://127.0.0.1:19971/v1',
  }
  await pc('settings', {
    ...initial.settings,
    chat,
    memory: chat,
    connections: [
      {
        id: connectionId,
        name: 'PC 연결',
        provider: chat.provider,
        baseUrl: chat.baseUrl,
        apiKey: 'pc-key-example',
      },
    ],
    contextSize: 8192,
    memorySize: 8192,
    modelCatalog: [
      { connectionId, model, info: { contextWindow: 65536, maxOutput: 8192 } },
      { connectionId, model: 'unrelated-model', info: { maxOutput: 1024 } },
    ],
  })
  const before = await pc('library')
  const bot = before.bots[0]
  const room = await pc('bots/' + bot.id + '/rooms', {})
  const second = await pc('bots/' + bot.id + '/rooms', {})
  const path = 'rooms/' + room.id
  const change = {
    baseUpdated: room.updated,
    title: '휴대폰에서 바꾼 방',
    prefs: {
      ...room.prefs,
      note: '방 전용 노트',
      inputLimit: { connectionId, model, tokens: 8192 },
      memoryInterval: 0,
      maxTokens: 1500,
      fontSize: 18,
      fontFamily: 'serif',
      lineHeight: 2.05,
      paragraphSpacing: 1.6,
      textColors: { text: '#224455', dialogue: '#DFB18D', thought: '#83d1f2' },
      apiKey: 'ignored',
    },
  }
  const code = await start()
  await phone(path + '/prefs', change, 401)
  await phone('actors', undefined, 401)
  await phone('transcript-search', { query: 'hello' }, 401)
  await phone(path + '/read', { version: randomUUID() }, 401)
  await pair(code)
  const search = await phone('transcript-search', { query: room.messages[0].content.slice(0, 10) })
  assert.ok(search.hits.some((hit: { roomId: string }) => hit.roomId === room.id))
  assert.deepEqual(await phone(path + '/read', { version: randomUUID() }), { read: false })
  await phone('transcript-search', undefined, 403)
  const mobile = await phone('library')
  assert.equal(mobile.settings.chat.connectionId, connectionId)
  assert.deepEqual(mobile.settings, before.settings)
  assert.equal(mobile.settings.modelCatalog[0].info.contextWindow, 65536)
  assert.doesNotMatch(JSON.stringify(mobile), /pc-key-example/)
  assert.equal(mobile.settings.connections[0].apiKey, keyMask)
  await phone(path + '/prefs', { ...change, baseUpdated: undefined }, 400)
  await phone(path + '/prefs', change, 403, {
    origin: 'https://wrong.invalid',
  })
  for (const patch of [
    { models: { ...room.prefs.models, chat: { ...room.prefs.models.chat, apiKey: 'forged' } } },
    {
      models: {
        ...room.prefs.models,
        memory: { ...room.prefs.models.memory, baseUrl: 'https://example.net' },
      },
    },
    { models: { ...room.prefs.models, binding: 'forged' } },
    { fontFamily: 'unknown' },
    { paragraphSpacing: 0.2 },
    { paragraphSpacing: 1.5 },
    { paragraphSpacing: 2.2 },
    { textColors: { text: '#abc' } },
    { textColors: { dialogue: 'var(--text)' } },
    { textColors: { thought: '#12345678' } },
  ]) {
    await phone(path + '/prefs', { ...change, prefs: { ...change.prefs, ...patch } }, 400)
  }
  const saved = await phone(path + '/prefs', change)
  assert.equal(saved.title, change.title)
  assert.equal(saved.prefs.note, change.prefs.note)
  assert.equal(saved.prefs.fontSize, 18)
  assert.equal(saved.prefs.fontFamily, 'serif')
  assert.equal(saved.prefs.lineHeight, 2.05)
  assert.equal(saved.prefs.paragraphSpacing, 1.6)
  assert.deepEqual(saved.prefs.textColors, change.prefs.textColors)
  assert.deepEqual((await pc(path)).prefs, saved.prefs)
  assert.deepEqual(saved.prefs.inputLimit, change.prefs.inputLimit)
  assert.equal(saved.prefs.apiKey, undefined)
  await phone(path + '/prefs', change, 409)
  const ids = [bot.characters[0].id]
  const toggled = await phone(path + '/cast', {
    baseUpdated: saved.updated,
    ids,
    enabled: false,
  })
  assert.deepEqual(toggled.disabledCharacterIds, ids)
  assert.deepEqual((await pc(path)).prefs.disabledCharacterIds, ids)
  const actors = await phone('actors')
  const guest = {
    id: randomUUID(),
    name: '방 전용 인물',
    description: '게스트',
    avatar: '',
    portable: true,
    actorSource: { id: randomUUID(), version: 1 },
  }
  const guests = {
    baseUpdated: toggled.updated,
    guestCharacters: [guest],
    guestImages: [],
  }
  const added = await phone(path + '/guests', guests)
  assert.equal(added.prefs.guestCharacters[0].name, guest.name)
  await phone(path + '/guests', guests, 409)
  await phone(path + '/guests', {
    ...guests,
    baseUpdated: added.updated,
    guestCharacters: [],
  })
  assert.deepEqual((await pc(path)).prefs.guestCharacters, [])
  assert.deepEqual(await pc('actors'), actors)
  const after = await pc('library')
  assert.deepEqual(after.settings, before.settings)
  assert.deepEqual(after.bots, before.bots)
  assert.deepEqual(await pc('rooms/' + second.id), second)
  const launch = await restart()
  await launch()
  const restored = await pc(path)
  assert.deepEqual(restored.prefs.textColors, change.prefs.textColors)
  assert.equal(restored.prefs.fontFamily, 'serif')
  assert.equal(restored.prefs.paragraphSpacing, 1.6)
  await pair(await start())
  assert.deepEqual((await phone(path)).prefs, restored.prefs)
  const reset = await phone(path + '/prefs', {
    ...change,
    baseUpdated: restored.updated,
    prefs: { ...restored.prefs, textColors: {} },
  })
  assert.deepEqual(reset.prefs.textColors, {})
  assert.deepEqual((await pc(path)).prefs, reset.prefs)
})

test('usage statistics require pairing and grant only read access on the phone', async (t) => {
  const { pc, phone, start, pair } = await setup(t)
  const code = await start()
  await phone('usage', undefined, 401)
  await pair(code)
  const report = await phone('usage')
  assert.deepEqual(report.groups, [])
  assert.deepEqual(report, await pc('usage'))
  await phone('usage', {}, 403)
  await phone('usage/raw', undefined, 403)
})

test('PC and phone share cost display preferences across restarts and reject invalid edits', async (t) => {
  const { pc, phone, start, pair, restart } = await setup(t)
  const { settings } = await pc('library')
  const local = {
    id: 'local',
    name: '로컬',
    provider: 'lmstudio',
    baseUrl: 'http://127.0.0.1:1234/v1',
    apiKey: '',
  }
  const chat = { ...settings.chat, ...local, connectionId: local.id, model: 'demo' }
  const initial = { currency: 'USD', exchangeRate: 1350, extraPercent: 0 }
  await pc('settings', { ...settings, connections: [local], chat, memory: chat, costDisplay: initial })
  await pair(await start())
  const current = (await phone('library')).settings
  assert.deepEqual(current.costDisplay, initial)
  const costDisplay = { currency: 'KRW', exchangeRate: 1412.54, extraPercent: 3.42 }
  await phone('settings', { ...current, costDisplay })
  for (const patch of [
    { currency: 'EUR' },
    { exchangeRate: 0 },
    { extraPercent: -1 },
    { extraPercent: 0.001 },
  ]) {
    await phone('settings', { ...current, costDisplay: { ...costDisplay, ...patch } }, 400)
  }
  assert.deepEqual((await pc('library')).settings.costDisplay, costDisplay)
  await pc('settings', { ...current, costDisplay: undefined })
  const launch = await restart()
  await launch()
  assert.deepEqual((await pc('library')).settings.costDisplay, costDisplay)
})

test('a paired device can change model settings but cannot redirect, replace, remove or provision API keys', async (t) => {
  const { pc, phone, start, pair } = await setup(t)
  const { settings } = await pc('library')
  let calls = 0
  let authorization = ''
  const server = createServer((req, res) => {
    calls++
    authorization = req.headers.authorization ?? ''
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 'other' }] }))
  })
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const baseUrl = (await listen(server)) + '/v1'
  const account = {
    id: 'desktop',
    name: 'PC',
    provider: 'custom',
    baseUrl,
    apiKey: 'sample-key',
  }
  const chat = {
    ...settings.chat,
    connectionId: account.id,
    provider: account.provider,
    baseUrl,
    model: 'first',
  }
  await pc('settings', {
    ...settings,
    connections: [account],
    chat,
    memory: chat,
  })
  await pair(await start())
  const s = (await phone('library')).settings
  const [protectedItem] = s.connections
  const local = {
    id: 'second',
    name: '연습',
    provider: 'lmstudio',
    baseUrl: 'http://127.0.0.1:1234/v1',
    apiKey: '',
  }
  const next = {
    ...s,
    chat: { ...s.chat, model: 'other', apiKey: '' },
    memory: { ...s.memory, apiKey: '' },
    interval: 9,
    connections: [protectedItem, local],
  }
  for (const patch of [
    { apiKey: 'new-key' },
    { apiKey: 'oauth:invalid' },
    { apiKey: '' },
    { requiresKey: false },
    { baseUrl: local.baseUrl },
    { provider: 'lmstudio' },
  ])
    await phone('settings', { ...next, connections: [{ ...protectedItem, ...patch }, local] }, 403)
  for (const patch of [{ apiKey: 'new-key' }, { baseUrl: local.baseUrl }, { provider: 'lmstudio' }]) {
    const forged = { ...s.chat, ...patch }
    await phone('settings', { ...next, chat: forged }, 403)
    await phone('models', { slot: 'chat', config: forged }, 403)
  }
  await phone('settings', { ...next, connections: [local] }, 403)
  await phone('settings', { ...next, connections: [protectedItem, { ...local, apiKey: 'new-key' }] }, 403)
  await phone(
    'settings',
    {
      ...next,
      connections: [protectedItem, { ...local, provider: 'vertex', baseUrl: 'https://other.invalid' }],
    },
    403,
  )
  await phone('settings', { ...next, connections: undefined }, 403)
  assert.equal(calls, 0)
  assert.deepEqual((await pc('library')).settings, s)
  const result = await phone('settings', next)
  assert.ok(!JSON.stringify(result).includes('sample-key'))
  assert.equal(result.settings.connections[0].apiKey, keyMask)
  assert.equal(result.settings.connections[1].id, local.id)
  assert.equal((await pc('library')).settings.chat.model, 'other')
  const models = await phone('models', {
    slot: 'chat',
    config: result.settings.chat,
  })
  assert.deepEqual(models.models, ['other'])
  assert.equal(authorization, 'Bearer sample-key')
  assert.equal(calls, 1)
  await phone('settings', s)
  assert.equal((await pc('library')).settings.connections.length, 1)
})

test('mobile memory edits keep history, reject stale updates and stop after revocation', async (t) => {
  const { pc, phone, start, pair } = await setup(t)
  const { bots } = await pc('library')
  const room = await pc('bots/' + bots[0].id + '/rooms', {})
  const path = 'rooms/' + room.id
  const body = {
    baseUpdated: room.updated,
    processed: room.processed,
    memory: {
      summary: '안내소에서 만났다.',
      facts: [
        {
          id: randomUUID(),
          content: '첫 만남',
          pinned: true,
          keywords: ['안내소'],
        },
      ],
      relations: [
        {
          id: randomUUID(),
          from: '안내인',
          to: '방문객',
          label: '지인',
          detail: '',
        },
      ],
    },
  }
  await pair(await start())
  await phone(path + '/memory', { ...body, baseUpdated: undefined }, 400)
  const saved = await phone(path + '/memory', body)
  assert.equal(saved.memory.summary, body.memory.summary)
  assert.equal(saved.memory.facts[0].content, '첫 만남')
  assert.equal(saved.memory.relations[0].label, '지인')
  assert.deepEqual((await pc(path)).memory, saved.memory)
  assert.deepEqual((await phone(path + '/history'))[0].value.memory, saved.memory)
  assert.deepEqual(await phone(path + '/relations'), await pc(path + '/relations'))
  await phone(path + '/memory', body, 409)
  await phone(path + '/summarize', { baseUpdated: room.updated }, 400)
  await pc(config, { action: 'revoke' })
  await phone(path + '/memory', { ...body, baseUpdated: saved.updated }, 401)
  await phone(path + '/history', undefined, 401)
  assert.deepEqual(await pc(path), saved)
})

test('pairing expires, rotates, stops after five failures and revocation ends open event streams', async (t) => {
  const { start, pc, pair, phone, mobile, advance, stops } = await setup(t)
  const first = await start()
  advance(300_001)
  await pair(first, 400)
  const second = await pc(config, { action: 'pair' })
  for (let i = 0; i < 5; i++) await pair('bad-code', 400)
  await pair(second.code, 400)
  await pair((await pc(config, { action: 'pair' })).code)
  const stream = await mobile('/api/jobs/events')
  assert.equal(stream.statusCode, 200)
  stream.resume()
  const closed = once(stream, 'close').catch(() => {})
  await pc(config, { action: 'revoke' })
  await closed
  assert.equal(stream.destroyed, true)
  await phone('jobs', undefined, 401)
  await pair((await pc(config, { action: 'pair' })).code)
  advance(12 * 60 * 60 * 1000)
  await phone('jobs', undefined, 401)
  await pc(config, { action: 'stop' })
  assert.equal(stops(), 1)
  await assert.rejects(mobile('/api/library'))
  assert.deepEqual(await pc(config), off)
})

test('desktop profile changes, lock and CLI loss stop sharing, and old sessions never resume', async (t) => {
  const { pc, phone, start, pair, stops, end, runtime } = await setup(t, true)
  await pair(await start())
  end()
  assert.equal((await pc(config)).state, 'failed')
  await start()
  await phone('library', undefined, 401)
  await pc('security/configure', {
    mode: 'password',
    currentPassword: 'test-passphrase',
    idleMinutes: 5,
    lockOnWindows: true,
  })
  assert.equal((await pc(config)).state, 'off')
  await start()
  runtime.lock()
  assert.equal((await pc('security/status')).state, 'locked')
  assert.equal(stops(), 3)
  await pc('security/unlock', { password: 'test-passphrase' })
  assert.equal((await pc(config)).state, 'off')
})

test('mobile send survives disconnect once, then the reconnected phone can manage recall and summarize', async (t) => {
  const { pc, phone, start, pair } = await setup(t)
  let finish!: () => void
  let calls = 0
  const answer = new Promise<void>((resolve) => {
    finish = resolve
  })
  const model = createServer(async (_req, res) => {
    calls++
    await answer
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const content =
      calls === 1 ? '모의 답변' : JSON.stringify({ summary: '모의 요약', facts: [], relations: [] })
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n')
  })
  t.after(() => {
    finish()
    model.closeAllConnections()
    model.close()
  })
  const baseUrl = (await listen(model)) + '/v1'
  const { bots, settings } = await pc('library')
  await pc('settings', {
    ...settings,
    interval: 0,
    separate: false,
    chat: { ...settings.chat, baseUrl, model: 'demo', apiKey: 'dummy-key' },
  })
  const room = await pc('bots/' + bots[0].id + '/rooms', {})
  const path = 'rooms/' + room.id
  await pair(await start())
  const library = JSON.stringify(await phone('library'))
  assert.ok(!library.includes('dummy-key'))
  const send = {
    count: room.count,
    content: '모의 질문',
    retry: false,
    baseUpdated: room.updated,
    background: true,
  }
  await phone(path + '/send', send, 202)
  await phone(path + '/send', send, 400)
  const edited = await phone(path + '/prefs', {
    baseUpdated: room.updated,
    title: '생성 중 변경',
    prefs: { ...room.prefs, note: '휴대폰에서 편집' },
  })
  assert.equal(edited.title, '생성 중 변경')
  await pc(config, { action: 'stop' })
  finish()
  for (let i = 0; i < 100; i++) {
    if ((await pc('jobs'))[0]?.stage === 'done') break
    await delay(20)
  }
  const saved = await pc(path)
  assert.equal(calls, 1)
  assert.equal(saved.count, room.count + 2)
  assert.equal(saved.messages.at(-1).content, '모의 답변')
  assert.equal(saved.title, '생성 중 변경')
  assert.equal(saved.prefs.note, '휴대폰에서 편집')
  await pair(await start())
  const answerId = saved.messageIds.at(-1)
  const pinned = await phone(path + '/turn-recall', {
    answerId,
    mode: 'pin',
    baseUpdated: saved.updated,
  })
  assert.deepEqual(pinned.turnRecall, { [answerId]: 'pin' })
  const excluded = await phone(path + '/turn-recall', {
    answerId,
    mode: 'exclude',
    baseUpdated: pinned.updated,
  })
  assert.deepEqual(excluded.turnRecall, { [answerId]: 'exclude' })
  const updated = await phone(path + '/summarize', {
    baseUpdated: excluded.updated,
  })
  assert.equal(updated.memory.summary, '모의 요약')
  assert.deepEqual((await pc(path)).memory, updated.memory)
  assert.equal(calls, 2)
  const branch = await phone(path + '/branch', { count: updated.count })
  const changed = await phone('rooms/' + branch.id + '/edit', {
    pos: branch.count - 1,
    content: '새 답변',
    baseUpdated: branch.updated,
  })
  assert.equal(changed.messages.at(-1).content, '새 답변')
  const removed = await phone('rooms/' + branch.id + '/delete-pair', {
    inputId: changed.messageIds.at(-2),
    answerId: changed.messageIds.at(-1),
    baseUpdated: changed.updated,
  })
  assert.equal(removed.count, room.count)
  assert.equal((await pc(path)).messages.at(-1).content, '모의 답변')
})
