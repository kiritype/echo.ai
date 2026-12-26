import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { generate, inspectModels } from '../server/models/providers.ts'
import type { ModelConfig } from '../shared/models/config.ts'
import { modelSchema, settingsSchema } from '../server/storage/schema.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'
import type { TokenUsage } from '../shared/chat/tokenReceipt.ts'

const config: ModelConfig = {
  provider: 'openai',
  apiKey: 'mock',
  baseUrl: '',
  model: 'gpt-5',
  temperature: 0.6,
  maxTokens: 1200,
}

function stream(...packets: object[]) {
  return new Response(packets.map((packet) => 'data: ' + JSON.stringify(packet) + '\n\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  })
}

async function run(t: TestContext, reply: Response, changes: Partial<ModelConfig> = {}) {
  const usage: TokenUsage[] = []
  let request!: Request
  const stub = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    request = new Request(url, init)
    return reply
  })
  try {
    const result = await generate(
      { ...config, ...changes },
      'system',
      [{ role: 'user', content: 'question' }],
      () => {},
      undefined,
      undefined,
      (counts) => usage.push(counts),
    )
    assert.equal(result, 'answer')
    return { usage, body: await request.json() }
  } finally {
    stub.mock.restore()
  }
}

test('OpenAI asks for terminal usage and reports only final counts, excluding reasoning from the answer', async (t) => {
  const { usage, body } = await run(
    t,
    stream(
      { choices: [{ delta: { reasoning_content: 'private' } }], usage: null },
      { choices: [{ delta: { content: 'answer' }, finish_reason: 'stop' }] },
      {
        choices: [],
        usage: {
          prompt_tokens: 120,
          completion_tokens: 70,
          completion_tokens_details: { reasoning_tokens: 41 },
        },
      },
    ),
  )
  assert.deepEqual(body.stream_options, { include_usage: true })
  assert.deepEqual(usage, [{ input: 120, output: 70, reasoning: 41, visible: 29 }])
})

test('Claude merges the initial input including cache with final cumulative output, not deltas', async (t) => {
  const { usage } = await run(
    t,
    stream(
      {
        type: 'message_start',
        message: {
          usage: {
            input_tokens: 12,
            cache_creation_input_tokens: 300,
            cache_read_input_tokens: 140,
            output_tokens: 1,
          },
        },
      },
      { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'private' } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: 'answer' } },
      { type: 'message_delta', usage: { output_tokens: 8 } },
      { type: 'message_delta', usage: { output_tokens: 41, output_tokens_details: { thinking_tokens: 10 } } },
      { type: 'message_stop' },
    ),
    { provider: 'anthropic' },
  )
  assert.deepEqual(usage, [{ input: 452, cacheRead:140, cacheWrite:300, output: 41, reasoning: 10, visible: 31 }])
})

test('Gemini reports candidates separately from thoughts and includes cache in prompt tokens', async (t) => {
  const { usage } = await run(
    t,
    stream(
      { usageMetadata: { promptTokenCount: 147, cachedContentTokenCount: 31 } },
      {
        candidates: [
          {
            content: { parts: [{ thought: true, text: 'private' }, { text: 'answer' }] },
            finishReason: 'STOP',
          },
        ],
      },
      { usageMetadata: { candidatesTokenCount: 12, thoughtsTokenCount: 44, totalTokenCount: 203 } },
    ),
    { provider: 'google' },
  )
  assert.deepEqual(usage, [{ input: 147, cacheRead:31, output: 56, reasoning: 44, visible: 12 }])
})

test('LM Studio requests usage while other compatible APIs stay untouched and unknown reasoning stays unknown', async (t) => {
  const response = () =>
    Response.json({
      choices: [{ message: { content: 'answer' } }],
      usage: { prompt_tokens: 56, completion_tokens: 29 },
    })
  for (const provider of ['lmstudio', 'strata', 'custom', 'openrouter'] as const) {
    const { usage, body } = await run(t, response(), {
      provider,
      baseUrl: provider === 'custom' ? 'https://example.org/v1' : '',
    })
    assert.deepEqual(body.stream_options, provider === 'lmstudio' ? { include_usage: true } : undefined)
    assert.deepEqual(usage, [{ input: 56, output: 29 }])
  }
})

test('missing or inconsistent counters never substitute zero for unknown usage', async (t) => {
  const answer = (usage?: object) => Response.json({ choices: [{ message: { content: 'answer' } }], usage })
  assert.deepEqual((await run(t, answer())).usage, [])
  const reply = (reasoning: number) =>
    answer({
      prompt_tokens: -2,
      completion_tokens: 70,
      completion_tokens_details: { reasoning_tokens: reasoning },
    })
  assert.deepEqual((await run(t, reply(0))).usage, [{ output: 70, reasoning: 0, visible: 70 }])
  assert.deepEqual((await run(t, reply(99))).usage, [{ output: 70 }])
  const { usage } = await run(
    t,
    stream(
      { usageMetadata: { promptTokenCount: 147, totalTokenCount: 147 } },
      {
        candidates: [{ content: { parts: [{ text: 'answer' }] }, finishReason: 'STOP' }],
        usageMetadata: { candidatesTokenCount: 12 },
      },
    ),
    { provider: 'google' },
  )
  assert.deepEqual(usage, [{ input: 147, visible: 12 }])
})

test('a blocked terminal response reports its own usage once, never a partial or cancelled stream', async (t) => {
  const provisional = {
    choices: [{ delta: { content: 'part' } }],
    usage: {
      prompt_tokens: 11,
      completion_tokens: 7,
      completion_tokens_details: { reasoning_tokens: 0 },
    },
  }
  const filtered = {
    choices: [{ finish_reason: 'content_filter' }],
    usage: { prompt_tokens: 11, completion_tokens: 24, completion_tokens_details: { reasoning_tokens: 23 } },
  }
  const replies = [
    Response.json({ promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 15 } }),
    stream(provisional, filtered),
    stream(provisional, { type: 'error' }),
    stream(provisional),
    stream({ ...provisional, choices: [{ delta: { content: 'part' }, finish_reason: 'stop' }] }),
  ]
  t.mock.method(globalThis, 'fetch', async () => replies.shift()!)
  const usage: TokenUsage[] = []
  const invoke = (provider: ModelConfig['provider'], control?: AbortController) =>
    generate(
      { ...config, provider },
      '',
      [],
      () => control?.abort(),
      control?.signal,
      undefined,
      (counts) => usage.push(counts),
    )
  await assert.rejects(invoke('google'), /제한/)
  assert.deepEqual(usage.splice(0), [{ input: 15 }])
  await assert.rejects(invoke('openrouter'), /필터/)
  assert.deepEqual(usage.splice(0), [{ input: 11, output: 24, reasoning: 23, visible: 1 }])
  await assert.rejects(invoke('openrouter'), /오류/)
  await assert.rejects(invoke('openai'), /연결/)
  await assert.rejects(invoke('openai', new AbortController()), { name: 'AbortError' })
  assert.deepEqual(usage, [])
})

test('new output totals without details cannot inherit the previous frame’s zero reasoning count', async (t) => {
  const { usage } = await run(
    t,
    stream(
      {
        choices: [],
        usage: {
          prompt_tokens: 140,
          completion_tokens: 0,
          completion_tokens_details: { reasoning_tokens: 0 },
        },
      },
      { choices: [{ delta: { content: 'answer' }, finish_reason: 'stop' }] },
      { choices: [], usage: { completion_tokens: 100 } },
    ),
  )
  assert.deepEqual(usage, [{ input: 140, output: 100 }])
  const claude = await run(
    t,
    stream(
      { type: 'content_block_delta', delta: { type: 'text_delta', text: 'answer' } },
      { type: 'message_delta', usage: { output_tokens: 9, output_tokens_details: { thinking_tokens: 8 } } },
      { type: 'message_delta', usage: { output_tokens: 100 } },
      { type: 'message_stop' },
    ),
    { provider: 'anthropic' },
  )
  assert.deepEqual(claude.usage, [{ output: 100 }])
  const google = await run(
    t,
    stream(
      { usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 0, thoughtsTokenCount: 0 } },
      {
        candidates: [{ content: { parts: [{ text: 'answer' }] }, finishReason: 'STOP' }],
        usageMetadata: { candidatesTokenCount: 5, totalTokenCount: 107 },
      },
    ),
    { provider: 'google' },
  )
  assert.deepEqual(google.usage, [{ input: 30, output: 77, visible: 5 }])
})

test('OpenRouter supports an explicit reasoning budget only in place of effort, inside the output limit', async (t) => {
  const model = 'example/thinking'
  const provider = 'openrouter'
  const capabilities = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      data: [
        {
          id: model,
          reasoning: { supports_max_tokens: true, mandatory: true, supported_efforts: ['medium', 'high'] },
        },
        { id: 'other', reasoning: { supports_max_tokens: false } },
      ],
    }),
  )
  const [enabled, other] = await inspectModels({ ...config, model, provider })
  capabilities.mock.restore()
  assert.equal(enabled.routerBudget, true)
  assert.deepEqual(enabled.routerOptions, ['provider', 'medium', 'high'])
  assert.equal(other.routerBudget, undefined)
  const cfg = modelSchema.parse({ ...config, provider, model, routerReasoning: 512 })
  const reply = () => Response.json({ choices: [{ message: { content: 'answer' } }] })
  const { body } = await run(t, reply(), cfg)
  assert.deepEqual(body.reasoning, { max_tokens: 512 })
  assert.equal(body.max_tokens, 1200)
  const changed = await run(t, reply(), { ...cfg, routerReasoning: 'medium' })
  assert.deepEqual(changed.body.reasoning, { effort: 'medium' })
  await assert.rejects(run(t, reply(), { ...cfg, maxTokens: 512 }), /추론.*한도/)
})

test('saving settings rejects a reasoning budget exceeding the active role limit, even outside model settings', () => {
  const model = { ...config, provider: 'openrouter', routerReasoning: 1024 }
  const initial = {
    userName: '테스트',
    persona: '',
    chat: model,
    memory: model,
    separate: false,
    interval: 0,
    contextSize: 6000,
    memorySize: 4096,
  }
  const small = { ...model, maxTokens: 512 }
  const chat = settingsSchema.safeParse({ ...initial, chat: small })
  assert.equal(chat.success, false)
  assert.deepEqual(chat.error!.issues[0].path, ['chat', 'routerReasoning'])
  assert.match(chat.error!.issues[0].message, /대화.*추론.*총 출력/)
  const inactive = { ...initial, memory: { ...model, maxTokens: 1024 } }
  assert.ok(settingsSchema.safeParse(inactive).success)
  const memory = settingsSchema.safeParse({ ...inactive, separate: true })
  assert.equal(memory.success, false)
  assert.deepEqual(memory.error!.issues[0].path, ['memory', 'routerReasoning'])
  assert.match(memory.error!.issues[0].message, /기억.*추론.*총 출력/)
  assert.ok(settingsSchema.safeParse({ ...initial, chat: { ...small, routerReasoning: 'low' } }).success)
  assert.ok(settingsSchema.safeParse({ ...initial, chat: { ...small, provider: 'google' } }).success)
  assert.ok(settingsSchema.safeParse({ ...initial, chat: { ...small, routerReasoning: 511 } }).success)
})

test('Google and Vertex send the chosen thinking level only to supported Gemini text models', async (t) => {
  const reply = () =>
    Response.json({
      candidates: [{ content: { parts: [{ text: 'answer' }] } }],
      usageMetadata: { promptTokenCount: 11, thoughtsTokenCount: 0, candidatesTokenCount: 7 },
    })
  for (const cfg of [
    { provider: 'google', model: 'models/gemini-3.1-pro-preview' },
    { provider: 'vertex', model: 'google/gemini-4-carbon', baseUrl: vertexUrl('echo-example', 'global') },
  ]) {
    const saved = modelSchema.parse({ ...config, ...cfg, reasoningEffort: 'low' })
    const { body, usage } = await run(t, reply(), saved)
    assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: 'LOW' })
    assert.equal(body.generationConfig.maxOutputTokens, 1200)
    assert.deepEqual(usage, [{ input: 11, output: 7, reasoning: 0, visible: 7 }])
    const legacy = await run(t, reply(), { ...saved, model: 'gemini-2.5-flash' })
    assert.equal(legacy.body.generationConfig.thinkingConfig, undefined)
  }
})

test('AI Studio sends all five Helium levels, preserves provider defaults and filters stale levels', async (t) => {
  const reply = () => Response.json({ candidates: [{ content: { parts: [{ text: 'answer' }] } }] })
  for (const model of ['gemini-helium', 'gemini-4-helium', 'models/gemini-4-helium']) {
    const google = { ...config, provider: 'google' as const, model }
    const initial = await run(t, reply(), google)
    assert.equal(initial.body.generationConfig.thinkingConfig, undefined)
    for (const reasoningEffort of ['minimal', 'low', 'medium', 'high', 'xhigh']) {
      const saved = modelSchema.parse({ ...google, reasoningEffort })
      const { body } = await run(t, reply(), saved)
      assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: reasoningEffort.toUpperCase() })
      assert.equal(body.generationConfig.maxOutputTokens, google.maxTokens)
    }
  }
  for (const model of ['gemini-4-carbon', 'gemini-helium-preview', 'gemini-4-helium-custom']) {
    const { body } = await run(t, reply(), { provider: 'google', model, reasoningEffort: 'minimal' })
    assert.equal(body.generationConfig.thinkingConfig, undefined)
  }
  const openai = await run(t, Response.json({ choices: [{ message: { content: 'answer' } }] }), {
    reasoningEffort: 'xhigh',
  })
  assert.equal(openai.body.reasoning_effort, undefined)
})

test('OpenAI applies effort without inflating the completion budget or sending it to unrelated models', async (t) => {
  const reply = () => Response.json({ choices: [{ message: { content: 'answer' } }] })
  const { body } = await run(t, reply(), { reasoningEffort: 'high' })
  assert.equal(body.reasoning_effort, 'high')
  assert.equal(body.max_completion_tokens, 1200)
  for (const model of ['gpt-4.1', 'gpt-5-chat-latest', 'gpt-5-pro']) {
    const { body } = await run(t, reply(), { model, reasoningEffort: 'high' })
    assert.equal(body.reasoning_effort, undefined)
  }
})
