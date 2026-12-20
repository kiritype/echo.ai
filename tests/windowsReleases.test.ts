import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { checkRelease, downloadRelease, ReleaseError } from '../packaging/windows/releases.ts'
import { createUpdater } from '../packaging/windows/updates.ts'

const api = 'https://api.github.com/repos/kiritype/echo.ai/releases'
const cdn = 'https://release-assets.githubusercontent.com/package'
const name = 'Echo-AI-windows-x64.zip'
const bytes = Buffer.from('PK\x03\x04echo')
const hash = createHash('sha256').update(bytes).digest('hex')
const line = hash + '  ' + name + '\n'
const zip = { name, state: 'uploaded', id: 101, size: bytes.length, digest: 'sha256:' + hash }
const checksum = { name: name + '.sha256', state: 'uploaded', id: 102, size: line.length }
const latest = { tag_name: 'v0.10.0', draft: false, prerelease: false, assets: [zip, checksum] }
const release = {
  tag: latest.tag_name,
  archiveId: zip.id,
  checksumId: checksum.id,
  size: zip.size,
  digest: zip.digest,
}
const reply =
  (fields = {}) =>
  async () =>
    Response.json({ ...latest, ...fields })

async function workspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'echo 업데이트 '))
  t.after(() => rm(dir, { recursive: true, maxRetries: 3 }))
  return dir
}

test('Windows checks the public latest release and compares numeric versions without downgrading', async () => {
  const found = await checkRelease('0.9.99', async (url, options) => {
    assert.equal(url, api + '/latest')
    assert.equal(options?.redirect, 'error')
    assert.equal(new Headers(options?.headers).has('Authorization'), false)
    assert.ok(options?.signal)
    return Response.json(latest)
  })
  assert.deepEqual(found, release)
  for (const version of ['0.10.0', '0.10.1', '1.0.0']) {
    assert.equal(await checkRelease(version, reply({ assets: [] })), 'current')
  }
  assert.deepEqual(await checkRelease('0.10.0-rc.1', reply()), release)
  assert.equal(await checkRelease('0.1.0', async () => new Response(null, { status: 404 })), 'none')
  for (const fields of [{ draft: true }, { prerelease: true }]) {
    assert.equal(await checkRelease('0.1.0', reply(fields)), 'none')
  }
})

test('invalid tags, missing or oversized assets and rate limits never offer a download', async () => {
  for (const tag_name of [
    '0.10.0',
    'v0.01.0',
    'v0.10.0-beta',
    'v0.10.0/../../file',
    'v0.10.9999999999999999',
  ]) {
    await assert.rejects(checkRelease('0.1.0', reply({ tag_name })), ReleaseError)
  }
  for (const assets of [
    [zip],
    [zip, zip, checksum],
    [{ ...zip, name: 'other.zip' }, checksum],
    [{ ...zip, state: 'new' }, checksum],
    [{ ...zip, size: 1024 ** 3 }, checksum],
    [zip, { ...checksum, id: '../other' }],
  ]) {
    await assert.rejects(checkRelease('0.1.0', reply({ assets })), ReleaseError)
  }
  await assert.rejects(
    checkRelease('0.1.0', async () => new Response('remote', { status: 429 })),
    /제한/,
  )
  await assert.rejects(
    checkRelease('0.1.0', async () => new Response('x'.repeat(1024 ** 2 + 1))),
    /크기/,
  )
})

test('Windows downloads by asset ID, verifies both hashes and preserves existing versions', async (t) => {
  const dir = await workspace(t)
  const progress: number[] = []
  const request: typeof fetch = async (url, options) => {
    assert.equal(new Headers(options?.headers).get('Accept'), 'application/octet-stream')
    assert.equal(options?.redirect, 'manual')
    assert.ok(options?.signal)
    if (url === api + '/assets/102') return new Response(line)
    if (url === api + '/assets/101') return Response.redirect(cdn)
    assert.equal(url, cdn)
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, 4))
          controller.enqueue(bytes.subarray(4))
          controller.close()
        },
      }),
    )
  }
  const path = await downloadRelease(release, dir, (n) => progress.push(n), t.signal, request)
  assert.equal(path, join(dir, 'Echo-AI-v0.10.0-windows-x64.zip'))
  assert.deepEqual(await readFile(path), bytes)
  if (process.platform === 'win32')
    assert.equal(await readFile(path + ':Zone.Identifier', 'utf8'), '[ZoneTransfer]\r\nZoneId=3\r\n')
  assert.deepEqual(progress, [50, 99, 100])
  await writeFile(path, 'preserve me')
  const other = await downloadRelease({ ...release, digest: null }, dir, () => {}, t.signal, request)
  assert.notEqual(path, other)
  assert.equal(await readFile(path, 'utf8'), 'preserve me')
  assert.deepEqual(await readFile(other), bytes)
  assert.equal((await readdir(dir)).length, 2)
})

test('unsafe or endless download redirects are rejected before following them', async (t) => {
  const dir = await workspace(t)
  for (const url of [
    'http://release-assets.githubusercontent.com/file',
    'blob:' + cdn,
    cdn.replace('.com', '.com.invalid'),
    cdn,
  ]) {
    let count = 0
    const request: typeof fetch = async () => {
      assert.ok(++count < 4)
      return Response.redirect(url)
    }
    await assert.rejects(
      downloadRelease(release, dir, () => {}, t.signal, request),
      ReleaseError,
    )
    assert.equal(count, url === cdn ? 3 : 1)
  }
  assert.deepEqual(await readdir(dir), [])
})

test('failed verification and cancellation leave no completed or partial files', async (t) => {
  const dir = await workspace(t)
  const get = (check: string, body: string | Buffer<ArrayBuffer>, cancel = false) => {
    const controller = new AbortController()
    const request: typeof fetch = async (url) => new Response(url === api + '/assets/102' ? check : body)
    return downloadRelease(
      release,
      dir,
      (n) => {
        assert.ok(n < 100)
        if (cancel) controller.abort()
      },
      controller.signal,
      request,
    )
  }
  await assert.rejects(get(line.replace(name, 'other.zip'), bytes), ReleaseError)
  await assert.rejects(get(line.replace(hash, 'a'.repeat(64)), bytes), ReleaseError)
  await assert.rejects(get(line, Buffer.alloc(bytes.length)), ReleaseError)
  await assert.rejects(get(line, 'short'), ReleaseError)
  await assert.rejects(get(line, 'too many bytes'), ReleaseError)
  await assert.rejects(get(line, bytes, true), { name: 'AbortError' })
  assert.deepEqual(await readdir(dir), [])
})

async function waitFor(updater: ReturnType<typeof createUpdater>, expected: string) {
  const deadline = Date.now() + 5000
  let state
  do {
    state = updater.command('update-status')
    if (state.split('\t')[0] === expected) return state
    await delay(10)
  } while (Date.now() < deadline)
  assert.fail('Expected ' + expected + ', got ' + state)
}

test('Windows launcher can retry offline checks and only downloads on request', async (t) => {
  const dir = await workspace(t)
  const calls: string[] = []
  const updater = createUpdater('0.1.0', dir, async (url) => {
    calls.push(String(url))
    if (calls.length === 1) throw Error('private network error')
    if (url === api + '/latest') return Response.json(latest)
    return new Response(url === api + '/assets/102' ? line : bytes)
  })
  const send = updater.command
  assert.equal(send('update-download'), 'idle')
  assert.deepEqual(calls, [])
  assert.equal(send('update-check'), 'checking')
  assert.equal(send('update-check'), 'checking')
  assert.doesNotMatch(await waitFor(updater, 'error'), /private/)
  assert.equal(send('update-check'), 'checking')
  assert.equal(await waitFor(updater, 'available'), 'available\tv0.10.0\t' + bytes.length)
  assert.deepEqual(calls, [api + '/latest', api + '/latest'])
  assert.equal(send('update-download'), 'downloading\t0')
  assert.equal(send('update-download'), 'downloading\t0')
  assert.equal(send('update-check'), 'downloading\t0')
  assert.equal(await waitFor(updater, 'ready'), 'ready\tv0.10.0\tEcho-AI-v0.10.0-windows-x64.zip')
  assert.equal(calls.length, 4)
  assert.deepEqual(await readFile(join(dir, 'Echo-AI-v0.10.0-windows-x64.zip')), bytes)
})

test('cancel and shutdown wait for an in-flight Windows download to clean up', async (t) => {
  const dir = await workspace(t)
  let started: () => void
  const updater = createUpdater('0.1.0', dir, async (url, options) => {
    if (url === api + '/latest') return Response.json(latest)
    if (url === api + '/assets/102') return new Response(line)
    return new Promise<Response>((_, reject) => {
      options?.signal?.addEventListener('abort', () => reject(Error('aborted')), { once: true })
      started()
    })
  })
  updater.command('update-check')
  await waitFor(updater, 'available')
  for (const action of ['cancel', 'quit']) {
    const pending = new Promise<void>((resolve) => {
      started = resolve
    })
    updater.command('update-download')
    await pending
    assert.ok((await readdir(dir)).some((name) => name.endsWith('.part')))
    if (action === 'cancel') {
      assert.equal(updater.command('update-cancel'), 'cancelling')
      await waitFor(updater, 'available')
    } else await updater.close()
    assert.deepEqual(await readdir(dir), [])
  }
})

test('tray startup checks once, respects opt-out and still allows a manual check in the app', async (t) => {
  const home = await workspace(t)
  const root = join(home, 'data')
  let checks = 0
  const start = () =>
    createUpdater('0.1.0', join(home, 'updates'), async () => {
      checks++
      return Response.json(latest)
    })
  const first = start()
  assert.equal(first.command('update-start'), 'checking')
  assert.equal(first.command('update-start'), 'checking')
  const available = await waitFor(first, 'available')
  assert.equal(first.command('update-start'), available)
  assert.equal(checks, 1)
  await first.program(root, 'automatic-off')
  const next = start()
  assert.equal(next.command('update-start'), 'idle')
  assert.equal(checks, 1)
  await next.program(root, 'check')
  await waitFor(next, 'available')
  assert.equal(checks, 2)
})

test('app preferences follow the Windows launcher on restart and do not start an update by themselves', async (t) => {
  const home = await workspace(t)
  const root = join(home, 'data')
  const open = () => createUpdater('0.1.0', join(home, 'updates'), reply())
  const first = open()
  assert.deepEqual(await first.program(root), {
    state: 'idle',
    automatic: true,
  })
  assert.deepEqual(await first.program(root, 'automatic-off'), {
    state: 'idle',
    automatic: false,
  })
  const next = open()
  assert.equal((await next.program(root)).automatic, false)
  const disabled = join(home, 'disable-update-check')
  await unlink(disabled)
  assert.equal((await next.program(root)).automatic, true)
  await writeFile(disabled, '')
  assert.equal((await next.program(root, 'automatic-on')).automatic, true)
  assert.equal(next.command('update-status'), 'idle')
})

test('app download uses the launcher release and offers only the verified local ZIP', async (t) => {
  const home = await workspace(t)
  const root = join(home, 'data')
  const dir = join(home, 'updates')
  const updater = createUpdater('0.1.0', dir, async (url) => {
    if (url === api + '/latest') return Response.json(latest)
    return new Response(url === api + '/assets/102' ? line : bytes)
  })
  await assert.rejects(updater.program(root, 'open-download'), /ZIP/)
  updater.command('update-check')
  await waitFor(updater, 'available')
  const offer = await updater.program(root)
  assert.deepEqual(offer, {
    state: 'available',
    tag: 'v0.10.0',
    size: bytes.length,
    automatic: true,
  })
  assert.equal((await updater.program(root, 'download')).state, 'downloading')
  assert.equal(updater.downloading, true)
  const file = 'Echo-AI-v0.10.0-windows-x64.zip'
  assert.equal(await waitFor(updater, 'ready'), 'ready\tv0.10.0\t' + file)
  assert.equal(updater.downloading, false)
  assert.deepEqual(await updater.program(root), {
    state: 'ready',
    tag: 'v0.10.0',
    file,
    automatic: true,
  })
  await unlink(join(dir, file))
  await assert.rejects(updater.program(root, 'open-download'), /ZIP/)
})

test('closing the launcher aborts a pending GitHub check without waiting for its timeout', async (t) => {
  let aborted = false
  const updater = createUpdater('0.1.0', await workspace(t), async (_, options) => {
    return new Promise<Response>((_, reject) => {
      options?.signal?.addEventListener('abort', () => {
        aborted = true
        reject(Error('aborted'))
      })
    })
  })
  assert.equal(updater.command('update-check'), 'checking')
  await updater.close()
  assert.equal(aborted, true)
})
