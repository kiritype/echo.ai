import assert from 'node:assert/strict'
import test from 'node:test'
import { composerRuns, enterSends } from '../src/chat/composerInput.ts'

test('composer preserves raw input, protects code and separates thoughts, dialogue and actions', () => {
  const text = "can't '혼잣말' ‘생각’ \"대사\" “말” *걷는다* **강조** `'예시'`\n```\n'예시'\n```\n'미완성"
  const runs = composerRuns(text, true)
  assert.equal(runs.map((r) => r.text).join(''), text)
  assert.deepEqual(
    runs.filter((r) => r.kind).map((r) => r.kind),
    ['thought', 'thought', 'dialogue', 'dialogue', 'action'],
  )
  assert.deepEqual(
    composerRuns(text, false).filter((r) => r.kind),
    [{ kind: 'action', text: '*걷는다*' }],
  )
})

test('code, widget attributes and image titles in the composer are not dialogue', () => {
  const lines = [
    "<pre>'속마음'</pre>",
    '<code>\n"대사"\n</code>',
    '<kbd>"입력"</kbd>',
    '<Status text="*상태*" />',
    '![그림](https://example.invalid/img "제목")',
    '```js\n"```"\n"코드"\n```',
  ]
  for (const line of lines) {
    const input = line + '\n“인사”'
    const runs = composerRuns(input, true)
    assert.equal(runs.map((r) => r.text).join(''), input)
    assert.deepEqual(
      runs.filter((r) => r.kind),
      [{ text: '“인사”', kind: 'dialogue' }],
      line,
    )
  }
})

test('quotes and actions preserve both colors and emphasis when nested', () => {
  for (const input of ['*그가 "네"라고 말했다.*', '“이렇게 *천천히* 걸어.”']) {
    const runs = composerRuns(input, true)
    assert.equal(runs.map((r) => r.text).join(''), input)
    assert.equal(
      runs
        .filter((r) => r.kind === 'action' || r.italic)
        .map((r) => r.text)
        .join(''),
      input.match(/\*[^*]+\*/)?.[0],
    )
    assert.equal(
      runs
        .filter((r) => r.kind === 'dialogue')
        .map((r) => r.text)
        .join(''),
      input.match(/["“][^"”]+["”]/)?.[0],
    )
  }
})

test('Enter sends only on desktop outside composition and Shift+Enter always inserts a newline', () => {
  const enter = { key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 }
  assert.equal(enterSends(enter, false), true)
  assert.equal(enterSends(enter, true), false)
  for (const mobile of [true, false]) {
    for (const patch of [{ shiftKey: true }, { isComposing: true }, { keyCode: 229 }, { key: 'a' }]) {
      assert.equal(enterSends({ ...enter, ...patch }, mobile), false)
    }
  }
})
