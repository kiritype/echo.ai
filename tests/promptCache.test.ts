import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { generate } from '../server/models/providers.ts'
import {
  cacheOption,
  googlePaidWritesFrom,
  requestRates,
  roomCacheMode,
  type PromptCache,
} from '../shared/models/promptCache.ts'
import type { ModelConfig } from '../shared/types.ts'
import type { TokenUsage } from '../shared/chat/tokenReceipt.ts'
import { summarizeCache } from '../shared/chat/cacheUsage.ts'

const google: ModelConfig = {
  provider: 'google',
  model: 'gemini-4-carbon',
  connectionId: 'a',
  temperature: 0.8,
  maxTokens: 3000,
  apiKey: 'test',
  baseUrl: '',
}
const claude: ModelConfig = { ...google, provider: 'anthropic', model: 'claude-sonnet-4-5' }
const router: ModelConfig = { ...google, provider: 'openrouter', model: 'anthropic/' + claude.model }
const prefix = '공통 지침 📝\n\n[이번 답변] 지침 안의 문자열\n\n[사용자] 예제'
const system = prefix + '\n\n[이번 답변] 2턴 · 답변 지침\n\n기억'
const messages = [{ role: 'user' as const, content: '다음 장면' }]

async function send(
  t: TestContext,
  route: ModelConfig,
  option?: PromptCache,
  length = prefix.length,
  schema?: object,
) {
  let received = ''
  const mock = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    received = String(init.body)
    return Response.json({
      content: [{ type: 'text', text: '대답' }],
      candidates: [{ content: { parts: [{ text: '대답' }] }, finishReason: 'STOP' }],
      choices: [{ message: { content: '대답' } }],
    })
  })
  try {
    assert.equal(
      await generate(
        route,
        system,
        messages,
        () => {},
        undefined,
        schema,
        undefined,
        option ? { preference: option, prefixLength: length } : undefined,
      ),
      '대답',
    )
    return JSON.parse(received)
  } finally {
    mock.mock.restore()
  }
}

test('Gemini 4 write opt-out preserves automatic reads and applies only on the exact Google chat route', async (t) => {
  const pref = cacheOption(google)!
  assert.equal(pref.mode, 'no-write')
  const base = await send(t, google)
  assert.ok(!('cacheControl' in base))
  assert.deepEqual(await send(t, google, pref), { ...base, cacheControl: { mode: 'OFF' } })
  assert.deepEqual(await send(t, { ...google, connectionId: 'b' }, pref), base)
  assert.ok(!('cacheControl' in (await send(t, google, pref, 0, { type: 'object' }))))
  for (const route of [
    { ...google, provider: 'vertex' as const },
    { ...google, model: 'gemini-3.8-flash' },
    { ...router, model: 'google/gemini-4-carbon' },
    { ...google, provider: 'custom' as const },
  ]) {
    assert.equal(cacheOption(route), undefined)
    assert.equal(roomCacheMode(route, pref), undefined)
  }
  assert.equal(cacheOption({ ...google, model: 'models/gemini-4-neon' })?.mode, 'no-write')
})

test('Claude uses one opted-in cache point before turn-dependent system text, never in user history', async (t) => {
  for (const route of [claude, router]) {
    const pref = cacheOption(route)!
    const direct = route.provider === 'anthropic'
    const instructions = (body: any) => (direct ? body.system : body.messages[0].content)
    const body = await send(t, route, pref)
    const parts = instructions(body)
    assert.deepEqual(parts, [
      { type: 'text', text: prefix, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: system.slice(prefix.length) },
    ])
    assert.deepEqual(body.messages.slice(direct ? 0 : 1), messages)
    assert.equal(instructions(await send(t, route)), system)
    assert.equal(instructions(await send(t, route, pref, prefix.length, { type: 'object' })), system)
    assert.equal(instructions(await send(t, route, { ...pref, mode: 'no-write' })), system)
    for (const size of [0, -2, 2.5, system.length + 1])
      assert.equal(instructions(await send(t, route, pref, size)), system)
  }
})

test('Google write pricing applies only from the published date, without guessing a write count', () => {
  const rates = Object.freeze({ input: 4, cacheRead: 0.2, output: 20 })
  assert.equal(requestRates(google, rates, undefined, googlePaidWritesFrom - 1), rates)
  assert.equal(requestRates(google, rates, cacheOption(google), googlePaidWritesFrom), rates)
  assert.equal(requestRates(router, rates, undefined, googlePaidWritesFrom), rates)
  const priced = requestRates(google, rates, undefined, googlePaidWritesFrom)
  assert.equal(priced?.cacheWrite, 5)
  assert.equal(summarizeCache([{ rates: priced, usage: { input: 20000, cacheRead: 12000 } }]).saved.count, 0)
  assert.equal(
    requestRates(google, { ...rates, cacheWrite: 6 }, undefined, googlePaidWritesFrom)?.cacheWrite,
    6,
  )
})

test('streaming cache breakdowns stay attached to the correct final input total', async (t) => {
  const packets = [
    {
      choices: [{ delta: { content: '대답' } }],
      usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 50, cache_write_tokens: 25 } },
    },
    { choices: [], usage: { prompt_tokens: 99, completion_tokens: 50 } },
  ]
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(packets.map((p) => 'data: ' + JSON.stringify(p) + '\n\n').join('') + 'data: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      }),
  )
  const usage: TokenUsage[] = []
  await generate(
    router,
    system,
    messages,
    () => {},
    undefined,
    undefined,
    (x) => usage.push(x),
  )
  assert.deepEqual(usage, [{ input: 99, output: 50 }])
})
