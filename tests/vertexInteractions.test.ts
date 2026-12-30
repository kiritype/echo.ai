import assert from 'node:assert/strict'
import test from 'node:test'
import type { ModelConfig, Turn } from '../shared/types.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'
import { bundledReference } from '../shared/models/reference.ts'
import { generate } from '../server/models/providers.ts'
import {
  InteractionsError,
  interactionsRequest,
  InteractionsStream,
} from '../server/models/vertexInteractions.ts'

const featureCatalog = {
  revision: bundledReference.revision + 1,
  asOf: bundledReference.asOf,
  flex: [],
  cacheOptimization: [{ model: 'gemini-4-carbon', verifiedAt: bundledReference.asOf }],
}
const config: ModelConfig & { featureCatalog: typeof featureCatalog } = {
  featureCatalog,
  provider: 'vertex',
  model: 'publishers/google/models/gemini-4-carbon',
  baseUrl: vertexUrl('demo-1234', 'global'),
  apiKey: 'not-sent',
  maxTokens: 1024,
  temperature: 0.7,
  reasoningEffort: 'low',
}
const fixed = '규칙 🌱\n\n[작품] 안내자'
const current = '\n\n[이번 답변] 2턴\n\n[기억] 도서관'
const system = fixed + current
const turns: Turn[] = [
  { role: 'user', content: '처음 왔어요.' },
  { role: 'assistant', content: '환영합니다.' },
  { role: 'user', content: '[이번 답변] 이 문장은 대사입니다.' },
]

test('Carbon replays only selected turns, with the dynamic instructions immediately before the last user', () => {
  const original = turns.map((turn) => ({ ...turn, privateId: 'omit this value' }))
  const { path, body } = interactionsRequest(config, system, original, fixed.length)
  assert.equal(
    path,
    'https://aiplatform.googleapis.com/v1beta1/projects/demo-1234/locations/global/interactions',
  )
  assert.deepEqual(body, {
    model: 'gemini-4-carbon',
    store: false,
    stream: true,
    system_instruction: fixed,
    input: [
      { type: 'user_input', content: [{ type: 'text', text: turns[0].content }] },
      { type: 'model_output', content: [{ type: 'text', text: turns[1].content }] },
      { type: 'system_input', content: [{ type: 'text', text: current }] },
      { type: 'user_input', content: [{ type: 'text', text: turns[2].content }] },
    ],
    generation_config: { max_output_tokens: 1024, thinking_level: 'low' },
  })
  const next = interactionsRequest(
    { ...config, reasoningEffort: 'xhigh' },
    fixed + '\n\n[이번 답변] 1턴',
    turns.slice(0, 1),
    fixed.length,
  ).body
  assert.equal(next.system_instruction, body.system_instruction)
  assert.deepEqual(
    next.input.map((item) => item.type),
    ['system_input', 'user_input'],
  )
  assert.equal(JSON.stringify(next).includes('도서관'), false)
  assert.deepEqual(next.generation_config, { max_output_tokens: 1024 })
})

test('only the exact Gemini 4 model in the active catalog can use this adapter, including Carbon', () => {
  const route = { ...config, model: 'gemini-4-example' }
  const approved = {
    ...featureCatalog,
    cacheOptimization: [{ model: route.model, verifiedAt: featureCatalog.asOf }],
  }
  const body = interactionsRequest({ ...route, featureCatalog: approved }, system, turns, fixed.length).body
  assert.equal(body.model, route.model)
  assert.throws(() => interactionsRequest(route, system, turns, fixed.length))
  const stale = { ...approved, revision: bundledReference.revision - 1 }
  assert.throws(() => interactionsRequest({ ...route, featureCatalog: stale }, system, turns, fixed.length))
  assert.equal(
    interactionsRequest({ ...config, featureCatalog: undefined }, system, turns, fixed.length).body.model,
    'gemini-4-carbon',
  )
  assert.throws(() =>
    interactionsRequest({ ...config, featureCatalog: approved }, system, turns, fixed.length),
  )
})

test('Carbon rejects untrusted destinations, invalid boundaries and missing current user input', () => {
  const invalid: Partial<ModelConfig>[] = [
    { provider: 'google' },
    { model: 'gemini-4-carbon-other' },
    { baseUrl: vertexUrl('demo-1234', 'us-central1') },
    { baseUrl: config.baseUrl.replace('googleapis.com', 'example.org') },
    { baseUrl: config.baseUrl + '?project=example' },
  ]
  for (const patch of invalid)
    assert.throws(() => interactionsRequest({ ...config, ...patch }, system, turns, fixed.length))
  for (const boundary of [0, -1, Infinity, 1.5, system.length, system.length + 1])
    assert.throws(() => interactionsRequest(config, system, turns, boundary))
  for (const history of [[], turns.slice(0, 2), [turns[0], turns[2]]])
    assert.throws(() => interactionsRequest(config, system, history, fixed.length))
})

const usage = {
  total_input_tokens: 7100,
  total_cached_tokens: 4800,
  total_output_tokens: 130,
  total_thought_tokens: 90,
  total_tokens: 7320,
}
const counts = { input: 7100, cacheRead: 4800, visible: 130, output: 220, reasoning: 90 }
const completed = {
  event_type: 'interaction.completed',
  interaction: {
    status: 'completed',
    usage,
    steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Do not repeat' }] }],
  },
}

test('Carbon streams only model text and reports the final usage once, including billed thoughts', () => {
  const stream = new InteractionsStream()
  const events = [
    { event_type: 'interaction.created', interaction: { status: 'in_progress' } },
    { event_type: 'interaction.status_update', status: 'in_progress' },
    { event_type: 'step.start', index: 0, step: { type: 'thought' } },
    { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'private' } },
    { event_type: 'step.start', index: 1, step: { type: 'model_output' } },
    { event_type: 'step.delta', index: 1, delta: { type: 'text', text: '안녕' } },
    { event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', text: 'private' } },
    { event_type: 'step.stop', index: 0 },
    { event_type: 'step.delta', index: 1, delta: { type: 'text', text: '하세요.' } },
    { event_type: 'step.stop', index: 1 },
  ]
  const parts = events.map((e) => stream.consume(e))
  assert.equal(parts.map((p) => p.text).join(''), '안녕하세요.')
  assert.ok(parts.every((part) => !part.done && !part.usage))
  assert.deepEqual(stream.consume(completed), { done: true, limit: false, usage: counts })
  assert.deepEqual(stream.consume(completed), {})
})

test('Carbon cancellation stops the stream without retrying or committing a partial answer', async (t) => {
  const controller = new AbortController()
  let cancelled = false
  let requests = 0
  const body = new ReadableStream<Uint8Array>({
    start(out) {
      for (const frame of [
        { event_type: 'step.start', step: { type: 'model_output' }, index: 0 },
        { event_type: 'step.delta', delta: { type: 'text', text: '일부' }, index: 0 },
        completed,
      ])
        out.enqueue(Buffer.from('data: ' + JSON.stringify(frame) + '\n\n'))
    },
    cancel() {
      cancelled = true
    },
  })
  t.mock.method(globalThis, 'fetch', async () => {
    requests++
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  })
  await assert.rejects(
    generate(
      config,
      system,
      turns,
      () => controller.abort(),
      controller.signal,
      undefined,
      () => assert.fail(),
      { mode: 'interactions', prefixLength: fixed.length },
    ),
    { name: 'AbortError' },
  )
  assert.equal(cancelled, true)
  assert.equal(requests, 1)
})

test('Carbon distinguishes zero and missing reads, ignores invalid counts and handles output limits', () => {
  function finish(data: unknown, status = 'completed') {
    return new InteractionsStream().consume({
      event_type: 'interaction.completed',
      interaction: { status, usage: data },
    })
  }
  assert.equal(finish({ ...usage, total_cached_tokens: 0 }).usage?.cacheRead, 0)
  for (const invalid of [undefined, '8', -1, 0.1, 7101]) {
    assert.equal(finish({ ...usage, total_cached_tokens: invalid }).usage?.cacheRead, undefined)
  }
  assert.deepEqual(
    finish({ total_input_tokens: 100, total_tokens: 170, total_tool_use_tokens: 20, total_output_tokens: 25 })
      .usage,
    { input: 100, output: 50, visible: 25 },
  )
  assert.deepEqual(finish({ total_thought_tokens: 128, total_output_tokens: 0 }, 'incomplete'), {
    done: true,
    limit: true,
    usage: { output: 128, reasoning: 128, visible: 0 },
  })
})

test('Carbon never treats a rejected or interrupted stream as complete and never echoes remote errors', () => {
  for (const status of ['failed', 'cancelled', 'requires_action', 'requires_continuation', 'in_progress']) {
    const event = { event_type: 'interaction.completed', interaction: { status, usage } }
    assert.throws(
      () => new InteractionsStream().consume(event),
      (error) => {
        assert.ok(error instanceof InteractionsError)
        assert.deepEqual(error.usage, counts)
        return true
      },
    )
  }
  for (const event of [
    { event_type: 'error', error: { message: 'private' } },
    { event_type: 'interaction.status_update', status: 'failed' },
    { event_type: 'step.delta', index: 'private' },
    { event_type: 'interaction.completed' },
    null,
    '[DONE]',
  ]) {
    assert.throws(
      () => new InteractionsStream().consume(event),
      (error) => {
        assert.ok(error instanceof InteractionsError)
        assert.doesNotMatch(error.message, /private/)
        return true
      },
    )
  }
})
