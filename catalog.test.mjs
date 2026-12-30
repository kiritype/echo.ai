import assert from 'node:assert/strict'
import { mkdir, mkdtempDisposable, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { build, checkPublished, compile, compileDocument } from './build.mjs'
import {
  legacyFile,
  legacySchema,
  previousFile,
  previousSchema,
  referenceFile,
  referenceLimit,
} from './schema.mjs'

const source = await readFile(new URL('./model-catalog.json', import.meta.url), 'utf8')
const { document, output, previousOutput, legacyOutput } = compile(source)
const previous = JSON.parse(previousOutput)
const legacy = JSON.parse(legacyOutput)
const first = { ...document, revision: 1 }
const second = { ...first, revision: 2 }

function exampleSource() {
  const { format, revision, asOf, openrouterAsOf, unit, sources } = JSON.parse(source)
  const pricing = { standard: { input: 4, output: 20 }, flex: { input: 2, output: 10 } }
  return {
    format,
    revision,
    asOf,
    openrouterAsOf,
    unit,
    sources,
    googleAliases: { alias: 'gemini-4-sample' },
    routes: {
      google: { 'gemini-4-sample': { pricing } },
      vertex: { 'gemini-4-sample': { maxOutput: 1024 } },
      vertexRegional: {},
      openai: {},
      anthropic: {},
      openrouter: { 'org/sample': { pricing } },
    },
  }
}

test('regional, direct and routed prices keep distinct IDs, caps and effective dates across builds', () => {
  const raw = exampleSource()
  const priced = raw.routes.google['gemini-4-sample']
  priced.pricing = {
    ...priced.pricing,
    validUntil: '2030-01-01',
    nextStandard: { input: 6, output: 30 },
    nextFlex: { input: 3, output: 15 },
  }
  raw.routes.vertexRegional['gemini-4-sample'] = { pricing: { standard: { input: 4.4, output: 22 } } }
  raw.routes.openrouter['~org/sample:free'] = {
    maxOutput: 123,
    pricing: { standard: { input: 0, output: 0, request: 0 } },
  }
  raw.routes.openrouter['org/dynamic'] = { contextWindow: 100000 }
  raw.routes.openrouter['org/sample'].pricing = {
    standard: { input: 4, output: 20, cacheWrite: 0.375, reasoning: 20, variable: true },
    flex: { input: 2, output: 10 },
    flexValidUntil: '2030-01-01',
  }
  const built = compile(JSON.stringify(raw))
  for (const text of [built.output, built.previousOutput, built.legacyOutput]) {
    const value = JSON.parse(text)
    assert.deepEqual(value.google['gemini-4-sample'].nextFlexRates, { input: 3, output: 15 })
    assert.equal(value.vertexRegional['gemini-4-sample'].rates.input, 4.4)
    assert.equal(value.vertex['gemini-4-sample'].rates, undefined)
  }
  const { models, asOf } = built.document.openrouter
  assert.equal(asOf, raw.openrouterAsOf)
  assert.equal(models['org/sample'].rates.cacheWrite, 0.375)
  assert.equal(models['org/sample'].rates.variable, true)
  assert.equal(models['org/sample'].flexValidUntil, '2030-01-01')
  assert.deepEqual(models['~org/sample:free'], { maxOutput: 123, rates: { input: 0, output: 0, request: 0 } })
  assert.deepEqual(models['org/dynamic'], { contextWindow: 100000 })
  assert.deepEqual(built.document.flex, [])
})

test('empty or invalid source rows cannot silently remove prices from a build', () => {
  for (const row of [
    {},
    { asOf: document.asOf },
    { features: {} },
    { asOf: '9999-01-01', maxOutput: 500 },
    { pricing: {} },
    { pricing: { standard: { input: 4 } } },
    { rates: { input: 4, output: 20 } },
    {
      features: { flex: { official: 'unknown', verification: 'pending' } },
      pricing: { flexValidUntil: document.asOf },
    },
  ]) {
    const raw = exampleSource()
    raw.routes.openrouter['org/extra'] = row
    assert.throws(() => compile(JSON.stringify(raw)), JSON.stringify(row))
  }
  const future = exampleSource()
  future.routes.vertex['gemini-4-sample'].asOf = '9999-01-01'
  assert.throws(() => compile(JSON.stringify(future)))
})

test('only official automatic caching on a compatible global Vertex model enables a first trial', () => {
  const raw = exampleSource()
  const id = 'gemini-4-sample'
  const automaticCache = {
    official: 'supported',
    checkedAt: '2026-01-02',
    source: raw.sources[0],
    verification: 'pending',
  }
  raw.routes.vertexRegional[id] = { features: { automaticCache } }
  raw.routes.google[id].features = { automaticCache, noWrite: automaticCache }
  raw.routes.vertex['gemini-3-sample'] = { features: { automaticCache } }
  raw.routes.openrouter['org/sample'].features = { prefix: automaticCache }
  raw.routes.vertex[id].features = { cacheOptimization: automaticCache }
  const before = compile(JSON.stringify(raw))
  assert.deepEqual(before.document.vertex, { [id]: { maxOutput: 1024 } })
  assert.deepEqual(before.document.vertexRegional, {})
  raw.routes.vertex[id].features = { automaticCache }
  const result = compile(JSON.stringify(raw))
  assert.deepEqual(result.document.vertex[id].cacheOptimization, {
    mode: 'interactions',
    officialAt: automaticCache.checkedAt,
  })
  assert.equal(result.previousOutput, before.previousOutput)
  assert.equal(result.legacyOutput, before.legacyOutput)
  for (const key of ['automaticCache', 'cacheOptimization']) {
    for (const blocked of [{ suspended: true }, { verification: 'recheck' }, { official: 'unsupported' }]) {
      raw.routes.vertex[id].features = { automaticCache, [key]: { ...automaticCache, ...blocked } }
      assert.equal(compile(JSON.stringify(raw)).document.vertex[id].cacheOptimization, false)
    }
  }
})

test('source rejects invented evidence and permissions which cannot be represented by the client', () => {
  const good = {
    official: 'unknown',
    verification: 'verified',
    verifiedAt: document.asOf,
    method: 'response',
  }
  const cache = { ...good, method: 'interactions-comparison' }
  const sample = 'gemini-4-sample'
  for (const change of [
    { method: undefined },
    { verifiedAt: undefined },
    { method: 'price' },
    { method: cache.method },
    { verifiedAt: '2099-01-01', suspended: true },
    { verification: 'pending' },
    { official: 'unsupported' },
    { official: 'supported', checkedAt: document.asOf, source: 'https://example.org/' },
    { url: 'https://example.org' },
  ]) {
    const raw = exampleSource()
    raw.routes.google[sample].features = { flex: { ...good, ...change } }
    assert.throws(() => compile(JSON.stringify(raw)), JSON.stringify(change))
  }
  for (const [provider, id, features] of [
    ['vertex', sample, { flex: good }],
    ['vertex', 'other', { cacheOptimization: cache }],
    ['vertexRegional', sample, { cacheOptimization: cache }],
    ['vertex', sample, { cacheOptimization: good }],
    ['google', 'alias', { flex: good }],
    ['openrouter', 'org/sample:free', { flex: good }],
    ['openrouter', '~org/sample', { flex: good }],
  ]) {
    const raw = exampleSource()
    raw.routes[provider][id] = { features }
    assert.throws(() => compile(JSON.stringify(raw)), provider + '/' + id)
  }
  const raw = exampleSource()
  raw.routes.openai['gpt-sample'] = { features: { flex: good } }
  const built = compile(JSON.stringify(raw))
  assert.deepEqual(built.document.flex, [{ provider: 'openai', model: 'gpt-sample', verifiedAt: raw.asOf }])
  assert.deepEqual(built.document.openai, {})
  assert.throws(() => compile(JSON.stringify({ ...raw, flex: [] })))
  assert.throws(() => compile(built.output))
})

test('official and verified grants retain their respective dates, regardless of prices', () => {
  const raw = exampleSource()
  const compileRaw = () => compile(JSON.stringify(raw))
  const before = compileRaw()
  const id = 'gemini-4-sample'
  const published = {
    official: 'supported',
    source: raw.sources[0],
    checkedAt: '2026-01-02',
    verification: 'pending',
  }
  raw.routes.google[id].features = { flex: published }
  raw.routes.vertex[id].features = { flex: published }
  raw.routes.openrouter['~org/rolling'] = { features: { flex: published } }
  raw.routes.openrouter['org/sample:free'] = { features: { flex: published } }
  raw.routes.openai['gpt-sample'] = { features: { flex: published } }
  raw.routes.openrouter['org/sample'].features = { flex: published }
  const official = [
    { provider: 'google', model: id, officialAt: published.checkedAt },
    { provider: 'openai', model: 'gpt-sample', officialAt: published.checkedAt },
    { provider: 'openrouter', model: 'org/sample', officialAt: published.checkedAt },
  ]
  assert.deepEqual(compileRaw().document.flex, official)
  for (const blocked of [{ suspended: true }, { verification: 'recheck' }, { official: 'unsupported' }]) {
    raw.routes.google[id].features = { flex: { ...published, ...blocked } }
    assert.deepEqual(compileRaw().document.flex, official.slice(1))
  }
  delete raw.routes.openai['gpt-sample']
  const receipt = { official: 'unknown', verification: 'verified', verifiedAt: raw.asOf, method: 'receipt' }
  raw.routes.openrouter['org/sample'].features = { flex: receipt }
  raw.routes.vertex[id].features = {
    automaticCache: published,
    cacheOptimization: { ...receipt, method: 'interactions-comparison' },
  }
  const active = compileRaw()
  assert.deepEqual(active.document.flex, [
    { provider: 'openrouter', model: 'org/sample', verifiedAt: raw.asOf },
  ])
  assert.deepEqual(active.document.vertex[id].cacheOptimization, {
    mode: 'interactions',
    verifiedAt: raw.asOf,
  })
  assert.equal(active.previousOutput, before.previousOutput)
  assert.equal(active.legacyOutput, before.legacyOutput)
  assert.ok(!active.output.includes('"verification"'))
  assert.ok(!active.output.includes('"official"'))
  Object.assign(receipt, { official: 'supported', checkedAt: published.checkedAt, source: published.source })
  assert.deepEqual(compileRaw().document.flex, active.document.flex)
  receipt.verification = 'recheck'
  assert.deepEqual(compileRaw().document.flex, [])
  receipt.verification = 'verified'
  receipt.suspended = true
  assert.deepEqual(compileRaw().document.flex, [])
  Object.assign(raw.routes.vertex[id].features.cacheOptimization, {
    official: 'unsupported',
    source: raw.sources[0],
    checkedAt: raw.asOf,
  })
  assert.equal(compileRaw().document.vertex[id].cacheOptimization, false)
})

test('the source produces exactly one JSON file for each supported client generation', async () => {
  assert.ok(Buffer.byteLength(output) <= referenceLimit)
  assert.deepEqual(JSON.parse(output), document)
  assert.ok(Object.keys(document.openrouter.models).length > 0)
  for (const version of [previous, legacy]) assert.ok(!Object.hasOwn(version, 'openrouter'))
  assert.equal(document.version, 3)
  assert.equal(previous.version, 2)
  assert.equal(previous.revision, document.revision)
  assert.equal(previous.asOf, document.asOf)
  assert.equal(legacy.version, 1)
  assert.equal(legacy.revision, document.revision)
  assert.equal(legacy.asOf, document.asOf)
  assert.ok(!legacyOutput.includes('"searchChat"'))
  assert.ok(!previousOutput.includes('"cacheOptimization"'))
  assert.ok(!legacyOutput.includes('"cacheOptimization"'))
  assert.deepEqual(previousSchema.parse(previous), previous)
  assert.deepEqual(legacySchema.parse(legacy), legacy)
  assert.throws(() => legacySchema.parse({ ...document, version: 1 }))
  assert.throws(() => compile(legacyOutput))
  assert.throws(() => compile(previousOutput))
  const temp = join(import.meta.dirname, '.wrangler')
  await mkdir(temp, { recursive: true })
  await using dir = await mkdtempDisposable(join(temp, 'catalog-'))
  await writeFile(join(dir.path, 'model-catalog.json'), source)
  const config = { workersCI: true, branch: 'catalog', request: mockPublished(legacy, previous, document) }
  await assert.rejects(build(dir.path, { ...config, branch: 'main' }), /catalog 브랜치/)
  await build(dir.path, config)
  const dist = join(dir.path, 'dist')
  assert.deepEqual((await readdir(dist)).sort(), [legacyFile, previousFile, referenceFile])
  assert.equal(await readFile(join(dist, referenceFile), 'utf8'), output)
  assert.equal(await readFile(join(dist, previousFile), 'utf8'), previousOutput)
  assert.equal(await readFile(join(dist, legacyFile), 'utf8'), legacyOutput)
  await writeFile(join(dist, 'old.json'), '{}')
  await assert.rejects(build(dir.path, config), /old.json/)
})

test('Flex verification is independent from prices and stays out of older formats', () => {
  const flex = [
    { provider: 'google', model: 'sample', verifiedAt: document.asOf },
    { provider: 'openai', model: 'sample', verifiedAt: '2026-01-01' },
    { provider: 'openrouter', model: 'org/sample', verifiedAt: document.asOf },
  ]
  const result = compileDocument({ ...document, flex })
  assert.deepEqual(JSON.parse(result.output).flex, flex)
  assert.equal(result.previousOutput, previousOutput)
  assert.equal(result.legacyOutput, legacyOutput)
  assert.equal(Object.hasOwn(previous, 'flex'), false)
  assert.equal(Object.hasOwn(legacy, 'flex'), false)
  assert.throws(() => previousSchema.parse({ ...previous, flex: [] }))
  assert.throws(() => legacySchema.parse({ ...legacy, flex: [] }))
  assert.deepEqual(compileDocument({ ...document, flex: [] }).document.flex, [])
  assert.equal(compileDocument({ ...document, flex: undefined }).document.flex, undefined)
})

test('Flex verification rejects ambiguous model IDs, duplicates and unverified dates', () => {
  const grant = { provider: 'google', model: 'example', verifiedAt: document.asOf }
  for (const flex of [
    true,
    {},
    [grant, { ...grant, verifiedAt: '2026-01-02' }],
    [{ ...grant, model: 'example-*' }],
    [{ ...grant, model: 'models/example' }],
    [{ ...grant, provider: 'openai', model: 'org/example' }],
    [{ ...grant, provider: 'openrouter' }],
    [{ ...grant, provider: 'openrouter', model: 'org/example:free' }],
    [{ ...grant, provider: 'openrouter', model: 'org/../example' }],
    [{ ...grant, provider: 'vertex' }],
    [{ ...grant, model: '' }],
    [{ ...grant, model: 'x'.repeat(201) }],
    [{ ...grant, verifiedAt: '2026-02-29' }],
    [{ ...grant, verifiedAt: '9999-12-31' }],
    [{ ...grant, officialAt: document.asOf }],
    [{ provider: 'google', model: 'example', officialAt: '9999-12-31' }],
    [{ ...grant, verifiedAt: undefined }],
    [{ ...grant, endpoint: 'https://example.org' }],
  ])
    assert.throws(() => compileDocument({ ...document, flex }), JSON.stringify(flex))
})

test('only global Vertex can declare a tested cache mode or withdraw it explicitly', () => {
  const verified = { mode: 'interactions', verifiedAt: document.asOf }
  for (const value of [false, verified]) {
    for (const group of ['google', 'vertexRegional', 'openai', 'anthropic']) {
      const invalid = structuredClone(document)
      invalid[group].example = { cacheOptimization: value }
      assert.throws(() => compileDocument(invalid))
    }
    const doc = structuredClone(document)
    doc.vertex.example = { cacheOptimization: value }
    doc.vertex['dated-only'] = { asOf: doc.asOf, cacheOptimization: value }
    doc.vertex['with-limits'] = { cacheOptimization: value, maxOutput: 500 }
    doc.vertex['with-search'] = { cacheOptimization: value, searchChat: false }
    const next = compileDocument(doc)
    assert.deepEqual(next.document, doc)
    assert.throws(() => previousSchema.parse({ ...doc, version: 2 }))
    assert.throws(() => legacySchema.parse({ ...legacy, vertex: { example: doc.vertex.example } }))
    assert.deepEqual(JSON.parse(next.previousOutput).vertex, {
      ...previous.vertex,
      'with-limits': { maxOutput: 500 },
      'with-search': { searchChat: false },
    })
    assert.deepEqual(JSON.parse(next.legacyOutput).vertex, {
      ...legacy.vertex,
      'with-limits': { maxOutput: 500 },
    })
  }
  for (const value of [
    true,
    null,
    {},
    { mode: 'interactions' },
    { ...verified, mode: 'unknown' },
    { ...verified, verifiedAt: '2026-02-29' },
    { ...verified, verifiedAt: '9999-12-31' },
    { ...verified, officialAt: document.asOf },
    { mode: 'interactions', officialAt: '9999-12-31' },
    { ...verified, endpoint: 'https://example.org' },
  ]) {
    const vertex = { example: { cacheOptimization: value } }
    assert.throws(() => compileDocument({ ...document, vertex }))
  }
  const vertex = { 'model-*': { cacheOptimization: verified } }
  assert.throws(() => compileDocument({ ...document, vertex }))
  const incompatible = { cacheOptimization: { mode: 'interactions', officialAt: document.asOf } }
  assert.throws(() => compileDocument({ ...document, vertex: { 'gemini-3-example': incompatible } }))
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
  assert.deepEqual(JSON.parse(compileDocument(original).legacyOutput), legacy)
  const next = compileDocument(doc)
  assert.deepEqual(next.document, doc)
  assert.deepEqual(JSON.parse(next.legacyOutput), legacy)
})

test('search is limited to Google routes with a validated unit price or an explicit opt-out', () => {
  const searchChat = { billing: 'query', unitUsd: 0.014 }
  for (const group of ['openai', 'anthropic']) {
    for (const value of [false, searchChat]) {
      const entry = { maxOutput: 100, searchChat: value }
      assert.throws(() => compileDocument({ ...first, [group]: { example: entry } }))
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
    assert.throws(() => compileDocument({ ...first, google }))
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
    assert.throws(() => compileDocument({ ...first, google: { ...first.google, example: row } }))
  const many = Object.fromEntries(
    Array.from({ length: 3000 }, (_, i) => ['model-' + i + '-'.repeat(185), { levels: ['low'] }]),
  )
  assert.throws(() => compileDocument({ ...first, openai: many }), /512 KiB/)
})

function mockPublished(v1, v2, v3) {
  return async (url, options) => {
    const key = url.match(/^https:\/\/catalog\.echoai\.cftm\.net\/model-catalog-v([123])\.json$/)?.[1]
    assert.ok(key)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.deepEqual(options.headers, { Accept: 'application/json' })
    const current = [null, v1, v2, v3][key]
    return current instanceof Response ? current : Response.json(current)
  }
}

test('production checks all three revisions, including changes that only affect search', async () => {
  const prior = { ...legacy, revision: 2 }
  const v2 = { ...previous, revision: 2 }
  const request = mockPublished(prior, v2, second)
  await checkPublished(second, request)
  await checkPublished({ ...second, revision: 3 }, request)
  await assert.rejects(
    checkPublished(
      {
        ...second,
        revision: 3,
        openrouter: { ...second.openrouter, asOf: '2000-01-01' },
      },
      request,
    ),
    /OpenRouter/,
  )
  await assert.rejects(checkPublished({ ...second, sources: ['https://example.org/'] }, request), /revision/)
  await assert.rejects(checkPublished(first, request), /이전/)
  await assert.rejects(checkPublished({ ...second, revision: 3, asOf: '2000-01-01' }, request), /이전/)
  const altered = structuredClone(second)
  altered.vertex['new-search'] = { searchChat: { billing: 'query', unitUsd: 0.012345 } }
  await assert.rejects(checkPublished(altered, request), /revision/)
  await checkPublished({ ...altered, revision: 3 }, request)
  await assert.rejects(checkPublished(second, mockPublished({ ...prior, revision: 3 }, v2, second)), /이전/)
  await assert.rejects(checkPublished(second, mockPublished(prior, { ...v2, revision: 3 }, second)), /이전/)
  await assert.rejects(checkPublished(second, mockPublished(prior, v2, { ...second, revision: 3 })), /이전/)
})

test('adding or withdrawing cache support requires a new revision even when older clients are unaffected', async () => {
  const enabled = structuredClone(document)
  enabled.vertex.example = { cacheOptimization: { mode: 'interactions', verifiedAt: document.asOf } }
  assert.equal(compileDocument(enabled).previousOutput, previousOutput)
  const request = mockPublished(legacy, previous, document)
  await assert.rejects(checkPublished(enabled, request), /revision/)
  await checkPublished({ ...enabled, revision: document.revision + 1 }, request)
  const active = mockPublished(legacy, previous, enabled)
  const disabled = structuredClone(enabled)
  disabled.vertex.example.cacheOptimization = false
  for (const rollback of [disabled, document]) {
    await assert.rejects(checkPublished(rollback, active), /revision/)
    await checkPublished({ ...rollback, revision: document.revision + 1 }, active)
  }
})

test('only a missing v3 with validated older v1 and v2 baselines is allowed during migration', async () => {
  const prior = { ...legacy, revision: 1 }
  const v2 = { ...previous, revision: 1 }
  const absent = new Response(null, { status: 404 })
  await checkPublished(second, mockPublished(prior, v2, absent))
  await assert.rejects(checkPublished(first, mockPublished(prior, v2, absent)), /revision/)
  await assert.rejects(
    checkPublished(second, mockPublished({ ...prior, revision: 2 }, v2, absent)),
    /revision/,
  )
  await assert.rejects(
    checkPublished(second, mockPublished(prior, { ...v2, revision: 2 }, absent)),
    /revision/,
  )
  await assert.rejects(checkPublished(second, mockPublished(absent, v2, second)), /404/)
  await assert.rejects(checkPublished(second, mockPublished(prior, absent, second)), /404/)
  await assert.rejects(checkPublished(second, mockPublished(second, v2, absent)))
  await assert.rejects(checkPublished(second, mockPublished(prior, prior, absent)))
  await assert.rejects(checkPublished(second, mockPublished(prior, v2, v2)))
  await assert.rejects(
    checkPublished(second, async () => {
      throw Error('offline')
    }),
    /offline/,
  )
  for (const failed of [new Response(null, { status: 503 }), new Response('<html>'), Response.json({})]) {
    await assert.rejects(checkPublished(second, mockPublished(failed.clone(), v2, second)))
    await assert.rejects(checkPublished(second, mockPublished(prior, failed.clone(), second)))
    await assert.rejects(checkPublished(second, mockPublished(prior, v2, failed.clone())))
  }
})
