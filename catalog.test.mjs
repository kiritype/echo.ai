import assert from 'node:assert/strict'
import { mkdir, mkdtempDisposable, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { build, checkPublished, compile } from './build.mjs'
import { legacyFile, legacySchema, referenceFile, referenceLimit } from './schema.mjs'

const source = await readFile(new URL('./model-catalog.json', import.meta.url), 'utf8')
const { document, output, legacyOutput } = compile(source)
const legacy = JSON.parse(legacyOutput)
const first = { ...document, revision: 1 }
const second = { ...first, revision: 2 }

test('the source produces exactly one JSON file for each supported client generation', async () => {
  assert.ok(Buffer.byteLength(output) <= referenceLimit)
  assert.deepEqual(JSON.parse(output), JSON.parse(source))
  assert.equal(document.version, 2)
  assert.equal(legacy.version, 1)
  assert.equal(legacy.revision, document.revision)
  assert.equal(legacy.asOf, document.asOf)
  assert.ok(!legacyOutput.includes('"searchChat"'))
  assert.deepEqual(legacySchema.parse(legacy), legacy)
  assert.throws(() => legacySchema.parse({ ...document, version: 1 }))
  assert.throws(() => compile(legacyOutput))
  const temp = join(import.meta.dirname, '.wrangler')
  await mkdir(temp, { recursive: true })
  await using dir = await mkdtempDisposable(join(temp, 'catalog-'))
  await writeFile(join(dir.path, 'model-catalog.json'), source)
  const config = { workersCI: true, branch: 'catalog', request: mockPublished(legacy, document) }
  await assert.rejects(build(dir.path, { ...config, branch: 'main' }), /catalog 브랜치/)
  await build(dir.path, config)
  const dist = join(dir.path, 'dist')
  assert.deepEqual((await readdir(dist)).sort(), [legacyFile, referenceFile])
  assert.equal(await readFile(join(dist, referenceFile), 'utf8'), output)
  assert.equal(await readFile(join(dist, legacyFile), 'utf8'), legacyOutput)
  await writeFile(join(dist, 'old.json'), '{}')
  await assert.rejects(build(dir.path, config), /old.json/)
})

test('search support, price changes and opt-outs can be published without changing legacy model data', () => {
  const doc = structuredClone(document)
  const lookup = { billing: 'query', unitUsd: 0.014 }
  doc.google['search-only'] = { searchChat: lookup }
  doc.googleAliases['search-alias'] = 'search-only'
  doc.vertex['search-only'] = { asOf: doc.asOf, searchChat: lookup }
  doc.vertexRegional['search-only'] = { searchChat: false }
  const original = structuredClone(doc)
  doc.vertex['search-only'].searchChat = { billing: 'request', unitUsd: 0.025 }
  doc.google['search-only'].searchChat = false
  assert.deepEqual(JSON.parse(compile(JSON.stringify(original)).legacyOutput), legacy)
  const next = compile(JSON.stringify(doc))
  assert.deepEqual(next.document, doc)
  assert.deepEqual(JSON.parse(next.legacyOutput), legacy)
})

test('search is limited to Google routes with a validated unit price or an explicit opt-out', () => {
  const searchChat = { billing: 'query', unitUsd: 0.014 }
  for (const group of ['openai', 'anthropic']) {
    for (const value of [false, searchChat]) {
      const entry = { maxOutput: 100, searchChat: value }
      assert.throws(() => compile(JSON.stringify({ ...first, [group]: { example: entry } })))
    }
  }
  for (const value of [
    true,
    null,
    {},
    { billing: 'query' },
    { unitUsd: 0.014 },
    { ...searchChat, billing: 'token' },
    { ...searchChat, unitUsd: -1 },
    { ...searchChat, unitUsd: '0.01' },
    { ...searchChat, endpoint: 'https://example.org' },
  ]) {
    const google = { ...first.google, example: { searchChat: value } }
    assert.throws(() => compile(JSON.stringify({ ...first, google })))
  }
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

function mockPublished(v1, v2) {
  return async (url, options) => {
    const key = url === 'https://catalog.echoai.cftm.net/model-catalog-v1.json' ? 1 : 2
    assert.equal(url, 'https://catalog.echoai.cftm.net/model-catalog-v' + key + '.json')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.deepEqual(options.headers, { Accept: 'application/json' })
    const current = key === 1 ? v1 : v2
    return current instanceof Response ? current : Response.json(current)
  }
}

test('production checks both revisions, including changes that only affect search', async () => {
  const prior = { ...legacy, revision: 2 }
  const request = mockPublished(prior, second)
  await checkPublished(second, request)
  await checkPublished({ ...second, revision: 3 }, request)
  await assert.rejects(checkPublished({ ...second, sources: ['https://example.org/'] }, request), /revision/)
  await assert.rejects(checkPublished(first, request), /이전/)
  await assert.rejects(checkPublished({ ...second, revision: 3, asOf: '2000-01-01' }, request), /이전/)
  const altered = structuredClone(second)
  altered.vertex['new-search'] = { searchChat: { billing: 'query', unitUsd: 0.012345 } }
  await assert.rejects(checkPublished(altered, request), /revision/)
  await checkPublished({ ...altered, revision: 3 }, request)
  await assert.rejects(checkPublished(second, mockPublished({ ...prior, revision: 3 }, second)), /이전/)
  await assert.rejects(checkPublished(second, mockPublished(prior, { ...second, revision: 3 })), /이전/)
})

test('only a missing v2 with a validated older v1 baseline is allowed during migration', async () => {
  const prior = { ...legacy, revision: 1 }
  const absent = new Response(null, { status: 404 })
  await checkPublished(second, mockPublished(prior, absent))
  await assert.rejects(checkPublished(first, mockPublished(prior, absent)), /revision/)
  await assert.rejects(checkPublished(second, mockPublished(absent, second)), /404/)
  await assert.rejects(checkPublished(second, mockPublished(second, absent)))
  await assert.rejects(checkPublished(second, mockPublished(prior, prior)))
  await assert.rejects(
    checkPublished(second, async () => {
      throw Error('offline')
    }),
    /offline/,
  )
  for (const failed of [new Response(null, { status: 503 }), new Response('<html>'), Response.json({})]) {
    await assert.rejects(checkPublished(second, mockPublished(failed.clone(), second)))
    await assert.rejects(checkPublished(second, mockPublished(prior, failed.clone())))
  }
})
