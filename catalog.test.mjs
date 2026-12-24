import assert from 'node:assert/strict'
import { mkdir, mkdtempDisposable, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { build, checkPublished, compile } from './build.mjs'
import { referenceFile, referenceLimit } from './schema.mjs'

const source = await readFile(new URL('./model-catalog.json', import.meta.url), 'utf8')
const { document, output } = compile(source)
const first = { ...document, revision: 1 }
const second = { ...first, revision: 2 }

test('the source fits the published format and deployment only serves the JSON', async () => {
  assert.ok(Buffer.byteLength(output) <= referenceLimit)
  assert.deepEqual(JSON.parse(output), JSON.parse(source))
  const temp = join(import.meta.dirname, '.wrangler')
  await mkdir(temp, { recursive: true })
  await using dir = await mkdtempDisposable(join(temp, 'catalog-'))
  await writeFile(join(dir.path, 'model-catalog.json'), source)
  const config = { workersCI: true, branch: 'catalog', request: async () => Response.json(document) }
  await assert.rejects(build(dir.path, { ...config, branch: 'main' }), /catalog 브랜치/)
  await build(dir.path, config)
  const dist = join(dir.path, 'dist')
  assert.deepEqual(await readdir(dist), [referenceFile])
  assert.equal(await readFile(join(dist, referenceFile), 'utf8'), output)
  await writeFile(join(dist, 'old.json'), '{}')
  await assert.rejects(build(dir.path, config), /old.json/)
})

test('reject unsupported or ambiguous settings, invalid rates and oversized output', () => {
  for (const row of [
    { levels: ['unknown'] },
    { levels: ['high', 'low'] },
    { levels: ['low', 'low'] },
    { rates: { input: -1, output: 20 } },
    { rates: { input: 10 } },
    { rates: { input: 10, output: 20 }, validUntil: '2030-12-31' },
    { levels: ['low'], endpoint: 'https://example.org' },
  ])
    assert.throws(() => compile(JSON.stringify({ ...first, google: { ...first.google, example: row } })))
  const many = Object.fromEntries(
    Array.from({ length: 3000 }, (_, i) => ['model-' + i + '-'.repeat(185), { levels: ['low'] }]),
  )
  assert.throws(() => compile(JSON.stringify({ ...first, openai: many })), /512 KiB/)
})

test('production accepts a retry or a newer revision but rejects a changed revision or rollback', async () => {
  const request = async (url, options) => {
    assert.equal(url, 'https://catalog.echoai.cftm.net/model-catalog-v1.json')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.deepEqual(options.headers, { Accept: 'application/json' })
    return Response.json(second)
  }
  await checkPublished(second, request)
  await checkPublished({ ...second, revision: 3 }, request)
  await assert.rejects(checkPublished({ ...second, sources: ['https://example.org/'] }, request), /revision/)
  await assert.rejects(checkPublished(first, request), /이전/)
  await assert.rejects(checkPublished({ ...second, revision: 3, asOf: '2000-01-01' }, request), /이전/)
})

test('a missing site only allows first publication, failed or invalid responses stop updates', async () => {
  for (const missing of [
    async () => new Response(null, { status: 404 }),
    async () => { throw Error('missing', { cause: { code: 'ENOTFOUND' } }) },
  ]) {
    await checkPublished(first, missing)
    await assert.rejects(checkPublished(second, missing))
  }
  for (const failed of [
    async () => new Response(null, { status: 503 }),
    async () => new Response('<html>'),
    async () => Response.json({}),
  ])
    await assert.rejects(checkPublished(first, failed))
})
