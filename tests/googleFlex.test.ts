import { strict as assert } from 'node:assert'
import test from 'node:test'
import { googleFlex } from '../server/models/googleFlex.ts'
import { createFlexCatalog } from '../server/models/flexCatalog.ts'
import { cacheModels, modelInfo } from '../shared/models/modelCatalog.ts'
import { defaultPrompts, type ModelConfig, type ModelOption, type Settings } from '../shared/types.ts'

const at = Date.UTC(2026, 11, 31, 23, 59, 59, 999)
const support = `# Flex
## Supported models {#supported-models}

| Model | Flex inference |
| --- | :---: |
| [Text](/docs/models/gemini-test) | ✔️ |
| [New](/docs/models/gemini-new) | ✓ |
| [Voice](/docs/models/gemini-new-tts) | ✔️ |
| [Image](/docs/models/gemini-image-preview) | ✔️ |
| [Unavailable](/docs/models/gemini-off) | ❌ |

## Other
| [Other](/docs/models/gemini-other) | ✔️ |`
const heading = '## Text {#gemini-test}\n'
const row = (tag: string, feature: string, value: string) =>
  '<tr>' + [feature, '$0', value].map((s) => '<' + tag + '>\n' + s + '\n</' + tag + '>').join('') + '</tr>'
const table = (tier: string, input: string, output: string, read: string) =>
  tier +
  '\n\n<table>\n<thead>' +
  row('th', 'Feature', 'Paid Tier, per 1M tokens in USD') +
  '</thead>\n<tbody>\n' +
  row('th', 'Input price', input) +
  row('td', 'Output price (including thinking tokens)', output) +
  row('td', 'Context caching price', read) +
  '</tbody></table>\n'
const standard = table('Standard', '$0.30', '$2.50', '$0.03')
const flex = table(
  'Flex',
  '$0.15 (text / image / video / audio)',
  '$1.25',
  '$0.02   \n$1.00 / 1,000,000 tokens per hour (storage price)',
)

test('only checked text models are supported, with paid prices parsed independently from nearby tiers', () => {
  const pricing =
    heading +
    standard +
    table('Batch', '$0.1', '$1', '$0.01') +
    flex +
    table('Priority', '$2', '$12', '$0.1') +
    '## Unlisted {#gemini-unlisted}\n' +
    flex
  const quotes = googleFlex(support, pricing, at)
  assert.deepEqual(Array.from(quotes ?? []), [
    [
      'gemini-test',
      {
        standard: { input: 0.3, output: 2.5, cacheRead: 0.03 },
        rates: { input: 0.15, output: 1.25, cacheRead: 0.02 },
      },
    ],
    ['gemini-new', {}],
  ])
})

test('a fresh Google quote updates both exact Helium IDs and supersedes old missing prices', async (t) => {
  const docs = support.replace('gemini-test', 'gemini-helium')
  const pricing = heading.replace('gemini-test', 'gemini-helium') + standard + flex
  t.mock.method(
    globalThis,
    'fetch',
    async (url: string) => new Response(url.endsWith('pricing.md') ? pricing : docs),
  )
  const config: ModelConfig = {
    provider: 'google',
    connectionId: 'studio',
    model: 'gemini-4-helium',
    baseUrl: '',
    apiKey: '',
    temperature: 1,
    maxTokens: 8000,
  }
  const options: ModelOption[] = ['gemini-4-helium', 'gemini-helium', 'gemini-helium-custom'].map((id) => ({
    id,
  }))
  const saved: Settings = {
    ...defaultPrompts,
    userName: '테스트',
    persona: '',
    chat: config,
    memory: config,
    separate: false,
    interval: 1,
    contextSize: 16384,
    memorySize: 8192,
    connections: [{ ...config, id: 'studio', name: 'Studio' }],
    modelCatalog: [
      {
        connectionId: 'studio',
        model: config.model,
        info: { flex: { provider: 'google', checkedAt: '2026-12-20', supported: false } },
      },
    ],
  }
  const catalog = createFlexCatalog()
  const result = await catalog.refresh(config, options, [], new AbortController().signal)
  assert.equal(result.partial, false)
  const next = { ...saved, modelCatalog: cacheModels(saved, { studio: { options } }) }
  catalog.validate(next, saved)
  for (const option of options.slice(0, 2)) {
    const route = { ...config, model: option.id }
    const info = modelInfo(next, route)
    assert.deepEqual(info.rates, modelInfo(saved, route, option).rates)
    assert.equal(info.flex?.supported, true)
    assert.equal(info.flex?.rates?.cacheRead, 0.02)
    assert.equal(info.rates?.input, 0.3)
    assert.equal(info.checkedAt, info.flex?.checkedAt)
  }
  assert.equal(options[2].info?.flex?.supported, false)
  const withdrawn = docs.replace('gemini-off', 'gemini-4-helium')
  const explicit = googleFlex(withdrawn, pricing, at)
  assert.ok(explicit)
  assert.ok(explicit.has('gemini-helium'))
  assert.equal(explicit.has('gemini-4-helium'), false)
})

test('text, implicit caching and identical Standard read rates exclude audio and storage prices', () => {
  const pricing =
    heading +
    table('Standard', '$0.50', '$3.00', '$0.05 Implicit caching only') +
    table(
      'Flex',
      '$0.25 (text / image / video)<br>$0.50 (audio)',
      '$1.50',
      '*Same as Standard* $0.05 (text / image / video) $0.10 (audio)',
    )
  const quote = googleFlex(support, pricing, at)?.get('gemini-test')
  assert.deepEqual(quote?.rates, { input: 0.25, output: 1.5, cacheRead: 0.05 })
  assert.equal(quote?.standard?.cacheRead, 0.05)
})

test('dated prices switch together at the first UTC day after the offer, without storage fees', () => {
  const date = (a: string, b: string) => a + ' through December 31, 2026. ' + b + ' starting January 1, 2027.'
  const pricing =
    heading +
    table('Standard', date('$0.75', '$1.5'), date('$3.75', '$7.50'), date('$0.075', '$0.15')) +
    table(
      'Flex',
      date('$0.375', '$0.75'),
      date('$1.875', '$3.75'),
      date('$0.0375', '$0.075') +
        ' $0.50 / 1,000,000 tokens per hour (storage price) through December 31, 2026.',
    )
  const offer = { input: 0.375, output: 1.875, cacheRead: 0.0375 }
  const base = { input: 0.75, output: 3.75, cacheRead: 0.075 }
  const higher = { input: 1.5, output: 7.5, cacheRead: 0.15 }
  assert.deepEqual(googleFlex(support, pricing, at)?.get('gemini-test'), {
    validUntil: '2026-12-31',
    rates: offer,
    standard: base,
    nextRates: base,
    nextStandard: higher,
  })
  assert.deepEqual(googleFlex(support, pricing, at + 1)?.get('gemini-test'), {
    rates: base,
    standard: higher,
  })
  assert.equal(
    googleFlex(support, pricing.replaceAll('January 1,', 'January 4,'), at)?.get('gemini-test')?.rates,
    undefined,
  )
})

test('prompt length conditions are marked as variable and less than signs survive HTML extraction', () => {
  const pricing =
    heading +
    table(
      'Flex',
      '$1.00, prompts <= 200k tokens $2.00, prompts > 200k tokens',
      '$6.00, prompts &lt;= 200k tokens $9.00, prompts &gt; 200k',
      '*Same as Standard* $0.20, prompts <= 200k tokens $0.40, prompts > 200k',
    )
  assert.deepEqual(googleFlex(support, pricing, at)?.get('gemini-test')?.rates, {
    input: 1,
    output: 6,
    cacheRead: 0.2,
    variable: true,
  })
})

test('invalid documents do not revoke support and unfamiliar prices are never guessed', () => {
  const pricing = heading + flex
  for (const invalid of [
    '',
    '<html>blocked</html>',
    support.replace('✓', '?'),
    support.replace('gemini-off', 'gemini-new'),
    support.replace('Flex inference', 'Priority'),
  ])
    assert.equal(googleFlex(invalid, pricing, at), undefined)
  for (const invalid of [
    '',
    '<html>blocked</html>',
    heading + standard,
    pricing.replace('USD', 'EUR'),
    pricing + flex,
    pricing + pricing,
  ])
    assert.equal(googleFlex(support, invalid, at), undefined)
  for (const invalid of [
    '$12 per request',
    '$0.02 (audio)',
    '$2 $3',
    'unknown',
    '$0.25 starting January 1, 2027.',
  ])
    assert.deepEqual(
      googleFlex(support, heading + table('Flex', invalid, '$1', '$0.1'), at)?.get('gemini-test'),
      {},
    )
})
