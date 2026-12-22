import test from 'node:test'
import assert from 'node:assert/strict'
import { sceneInstruction, sceneStream } from '../labs/illustrations/scene.ts'

test('signal mode strips only a final draw marker, including fragmented streams', () => {
  for (const answer of ['바다', '해가 떴다.\n[[DRAW]]', '설명 [[DRAW]] 본문', '[부분] [[D']) {
    let shown = ''
    const stream = sceneStream('signal', (c) => {
      shown += c
    })
    for (const c of answer) stream.delta(c)
    const parsed = stream.finish(answer)
    assert.equal(parsed.draw, answer.endsWith('[[DRAW]]') ? true : undefined)
    assert.equal(parsed.answer, shown.trimEnd())
    assert.equal(parsed.answer, answer.replace(/\s*\[\[DRAW\]\]$/, ''))
  }
})

test('a split scene marker never appears in streamed or saved text', () => {
  const text = '[등대] 파도가 친다.\n[[ECHO_SCENE: waves, lighthouse]]'
  for (let split = 0; split <= text.length; split++) {
    let shown = ''
    const stream = sceneStream('ai', (chunk) => {
      shown += chunk
    })
    stream.delta(text.slice(0, split))
    stream.delta(text.slice(split))
    assert.deepEqual(stream.finish(text), { answer: '[등대] 파도가 친다.', scene: 'waves, lighthouse' })
    assert.equal(shown.trimEnd(), '[등대] 파도가 친다.')
  }
})

test('manual mode and unrelated text pass through without conversion', () => {
  assert.equal(sceneInstruction('manual'), '')
  for (const mode of ['manual', 'always'] as const) {
    for (const text of [
      '문단 [',
      '[[ECHO_SCENE: a]] 다음 문단',
      '[[ECHO_SCENE: no reply]]',
      '문단 [[ECHO_SCENE: 미완성',
      ...(mode === 'manual' ? ['본문 [[ECHO_SCENE: moon]]'] : []),
    ]) {
      let shown = ''
      const stream = sceneStream(mode, (c) => {
        shown += c
      })
      for (const char of text) stream.delta(char)
      assert.deepEqual(stream.finish(text), { answer: text })
      assert.equal(shown, text)
    }
  }
})
