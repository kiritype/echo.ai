import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test, { type TestContext } from 'node:test'
import bundled from '../model-catalog.json' with { type: 'json' }
import { createReferenceFetch } from '../server/models/referenceFetch.ts'
import { referenceSchema } from '../server/models/referenceSchema.ts'

const builtin = referenceSchema.parse(bundled)
const updated = { ...builtin, revision: builtin.revision + 1 }
const signal = new AbortController().signal
const headers = { 'Content-Type': 'application/json' }
const limit = 512 * 1024

async function setup(t: TestContext) {
  const parent = resolve(tmpdir())
  const dir = await mkdtemp(join(parent, 'echo-reference-'))
  t.after(async () => {
    assert.equal(dirname(dir), parent)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  return { dir, file: join(dir, 'model-catalog-v3.json'), service: createReferenceFetch(dir) }
}

test('reference refresh is explicit, anonymous and shared only while a download is pending', async (t) => {
  let finish!: (value: Response) => void
  const pending = new Promise<Response>((resolve) => {
    finish = resolve
  })
  const fetch = t.mock.method(globalThis, 'fetch', () => pending)
  const { service, dir } = await setup(t)
  assert.deepEqual(service.current(), builtin)
  await assert.rejects(service.refresh(AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual(await readdir(dir), [])

  const caller = new AbortController()
  const first = service.refresh(caller.signal)
  const second = service.refresh(signal)
  caller.abort()
  await assert.rejects(first, { name: 'AbortError' })
  finish(Response.json(updated))
  assert.deepEqual(await second, { source: 'remote', document: updated })
  assert.deepEqual(service.current(), updated)
  assert.equal(fetch.mock.callCount(), 1)
  const [url, init] = fetch.mock.calls[0].arguments
  assert.equal(url, 'https://catalog.echoai.cftm.net/model-catalog-v3.json')
  assert.equal(init?.method ?? 'GET', 'GET')
  assert.equal(init?.credentials, 'omit')
  assert.equal(init?.cache, 'no-store')
  assert.equal(init?.redirect, 'error')
  assert.equal(init?.body, undefined)
  assert.deepEqual(Object.fromEntries(new Headers(init?.headers)), { accept: 'application/json' })
  assert.ok(init?.signal && init.signal !== caller.signal)

  fetch.mock.mockImplementation(() => Promise.resolve(Response.json(updated)))
  assert.equal((await service.refresh(signal)).source, 'remote')
  assert.equal(fetch.mock.callCount(), 2)
  assert.deepEqual(await readdir(dir), ['model-catalog-v3.json'])
})

test('the last caller can cancel an unfinished download without replacing the cache', async (t) => {
  const { service, dir } = await setup(t)
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Buffer.from(JSON.stringify(updated)))
    },
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(stream, { headers }))
  const caller = new AbortController()
  const task = service.refresh(caller.signal)
  await new Promise<void>((resolve) => setImmediate(resolve))
  caller.abort()
  await assert.rejects(task, { name: 'AbortError' })
  assert.equal(fetch.mock.calls[0].arguments[1]?.signal?.aborted, true)
  assert.deepEqual(service.current(), builtin)
  assert.deepEqual(await readdir(dir), [])
})

test('a stalled response is cancelled on timeout and the next refresh starts a new request', async (t) => {
  const { service } = await setup(t)
  const deadline = new AbortController()
  const timeout = t.mock.method(AbortSignal, 'timeout', () => deadline.signal)
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Buffer.from(JSON.stringify(updated)))
    },
    cancel() {
      cancelled = true
    },
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(stream, { headers }))
  const reading = service.refresh(signal)
  await new Promise<void>((resolve) => setImmediate(resolve))
  deadline.abort()
  assert.deepEqual(await reading, { source: 'builtin', document: builtin })
  assert.equal(cancelled, true)
  timeout.mock.restore()
  fetch.mock.mockImplementation(async () => Response.json(updated))
  assert.deepEqual(await service.refresh(signal), { source: 'remote', document: updated })
  assert.equal(fetch.mock.callCount(), 2)
})

test('reference refresh survives restart, rejects changed revisions and never rolls a good cache back', async (t) => {
  const { dir, file, service } = await setup(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(updated))
  await service.refresh(signal)
  const restarted = createReferenceFetch(dir)
  assert.deepEqual(restarted.current(), builtin)
  for (const response of [
    Response.json(builtin),
    Response.json({
      ...updated,
      revision: updated.revision + 1,
      openrouter: { ...updated.openrouter, asOf: '2000-01-01' },
    }),
    Response.json({ ...updated, google: { ...updated.google, changed: { levels: ['low'] } } }),
    Response.json({ ...updated, revision: updated.revision + 1, asOf: '2001-01-01' }),
    Response.json({ ...updated, version: 99, revision: updated.revision + 1 }),
    new Response('{', { headers }),
    new Response('offline', { status: 503 }),
    Response.redirect('https://example.org/'),
  ]) {
    fetch.mock.mockImplementation(async () => response)
    assert.deepEqual(await restarted.refresh(signal), { source: 'saved', document: updated })
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), updated)
  }
  const newer = { ...updated, revision: updated.revision + 1 }
  fetch.mock.mockImplementation(async () => Response.json(newer))
  assert.deepEqual(await restarted.refresh(signal), { source: 'remote', document: newer })
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), newer)
})

test('invalid or oversized responses and cache files fall back to the bundled document', async (t) => {
  const { file, service } = await setup(t)
  const text = JSON.stringify(updated)
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('offline')
  })
  for (const invalid of ['{', text.padEnd(limit + 1)]) {
    await writeFile(file, invalid)
    assert.deepEqual(await service.refresh(signal), { source: 'builtin', document: builtin })
  }
  const oversized = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Buffer.from(text))
      controller.enqueue(Buffer.alloc(limit - Buffer.byteLength(text) + 1, 32))
      controller.close()
    },
  })
  for (const response of [
    new Response(text, { headers: { ...headers, 'Content-Length': String(limit + 1) } }),
    new Response(oversized, { headers }),
    new Response(text, { headers: { 'Content-Type': 'text/html' } }),
    Response.json({ ...builtin, asOf: '2099-01-01' }),
  ]) {
    fetch.mock.mockImplementation(async () => response)
    assert.deepEqual(await service.refresh(signal), { source: 'builtin', document: builtin })
  }
})

test('a disk write failure keeps the latest valid reference in memory', async (t) => {
  const { file, service } = await setup(t)
  await mkdir(file)
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(updated))
  assert.equal((await service.refresh(signal)).source, 'remote')
  fetch.mock.mockImplementation(async () => Response.json(builtin))
  assert.deepEqual(await service.refresh(signal), { source: 'saved', document: updated })
})
