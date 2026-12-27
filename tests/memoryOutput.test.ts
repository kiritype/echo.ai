import assert from 'node:assert/strict'
import test from 'node:test'
import { generate } from '../server/models/providers.ts'
import { MemoryOutputError } from '../server/memory/outputError.ts'
import { mergeExtraction, extractionSchema } from '../server/memory/extraction.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'
import type { MemoryFinish } from '../shared/chat/memoryOutput.ts'
import type { ModelConfig, Provider } from '../shared/types.ts'
import { localizeMessage, setPreference } from '../src/i18n/index.ts'

const partial = '{"chunks":[{"turn":1,"summary":"private-sample'
const memory = { summary: 'unchanged', facts: [], relations: [] }
const scope = { firstTurn: 1, throughTurn: 1, previousIds: [] }

test('memory validation distinguishes unreadable syntax from structure, summary and turn errors', () => {
  const entry = { turn: 1, summary: '도착' }
  const cases = [
    ['empty', '   '],
    ['json', partial],
    ['shape', '{"chunks":false}'],
    ['summary', '{"chunks":[]}'],
    ['summary', '{"chunks":[{"turn":1}]}'],
    ['summary', '{"chunks":[{"turn":1,"summary":" "}]}'],
    ['turn', JSON.stringify({ chunks: [entry, entry] })],
    ['turn', JSON.stringify({ chunks: [{ ...entry, turn: 2 }] })],
    ['turn', JSON.stringify({ chunks: [{ ...entry, turn: -1 }] })],
  ]
  for (const [code, raw] of cases) {
    assert.throws(
      () => mergeExtraction(memory, raw, undefined, scope, () => assert.fail('unexpected chunk')),
      (error) => error instanceof MemoryOutputError && error.failure === code,
    )
  }
  const valid = JSON.stringify({ chunks: [entry] })
  const summary: string[] = []
  mergeExtraction(memory, valid, undefined, scope, (chunk) => summary.push(chunk.summary))
  assert.deepEqual(summary, ['도착'])
})

test('memory finish codes survive streaming tails and non-streaming responses without storing model text', async (t) => {
  let reply: Response
  t.mock.method(globalThis, 'fetch', async () => reply)
  const gemini = (finishReason: string) => ({
    candidates: [{ finishReason, content: { parts: [{ text: partial }] } }],
  })
  const stream = (...parts: object[]) =>
    new Response(
      parts.map((part) => 'data: ' + JSON.stringify(part) + '\n\n').join('') + 'data: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    )
  const compatible = { choices: [{ delta: { content: partial }, finish_reason: 'length' }] }
  const cases: [Provider, Response, MemoryFinish | undefined][] = [
    ['vertex', stream(gemini('MAX_TOKENS'), { usageMetadata: { thoughtsTokenCount: 380 } }), 'MAX_TOKENS'],
    ['google', Response.json(gemini('MAX_TOKENS')), 'MAX_TOKENS'],
    ['google', Response.json(gemini('STOP')), 'STOP'],
    ['google', Response.json(gemini('private-sample')), undefined],
    ['openrouter', stream(compatible, { choices: [], usage: { completion_tokens: 512 } }), 'length'],
    ['custom', stream(compatible), 'length'],
    ['lmstudio', stream(compatible), 'length'],
    ['openai', Response.json(compatible), 'length'],
    [
      'anthropic',
      stream(
        { type: 'content_block_delta', delta: { type: 'text_delta', text: partial } },
        { type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
        { type: 'message_stop' },
      ),
      'max_tokens',
    ],
    [
      'anthropic',
      Response.json({ content: [{ type: 'text', text: partial }], stop_reason: 'max_tokens' }),
      'max_tokens',
    ],
  ]
  for (const [provider, response, reason] of cases) {
    reply = response
    const config: ModelConfig = {
      model: 'gemini-4-carbon',
      apiKey: 'example',
      maxTokens: 512,
      temperature: 0,
      baseUrl:
        provider === 'vertex'
          ? vertexUrl('demo-project', 'global')
          : provider === 'custom'
            ? 'https://example.org/v1'
            : '',
      provider,
    }
    const seen: (MemoryFinish | undefined)[] = []
    const result = await generate(
      { ...config, onMemoryFinish: (finish) => seen.push(finish) },
      '',
      [],
      () => {},
      undefined,
      extractionSchema,
    )
    assert.equal(result, partial)
    assert.deepEqual(seen, [reason], provider)
  }
})

test('memory limit messages localize automatic and manual failures with reported usage only', () => {
  try {
    for (const language of ['ko', 'en', 'ja'] as const) {
      setPreference(language)
      for (const failure of ['json', 'summary', 'shape', 'turn', 'empty'] as const) {
        const error = new MemoryOutputError(failure)
        error.describe({
          kind: 'memory',
          usage: { output: 3072, reasoning: 2956 },
          model: 'private-sample',
          maxTokens: 3072,
          provider: 'vertex',
          memoryFinish: 'MAX_TOKENS',
          position: 2,
          at: 100,
          estimatedInput: 900,
        })
        for (const prefix of ['', '대화는 저장했습니다. 기억 갱신 실패 · ']) {
          const text = localizeMessage(prefix + error.message)
          assert.match(text, /3,072.*2,956.*MAX_TOKENS/)
          assert.doesNotMatch(text, /private-sample|\{\d+\}/)
          if (language !== 'ko') assert.doesNotMatch(text, /[가-힣]/)
          if (language === 'ja') assert.match(text, /推論/)
          if (language === 'en') assert.match(text, /lower reasoning/)
        }
      }
    }
  } finally {
    setPreference('ko')
  }
})
