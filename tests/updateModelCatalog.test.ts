import assert from 'node:assert/strict'
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const url = 'https://openrouter.ai/api/v1/models'
const now = new Date('2026-12-29T16:00:00Z')
const curated = {
  features: { flex: { official: 'unknown', verification: 'pending' } },
  pricing: { flex: { input: 3, output: 12 }, flexValidUntil: '2027-01-31' },
}
const source = {
  format: 1,
  revision: 4,
  asOf: '2026-12-29',
  openrouterAsOf: '2026-12-15',
  unit: 'USD per million text tokens, standard streaming',
  sources: [url, 'https://example.org/pricing'],
  googleAliases: { alias: 'writer' },
  routes: {
    google: { writer: { levels: ['low'] } },
    openai: {},
    anthropic: {},
    vertex: {},
    vertexRegional: {},
    openrouter: {
      'org/writer': {
        ...curated,
        contextWindow: 1024,
        pricing: { ...curated.pricing, standard: { input: 4, output: 5 } },
      },
    },
  },
}
const writer = {
  id: 'org/writer',
  architecture: { output_modalities: ['text'] },
  context_length: 8192,
  top_provider: { context_length: 4096, max_completion_tokens: 2048 },
  pricing: { prompt: '0.000006', completion: '0.000024', input_cache_read: '0', request: '0.01' },
}

function fixture() {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'echo-router-update-'))
  const path = join(dir.path, 'model-catalog.json')
  writeFileSync(path, JSON.stringify(source))
  return { path, [Symbol.dispose]: () => dir.remove() }
}

test('refresh only updates the requested OpenRouter snapshot and preserves manual verification and Flex prices', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('network disabled'))
  const { updateModelCatalog } = await import('../scripts/update-model-catalog.ts')
  using file = fixture()
  await updateModelCatalog(file.path, {
    now,
    request: async (target, options) => {
      assert.equal(target, url)
      assert.equal(options?.redirect, 'error')
      assert.equal(options?.credentials, 'omit')
      assert.deepEqual(options?.headers, { Accept: 'application/json' })
      return Response.json({ data: [writer] })
    },
  })
  assert.deepEqual(JSON.parse(readFileSync(file.path, 'utf8')), {
    ...source,
    revision: 5,
    asOf: '2026-12-30',
    openrouterAsOf: '2026-12-30',
    routes: {
      ...source.routes,
      openrouter: {
        'org/writer': {
          features: curated.features,
          contextWindow: 4096,
          maxOutput: 2048,
          pricing: {
            ...curated.pricing,
            standard: { input: 6, output: 24, cacheRead: 0, request: 0.01 },
          },
        },
      },
    },
  })
})

test('text aliases and variants retain exact IDs, without inheriting manual fields or treating unknown prices as free', async () => {
  const { updateModelCatalog } = await import('../scripts/update-model-catalog.ts')
  using file = fixture()
  const data = [
    { ...writer, pricing: { prompt: '-1', completion: '-1', request: '0', input_cache_read: '0' } },
    { ...writer, id: 'org/writer:free', pricing: { prompt: '0', completion: '0' } },
    { ...writer, id: '~org/writer-latest:tee', pricing: undefined },
    { ...writer, id: 'org/painter', architecture: { output_modalities: ['image'] } },
  ]
  await updateModelCatalog(file.path, { now, request: async () => Response.json({ data }) })
  const rows = JSON.parse(readFileSync(file.path, 'utf8')).routes.openrouter
  const caps = { contextWindow: 4096, maxOutput: 2048 }
  assert.deepEqual(rows, {
    'org/writer': { ...caps, ...curated },
    'org/writer:free': { ...caps, pricing: { standard: { input: 0, output: 0 } } },
    '~org/writer-latest:tee': caps,
  })
})

test('a bundled output, bad source or newer catalog is rejected before fetching or writing', async () => {
  const { updateModelCatalog } = await import('../scripts/update-model-catalog.ts')
  using file = fixture()
  const request = async () => assert.fail('invalid target must be rejected first')
  for (const change of [
    { format: undefined, version: 3 },
    { routes: {} },
    { routes: { ...source.routes, google: undefined } },
    { unit: 'USD per token' },
    { googleAliases: null },
    { revision: Number.MAX_SAFE_INTEGER },
    { asOf: '2026-12-31' },
    { openrouterAsOf: '2026-12-31' },
    { sources: ['https://example.org/other'] },
  ]) {
    const input = JSON.stringify({ ...source, ...change })
    writeFileSync(file.path, input)
    await assert.rejects(updateModelCatalog(file.path, { now, request }), /원고/)
    assert.equal(readFileSync(file.path, 'utf8'), input)
  }
})

test('the publisher must review missing models before a partial snapshot can remove existing metadata', async () => {
  const { updateModelCatalog } = await import('../scripts/update-model-catalog.ts')
  using file = fixture()
  const original = readFileSync(file.path, 'utf8')
  for (const data of [[], [{ ...writer, id: 'org/replacement' }], [{ ...writer, id: 'org/writer:free' }]]) {
    await assert.rejects(
      updateModelCatalog(file.path, { now, request: async () => Response.json({ data }) }),
      /org\/writer/,
    )
    assert.equal(readFileSync(file.path, 'utf8'), original)
  }
})

test('invalid text IDs, incomplete pricing and malformed records cannot replace a valid snapshot', async () => {
  const { updateModelCatalog } = await import('../scripts/update-model-catalog.ts')
  using file = fixture()
  const original = readFileSync(file.path, 'utf8')
  for (const data of [
    [writer, writer],
    [writer, { ...writer, id: 'org/../other' }],
    [writer, { ...writer, id: 'org/writer:*' }],
    [writer, { ...writer, id: 'https://example.org/x' }],
    [{ ...writer, context_length: '8k' }],
    [{ ...writer, pricing: { prompt: '0.001' } }],
    [{ ...writer, pricing: { prompt: 'oops', completion: '0.01' } }],
    [{ ...writer, pricing: { prompt: '1e-999', completion: '0' } }],
    [{ ...writer, pricing: { prompt: '0', completion: '0', input_cache_read: 'bad' } }],
    [{ id: writer.id, architecture: writer.architecture }],
  ]) {
    await assert.rejects(updateModelCatalog(file.path, { now, request: async () => Response.json({ data }) }))
    assert.equal(readFileSync(file.path, 'utf8'), original)
  }
})

test('truncated, oversized and non-JSON downloads leave the source file intact', async () => {
  const { updateModelCatalog } = await import('../scripts/update-model-catalog.ts')
  using file = fixture()
  const original = readFileSync(file.path, 'utf8')
  const body = { data: [writer] }
  for (const response of [
    Response.json(body, { status: 206 }),
    Response.json(body, { status: 500 }),
    Response.json(body, { headers: { 'content-length': '999999999' } }),
    Response.json({ ...body, note: 'x'.repeat(4_000_000) }),
    new Response(JSON.stringify(body)),
    new Response('{"data":[', { headers: { 'content-type': 'application/json' } }),
  ]) {
    await assert.rejects(updateModelCatalog(file.path, { now, request: async () => response }))
    assert.equal(readFileSync(file.path, 'utf8'), original)
  }
})

test('a concurrent manual edit made during a refresh survives', async () => {
  const { updateModelCatalog } = await import('../scripts/update-model-catalog.ts')
  using file = fixture()
  const newer = JSON.stringify({ ...source, revision: 6 })
  await assert.rejects(
    updateModelCatalog(file.path, {
      now,
      request: async () => {
        writeFileSync(file.path, newer)
        return Response.json({ data: [writer] })
      },
    }),
    /변경/,
  )
  assert.equal(readFileSync(file.path, 'utf8'), newer)
})
