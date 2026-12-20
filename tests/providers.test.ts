import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { DEFAULT_URLS, generate, inspectModels, listModels } from '../server/models/providers.ts'
import type { ModelConfig, Turn } from '../shared/models/config.ts'

const base: ModelConfig = {
  provider: 'lmstudio',
  apiKey: '',
  baseUrl: '',
  model: 'local-model',
  temperature: 0.75,
  maxTokens: 2048,
}
const apiKey = 'example-test-token'
const turns: Turn[] = [
  { role: 'user', content: '여긴 어디죠?' },
  { role: 'assistant', content: '방문객이군요.' },
  { role: 'user', content: '안녕하세요!' },
]
const ignore = () => {}

function mockServer(t: TestContext, ...replies: Response[]) {
  const requests: Request[] = []
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  globalThis.fetch = async (url, init) => {
    requests.push(new Request(String(url), init))
    return replies.shift()!
  }
  return requests
}

function stream(...packets: unknown[]) {
  const data = packets.map((p) => 'data: ' + (typeof p === 'string' ? p : JSON.stringify(p))).join('\r\n\r\n')
  const bytes = new TextEncoder().encode(': keepalive\r\n\r\nevent: message\r\n' + data)
  return new Response(
    new ReadableStream({
      start(controller) {
        // Split multibyte characters, field prefixes and CRLF pairs.
        for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.subarray(i, i + 3))
        controller.close()
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  )
}

test('LM Studio / Bionic sends only roles and text, streaming Korean as it arrives', async (t) => {
  const requests = mockServer(
    t,
    stream(
      { choices: [{ delta: { role: 'assistant', reasoning_content: 'hidden' } }] },
      { choices: [{ delta: { content: '어서 ' } }] },
      { choices: [{ delta: { content: '오세요 🍵' } }] },
      '[DONE]',
    ),
  )
  const chunks: string[] = []
  const messages = turns.map((turn) => ({ ...turn, localId: 'private' }))
  assert.equal(await generate(base, '안내자', messages, (text) => chunks.push(text)), '어서 오세요 🍵')
  assert.deepEqual(chunks, ['어서 ', '오세요 🍵'])
  const [request] = requests
  assert.equal(request.url, 'http://127.0.0.1:1234/v1/chat/completions')
  assert.equal(request.headers.get('authorization'), null)
  assert.equal(request.redirect, 'error')
  assert.deepEqual(await request.json(), {
    model: base.model,
    stream: true,
    temperature: base.temperature,
    max_tokens: base.maxTokens,
    messages: [{ role: 'system', content: '안내자' }, ...turns],
  })
})

test('LM Studio can disable reasoning for chat and memory without affecting other providers', async (t) => {
  const reply = () => stream({ choices: [{ delta: { content: '{}' }, finish_reason: 'stop' }] })
  const requests = mockServer(t, reply(), reply(), reply())
  const config = { ...base, disableReasoning: true }
  await generate(config, '대화', turns, ignore)
  await generate(config, '기억', turns, ignore, undefined, { type: 'object' })
  await generate({ ...config, provider: 'custom', baseUrl: DEFAULT_URLS.lmstudio }, '대화', turns, ignore)
  assert.equal((await requests[0].json()).reasoning_effort, 'none')
  const memory = await requests[1].json()
  assert.equal(memory.reasoning_effort, 'none')
  assert.equal(memory.response_format.type, 'json_schema')
  assert.equal('reasoning_effort' in (await requests[2].json()), false)
})

test('LM Studio suggests increasing the limit if generation ends before visible text', async (t) => {
  mockServer(t, stream({ choices: [{ delta: { reasoning_content: 'hidden' }, finish_reason: 'length' }] }))
  await assert.rejects(generate(base, '대화', turns, assert.fail), /출력 한도/)
})

const router: ModelConfig = {
  ...base,
  apiKey,
  provider: 'openrouter',
  model: 'meta/muse-ember-1.1:free',
  maxTokens: 3072,
}

test('OpenRouter limits reasoning on the affected free routes without changing the output budget or retrying', async (t) => {
  const reply = () =>
    stream(
      { choices: [{ delta: { reasoning: 'private' } }] },
      { choices: [{ delta: { content: '완료' }, finish_reason: 'stop' }] },
      {
        choices: [],
        usage: { completion_tokens: 107, completion_tokens_details: { reasoning_tokens: 103 } },
      },
      '[DONE]',
    )
  const cases: [ModelConfig, object | undefined][] = [
    [router, { effort: 'minimal' }],
    [{ ...router, model: 'z-ai/glm-5.3:free' }, { effort: 'low' }],
    [{ ...router, model: 'nvidia/nemotron-3.5-super-vl:free' }, { enabled: false }],
    [{ ...router, model: 'other/model' }, undefined],
    [{ ...router, model: 'meta/muse-ember-1.1' }, undefined],
    [{ ...router, routerReasoning: 'provider' }, undefined],
    [{ ...router, routerReasoning: 'low' }, { effort: 'low' }],
  ]
  const requests = mockServer(t, ...cases.map(reply))
  const deltas: string[] = []
  for (const [cfg, reasoning] of cases) {
    const answer = await generate(cfg, '', turns, (chunk) => deltas.push(chunk))
    assert.equal(answer, '완료')
    const body = await requests.at(-1)!.json()
    assert.equal(body.model, cfg.model)
    assert.equal(body.max_tokens, 3072)
    assert.deepEqual(body.reasoning, reasoning)
    assert.equal('routerReasoning' in body, false)
  }
  assert.deepEqual(
    deltas,
    cases.map(() => '완료'),
  )
  assert.equal(requests.length, cases.length)
})

test('OpenRouter options only offer supported settings and respect mandatory reasoning', async (t) => {
  mockServer(
    t,
    Response.json({
      data: [
        {
          id: 'mandatory',
          reasoning: { mandatory: true, supported_efforts: ['max', 'low', 'none', 'unknown'] },
        },
        { id: 'optional', reasoning: { mandatory: false } },
        { id: 'flexible', reasoning: { mandatory: false, supported_efforts: null } },
        { id: 'unknown' },
      ],
    }),
  )
  assert.deepEqual(
    (await inspectModels(router)).map((option) => option.routerOptions),
    [
      ['provider', 'low', 'max'],
      ['provider', 'off'],
      ['provider', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'off'],
      undefined,
    ],
  )
})

test('OpenRouter uses the last usage frame for an empty answer without exposing reasoning', async (t) => {
  const limit = { choices: [{ delta: { content: ' ' }, finish_reason: 'length' }] }
  const requests = mockServer(
    t,
    stream(
      { choices: [{ delta: { reasoning_details: [{ text: apiKey }] } }] },
      limit,
      { ...limit, usage: { completion_tokens: 3072, completion_tokens_details: { reasoning_tokens: 3070 } } },
      '[DONE]',
    ),
    Response.json({
      choices: [{ message: { content: null, reasoning: apiKey }, finish_reason: 'length' }],
      usage: { completion_tokens: 3072, completion_tokens_details: { reasoning_tokens: 3072 } },
    }),
    stream(limit, '[DONE]'),
    stream({ choices: [{ delta: { reasoning: apiKey }, finish_reason: 'stop' }] }, '[DONE]'),
  )
  for (const pattern of [/3,070.*3,072|3,072.*3,070/, /3,072.*추론|추론.*3,072/, /출력 한도/, /추론/]) {
    await assert.rejects(
      generate(router, '', turns, () => {}),
      (error: Error) => {
        assert.doesNotMatch(error.message, /example-test-token/)
        assert.match(error.message, pattern)
        return true
      },
    )
  }
  assert.equal(requests.length, 4)
})

test('OpenRouter surfaces HTTP, SSE and embedded errors and refuses to save partial failures', async (t) => {
  const error = { code: 429, message: apiKey, metadata: { error_type: 'rate_limit_exceeded', raw: apiKey } }
  const part = { choices: [{ delta: { content: '부분 답변' } }] }
  const requests = mockServer(
    t,
    Response.json({ error }, { status: 429, headers: { 'Retry-After': '17' } }),
    stream(part, { error, choices: [{ finish_reason: 'error' }] }, '[DONE]'),
    Response.json({ choices: [{ message: { content: 'partial' }, error, finish_reason: 'error' }] }),
    stream(part, { choices: [{ finish_reason: 'error' }] }, '[DONE]'),
    stream(part, { choices: [{ finish_reason: 'content_filter' }] }, '[DONE]'),
    stream(
      { error: { code: 503, message: apiKey, metadata: { error_type: 'rate_limit_exceeded' } } },
      '[DONE]',
    ),
    Response.json(
      { error: { message: 'No endpoints found matching your data policy ' + apiKey } },
      { status: 404 },
    ),
  )
  for (const pattern of [/429.*17초/, /429.*제한/, /429.*제한/, /오류/, /콘텐츠/, /제한/, /정책/]) {
    await assert.rejects(generate(router, '', turns, ignore), (error: Error) => {
      assert.doesNotMatch(error.message, /example-test-token/)
      assert.match(error.message, pattern)
      return true
    })
  }
  assert.equal(requests.length, 7)
})

const resourceError = {
  error: {
    message:
      'Failed to load model "private-model". Error: Model loading was stopped due to insufficient system resources. Continuing to load the model would likely overload your system and cause it to freeze.',
    type: 'invalid_request_error',
    param: 'model',
    code: null,
  },
}

test('LM Studio reports a safe memory hint for a blocked model load without resending the chat', async (t) => {
  const requests = mockServer(
    t,
    Response.json(resourceError, {
      status: 400,
      statusText: 'private-status',
      headers: { 'x-debug': 'private-header' },
    }),
  )
  const config = { ...base, model: 'private-model', apiKey }
  await assert.rejects(generate(config, 'private-prompt', turns, assert.fail), (error: Error) => {
    assert.match(error.message, /400/)
    assert.match(error.message, /LM Studio/)
    assert.match(error.message, /메모리/)
    assert.ok(!error.message.includes(apiKey))
    assert.doesNotMatch(
      error.message,
      /private-|x-debug|authorization|bearer|invalid_request_error|failed to load|insufficient system resources|freeze/i,
    )
    return true
  })
  assert.equal(requests.length, 1)
})

test('other providers and unknown or non-JSON LM Studio 400s retain the generic hint', async (t) => {
  const unknown = { error: { ...resourceError.error, message: 'Unknown failure ' + apiKey } }
  const cases = [
    ['openai', Response.json(resourceError, { status: 400 })],
    ['custom', Response.json(resourceError, { status: 400 })],
    ['lmstudio', Response.json(unknown, { status: 400 })],
    ['lmstudio', Response.json({ ...resourceError, extra: '가'.repeat(3000) }, { status: 400 })],
    ['lmstudio', new Response(resourceError.error.message, { status: 400 })],
    [
      'lmstudio',
      new Response('{' + apiKey, { status: 400, headers: { 'Content-Type': 'application/json' } }),
    ],
  ] as const
  const requests = mockServer(t, ...cases.map(([, response]) => response))
  const generic = '모델 서버 오류 (400). 모델 이름, 입력 길이와 생성 설정을 확인하세요.'
  for (const [provider] of cases) {
    const config = { ...base, provider, apiKey, baseUrl: DEFAULT_URLS.lmstudio }
    const before = requests.length
    await assert.rejects(generate(config, '대화', turns, assert.fail), { message: generic })
    assert.equal(requests.length, before + 1)
  }
})

test('OpenAI reasoning model uses developer instructions and completion limit', async (t) => {
  const reply = stream({ choices: [{ delta: { content: 'hi' }, finish_reason: 'stop' }] })
  const requests = mockServer(t, reply)
  await generate({ ...base, provider: 'openai', apiKey, model: 'gpt-5' }, '안내자', turns, ignore)
  const [request] = requests
  assert.equal(request.url, 'https://api.openai.com/v1/chat/completions')
  assert.equal(request.headers.get('authorization'), 'Bearer ' + apiKey)
  assert.deepEqual(await request.json(), {
    model: 'gpt-5',
    stream: true,
    max_completion_tokens: base.maxTokens,
    messages: [{ role: 'developer', content: '안내자' }, ...turns],
  })
})

test('Gemini translates roles and reads visible parts only, without query-string credentials', async (t) => {
  const requests = mockServer(
    t,
    stream(
      {
        candidates: [
          { content: { parts: [{ thought: true, text: 'hidden' }, { text: '감' }, { text: '사' }] } },
        ],
      },
      { candidates: [{ content: { parts: [{ text: '합니다' }] }, finishReason: 'STOP' }] },
    ),
  )
  const config = { ...base, provider: 'google' as const, apiKey, model: 'models/gemini-test' }
  assert.equal(await generate(config, '안내자', turns, ignore), '감사합니다')
  const [request] = requests
  assert.equal(request.headers.get('x-goog-api-key'), apiKey)
  assert.equal(request.url, DEFAULT_URLS.google + '/models/gemini-test:streamGenerateContent?alt=sse')
  assert.deepEqual(await request.json(), {
    systemInstruction: { parts: [{ text: '안내자' }] },
    contents: turns.map(({ role, content }) => ({
      role: role === 'user' ? 'user' : 'model',
      parts: [{ text: content }],
    })),
    generationConfig: { temperature: base.temperature, maxOutputTokens: base.maxTokens },
  })
})

test('Claude uses Messages API and excludes non-text events', async (t) => {
  const requests = mockServer(
    t,
    stream(
      { type: 'ping' },
      { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hidden' } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: '안녕' } },
      { type: 'message_stop' },
    ),
  )
  assert.equal(await generate({ ...base, provider: 'anthropic', apiKey }, '안내자', turns, ignore), '안녕')
  const [request] = requests
  assert.equal(request.url, DEFAULT_URLS.anthropic + '/messages')
  assert.equal(request.headers.get('anthropic-version'), '2026-10-21')
  assert.equal(request.headers.get('authorization'), 'Bearer ' + apiKey)
  assert.deepEqual(await request.json(), {
    model: base.model,
    system: '안내자',
    messages: turns,
    stream: true,
    max_tokens: base.maxTokens,
  })
})

test('OpenAI-compatible custom server can return a single JSON response', async (t) => {
  const requests = mockServer(t, Response.json({ choices: [{ message: { content: '반가워요' } }] }))
  const config: ModelConfig = {
    ...base,
    provider: 'custom',
    apiKey,
    baseUrl: 'https://example.org/custom/v1/',
  }
  const chunks: string[] = []
  assert.equal(await generate(config, '', turns, (chunk) => chunks.push(chunk)), '반가워요')
  assert.deepEqual(chunks, ['반가워요'])
  assert.equal(requests[0].url, 'https://example.org/custom/v1/chat/completions')
})

test('model discovery lists identifiers, deduplicates and excludes Gemini embeddings', async (t) => {
  const requests = mockServer(
    t,
    Response.json({ data: [{ id: 'local' }, { id: 'local' }, { invalid: true }] }),
    Response.json({
      models: [
        { name: 'models/gemini', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/embeddings', supportedGenerationMethods: ['embedContent'] },
      ],
    }),
    Response.json({ data: [{ id: 'claude' }] }),
  )
  assert.deepEqual(await listModels({ ...base, model: '' }), ['local'])
  assert.deepEqual(await listModels({ ...base, provider: 'google', apiKey }), ['gemini'])
  assert.deepEqual(await listModels({ ...base, provider: 'anthropic', apiKey }), ['claude'])
  assert.equal(requests[0].url, DEFAULT_URLS.lmstudio + '/models')
  assert.ok(requests.every((r) => r.method === 'GET' && !r.url.includes(apiKey)))
})

test('invalid endpoints, missing keys and missing models fail before fetch', async (t) => {
  const requests = mockServer(t)
  for (const baseUrl of [
    'http://127.0.0.1.example.org',
    'file:///etc',
    'https://user:pass@example.org',
    'https://example.org?key=private',
  ]) {
    await assert.rejects(listModels({ ...base, baseUrl }), /주소/)
  }
  await assert.rejects(listModels({ ...base, provider: 'openai' }), /API 키/)
  await assert.rejects(generate({ ...base, model: '' }, '', turns, ignore), /모델/)
  assert.equal(requests.length, 0)
})

test('server errors, malformed events and truncated streams do not return partial results or expose secrets', async (t) => {
  const part = { choices: [{ delta: { content: '미완성' } }] }
  mockServer(
    t,
    new Response(apiKey, { status: 401 }),
    stream(part, { error: { message: apiKey } }),
    stream(part, '{' + apiKey),
    stream(part),
    stream('[DONE]'),
  )
  for (const hint of [/401/, /오류/, /응답 형식/, /끊어/, /텍스트/]) {
    await assert.rejects(generate({ ...base, apiKey }, '', turns, ignore), (error: Error) => {
      assert.doesNotMatch(error.message, new RegExp(apiKey))
      assert.match(error.message, hint)
      return true
    })
  }
})

test('cancellation aborts before connection and during streaming', async (t) => {
  const part = { choices: [{ delta: { content: '테스트' } }] }
  const requests = mockServer(t, stream(part, part, '[DONE]'))
  await assert.rejects(listModels(base, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(requests.length, 0)
  const controller = new AbortController()
  let count = 0
  await assert.rejects(
    generate(
      base,
      '',
      turns,
      () => {
        count++
        controller.abort()
      },
      controller.signal,
    ),
    { name: 'AbortError' },
  )
  assert.equal(count, 1)
  assert.ok(requests[0].signal.aborted)
})
