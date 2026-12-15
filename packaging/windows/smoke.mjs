import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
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

async function check(restarting) {
  const launcher = start()
  const command = (name) => {
    launcher.child.stdin.write(name + '\n')
    return launcher.next()
  }
  let port
  try {
    const base = await launcher.next()
    assert.match(base || '', /^http:\/\/127\.0\.0\.1:\d+\/$/)
    port = Number(new URL(base).port)
    if (!restarting) assert.notEqual(port, 3321, 'Expected a different port while 3321 is occupied')
    const duplicate = start()
    duplicate.child.stdin.end()
    assert.equal((await duplicate.closed)[0], 2)
    const get = async (path, body, type = 'application/json') => {
      const http = await fetch(base + path, {
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
        ...(body !== undefined && {
          method: 'POST',
          body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
          headers: { 'Content-Type': type },
        }),
      })
      assert.ok(http.ok, path + ' ' + http.status)
      return http
    }
    const api = async (path, body) => (await get('api/' + path, body)).json()
    const home = await get('')
    assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/)
    const assets = [...(await home.text()).matchAll(/["']\/(assets\/[^"']+)["']/g)]
    assert.ok(assets.some((match) => match[1].endsWith('.js')))
    for (const asset of assets) await (await get(asset[1])).arrayBuffer()
    assert.match(await (await get('manual/')).text(), /Echo/)
    const { bots, rooms, settings } = await api('library')
    if (!restarting) {
      assert.equal(bots.length + rooms.length, 0)
      const cover = Buffer.from(await (await get('art/frequency.webp')).arrayBuffer())
      const { url } = await (await get('api/upload', cover, 'image/webp')).json()
      assert.match(url, /^\/uploads\/[\w-]+\.webp$/)
      assert.equal((await get(url.slice(1))).headers.get('content-type'), 'image/webp')
      const { id } = await api('example', {})
      const room = await api('bots/' + id + '/rooms', {})
      const gate = Promise.withResolvers()
      let requests = 0
      const mock = createServer(async (req, res) => {
        req.resume()
        await gate.promise
        const content =
          ++requests === 1 ? '테스트 응답' : JSON.stringify({ summary: '기억', facts: [], relations: [] })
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
      assert.equal(room.messages.at(-1).content, '테스트 응답')
      assert.equal(room.memory.summary, '기억')
    }
    assert.equal(await command('status'), 'idle')
    if (!restarting) assert.equal(await command('stop'), 'stopping')
  } finally {
    launcher.child.stdin.end()
    assert.equal((await launcher.closed)[0], 0)
  }
  const free = createServer().listen(port, '127.0.0.1')
  await once(free, 'listening')
  await free[Symbol.asyncDispose]()
  const db = new DatabaseSync(join(dir, 'smoke-data', 'echo.sqlite'), { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
  console.log(
    restarting ? 'Restart and saved chat verified' : 'Launcher, upload, mock chat and memory verified',
  )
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
  await check(false)
  if (occupied.listening) await occupied[Symbol.asyncDispose]()
  await check(true)
} finally {
  if (occupied.listening) await occupied[Symbol.asyncDispose]()
  if (dirname(realpathSync(dir)) === temp) rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
