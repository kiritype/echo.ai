import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { openPromise } from 'yauzl'

const name = 'Echo-AI-windows-x64.zip'
const archive = resolve(import.meta.dirname, '../../release', name)
const digest = createHash('sha256').update(readFileSync(archive)).digest('hex')
assert.equal(readFileSync(archive + '.sha256', 'utf8'), digest + '  ' + name + '\n')

// Unpack the actual release away from the source tree. Neither the workstation's
// node_modules nor the user's live data folder should be needed to run Echo.
const temp = realpathSync(tmpdir())
const dir = mkdtempSync(join(temp, 'Echo 실행 검사 '))
async function unpack() {
  const zip = await openPromise(archive)
  for await (const entry of zip.eachEntry()) {
    const file = entry.fileName
    assert.doesNotMatch(
      file,
      /(^|\/)(\.|data\/|smoke-data\/|private-notes\/|uploads\/|tmp\/)|\.sqlite|\.map$|AGENTS\.md|:/i,
    )
    const target = resolve(dir, file)
    assert.ok(target.startsWith(dir + sep))
    mkdirSync(dirname(target), { recursive: true })
    await pipeline(await zip.openReadStreamPromise(entry), createWriteStream(target, { flags: 'wx' }))
  }
  assert.deepEqual(
    readFileSync(join(dir, 'LICENSE.txt')),
    readFileSync(resolve(import.meta.dirname, '../../LICENSE')),
  )
  assert.match(readFileSync(join(dir, 'licenses/NODE-LICENSE.txt'), 'utf8'), /Copyright Node.js contributors/)
  assert.match(readFileSync(join(dir, 'licenses/THIRD-PARTY.txt'), 'utf8'), /sharp-win32-x64/)
  console.log('ZIP and SHA-256 verified')
}

function start() {
  const { SystemRoot, TEMP, TMP } = process.env
  const child = spawn(join(dir, 'Echo.exe'), ['--probe'], {
    cwd: SystemRoot,
    windowsHide: true,
    timeout: 60000,
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { SystemRoot, TEMP, TMP, PATH: join(SystemRoot, 'System32') },
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  return {
    child,
    closed: once(child, 'close'),
    next: async () => (await lines.next()).value,
  }
}

const sampleKey = randomBytes(32).toString('hex')
let upload
const imagePath = '이슬/1/95.png'
const galleryRoute = 'images/' + imagePath
const responseText = '테스트 응답\n![](/' + galleryRoute + ')'

async function check(phase) {
  const launcher = start()
  const command = (name) => {
    launcher.child.stdin.write(name + '\n')
    return launcher.next()
  }
  let port
  try {
    const base = await launcher.next()
    assert.match(base || '', /^http:\/\/127\.0\.0\.1:\d+\/$/)
    // Probe runs must not contact GitHub or accept a download before a check.
    assert.equal(await command('update-status'), 'idle')
    assert.equal(await command('update-download'), 'idle')
    port = Number(new URL(base).port)
    if (phase === 'first') assert.notEqual(port, 3321, 'Expected a different port while 3321 is occupied')
    const duplicate = start()
    duplicate.child.stdin.end()
    assert.equal((await duplicate.closed)[0], 2)
    const origin = new URL(base).origin
    let cookie = ''
    const get = async (path, body, type = 'application/json') => {
      const http = await fetch(base + path, {
        signal: AbortSignal.timeout(20000),
        redirect: 'error',
        headers: { origin, cookie, ...(body !== undefined && { 'Content-Type': type }) },
        ...(body !== undefined && {
          method: 'POST',
          body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
        }),
      })
      assert.ok(http.ok, path + ' ' + http.status)
      const updated = http.headers.getSetCookie().at(-1)
      if (updated) {
        assert.ok(/;\s*HttpOnly/i.test(updated))
        cookie = updated.split(';')[0]
      }
      return http
    }
    const api = async (path, body) => (await get('api/' + path, body)).json()
    const home = await get('')
    assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/)
    const assets = [...(await home.text()).matchAll(/["']\/(assets\/[^"']+)["']/g)]
    assert.ok(assets.some((match) => match[1].endsWith('.js')))
    for (const asset of assets) await (await get(asset[1])).arrayBuffer()
    assert.match(await (await get('manual/')).text(), /Echo/)
    const denied = await fetch(base + 'api/library')
    assert.ok([401, 403, 423].includes(denied.status), 'Unpaired clients must not read user data')
    await denied.body?.cancel()
    assert.equal((await fetch(base + galleryRoute)).status, 401)
    const ticket = await command('ticket')
    assert.ok(/^[A-Za-z0-9_-]{22,128}$/.test(ticket))
    await get('api/security/session', { ticket })
    assert.ok(cookie)
    if (phase === 'first') await get('api/security/setup', { mode: 'session' })
    assert.equal((await api('security/status')).state, 'ready')
    const { bots, rooms, settings } = await api('library')
    if (phase === 'first') {
      assert.equal(bots.length + rooms.length, 0)
      const cover = Buffer.from(await (await get('art/frequency.webp')).arrayBuffer())
      const { url } = await (await get('api/upload', cover, 'image/webp')).json()
      upload = url.slice(1)
      assert.match(url, /^\/uploads\/[\w-]+\.webp$/)
      assert.equal((await get(upload)).headers.get('content-type'), 'image/webp')
      const item = { id: randomUUID(), path: imagePath, url }
      await api('gallery', { revision: 1, folders: ['이슬', '이슬/1'], items: [item] })
      assert.equal((await get(galleryRoute)).headers.get('content-type'), 'image/webp')
      const { id } = await api('example', {})
      const room = await api('bots/' + id + '/rooms', {})
      const library = await api('actors')
      const expression = { id: randomUUID(), outfit: '', emotion: '웃음', description: '', url }
      const actor = {
        id: randomUUID(),
        version: 1,
        folderId: null,
        name: '견습 기사',
        description: '말수가 적다.\n![](/images/이슬/1/상황코드.png)',
        assets: [{ path: imagePath, url }],
        appearance: '',
        personality: '',
        speech: '',
        examples: '',
        avatar: url,
        expressions: [expression],
        always: true,
        keywords: [],
        scanTurns: 3,
        includeOpening: false,
      }
      await api('actors', { ...library, items: [actor] })
      const guest = {
        id: randomUUID(),
        name: actor.name,
        portable: true,
        actorSource: { id: actor.id, version: 1 },
        avatar: url,
        description: actor.description,
        assets: actor.assets,
        role: '손님',
      }
      await api('rooms/' + room.id + '/guests', {
        baseUpdated: room.updated,
        guestCharacters: [guest],
        guestImages: [
          { id: randomUUID(), name: 'actor_smoke', url, characterId: guest.id, expressionId: expression.id },
        ],
      })
      const gate = Promise.withResolvers()
      let requests = 0
      const mock = createServer(async (req, res) => {
        req.resume()
        await gate.promise
        const content =
          ++requests === 1 ? responseText : JSON.stringify({ summary: '기억', facts: [], relations: [] })
        res.setHeader('Content-Type', 'text/event-stream')
        res.end('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n')
      })
      try {
        mock.listen(0, '127.0.0.1')
        await once(mock, 'listening')
        const chat = {
          ...settings.chat,
          baseUrl: `http://127.0.0.1:${mock.address().port}/v1`,
          model: 'mock',
        }
        await api('settings', { ...settings, chat, interval: 1 })
        await api('rooms/' + room.id + '/send', {
          count: room.count,
          retry: false,
          content: '실행 검사',
          background: true,
        })
        assert.equal(await command('status'), 'busy')
        assert.equal(await command('stop'), 'busy')
        gate.resolve()
        const end = Date.now() + 10000
        while ((await api('jobs'))[0]?.stage !== 'done') {
          assert.ok(Date.now() < end, 'Timed out waiting for the mock response and memory')
          await delay(100)
        }
        assert.equal(requests, 2)
      } finally {
        gate.resolve()
        mock.closeAllConnections()
        await mock[Symbol.asyncDispose]()
      }
    } else {
      assert.equal(bots.length, 1)
      assert.equal(rooms.length, 1)
      const room = await api('rooms/' + rooms[0].id)
      const actors = await api('actors')
      assert.equal(actors.items[0].id, room.prefs.guestCharacters[0].actorSource.id)
      assert.equal(room.prefs.guestImages[0].url, '/' + upload)
      assert.equal(actors.items[0].expressions[0].url, '/' + upload)
      assert.ok(!bots[0].characters.some((c) => c.portable))
      const context = await api('rooms/' + room.id + '/context', { content: '방에 들어간다.' })
      assert.match(context.system, /견습 기사/)
      assert.equal(room.messages.at(-1).content, responseText)
      const gallery = await api('gallery')
      assert.equal(gallery.items[0].path, imagePath)
      assert.equal(gallery.usage[gallery.items[0].id].length, 3)
      assert.deepEqual(room.turnAssets[room.count - 1], [{ path: imagePath, url: '/' + upload }])
      assert.deepEqual(await (await get(galleryRoute)).arrayBuffer(), await (await get(upload)).arrayBuffer())
      assert.equal(room.memory.summary, '기억')
      assert.equal((await get(upload)).headers.get('content-type'), 'image/webp')
      if (phase === 'resume') {
        await get('api/security/configure', {
          mode: 'windows',
          encryptData: true,
          rememberKeys: true,
          idleMinutes: 0,
          lockOnWindows: false,
        })
        const fresh = (await api('library')).settings
        await api('settings', { ...fresh, chat: { ...fresh.chat, apiKey: sampleKey } })
      }
      const security = await api('security/status')
      assert.equal(security.mode, 'windows')
      assert.equal(security.storedKeys, 1)
      const masked = (await api('library')).settings.chat.apiKey
      assert.ok(masked && masked !== sampleKey, 'Stored key must be masked after restart')
      if (phase === 'protected') {
        await get('api/security/forget', {})
        assert.equal((await api('security/status')).storedKeys, 0)
        assert.equal((await api('library')).settings.chat.apiKey, '')
        const password = randomBytes(16).toString('hex')
        await get('api/security/configure', {
          mode: 'password',
          password,
          encryptData: true,
          rememberKeys: false,
          idleMinutes: 0,
          lockOnWindows: true,
        })
        // Use the same notification as the Windows launcher without locking the test PC.
        launcher.child.stdin.write('lock\n')
        assert.equal(await command('status'), 'idle')
        assert.equal((await api('security/status')).state, 'locked')
        assert.equal((await fetch(base + galleryRoute, { headers: { origin, cookie } })).status, 423)
        await get('api/security/unlock', { password })
        assert.equal((await api('security/status')).state, 'ready')
        assert.equal((await api('library')).rooms[0].id, room.id)
      }
    }
    assert.equal(await command('status'), 'idle')
    if (phase === 'first') assert.equal(await command('stop'), 'stopping')
  } finally {
    launcher.child.stdin.end()
    assert.equal((await launcher.closed)[0], 0)
  }
  const free = createServer().listen(port, '127.0.0.1')
  await once(free, 'listening')
  await free[Symbol.asyncDispose]()
  if (phase !== 'first') {
    console.log(
      phase === 'resume'
        ? 'Windows encryption applied'
        : 'Restart, actors, expressions, credentials and lock verified',
    )
    return
  }
  const db = new DatabaseSync(join(dir, 'smoke-data', 'echo.sqlite'), { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
  console.log('Launcher, session, upload, mock chat and memory verified')
}

const occupied = createServer()
try {
  await unpack()
  occupied.listen(3321, '127.0.0.1')
  try {
    await once(occupied, 'listening')
  } catch (error) {
    if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error
  }
  await check('first')
  if (occupied.listening) await occupied[Symbol.asyncDispose]()
  await check('resume')
  await check('protected')
} finally {
  if (occupied.listening) await occupied[Symbol.asyncDispose]()
  if (dirname(realpathSync(dir)) === temp) rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
