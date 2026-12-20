import assert from 'node:assert/strict'
import test from 'node:test'
import { enterSends } from '../src/chat/composerInput.ts'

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
