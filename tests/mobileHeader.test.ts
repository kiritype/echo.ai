import assert from 'node:assert/strict'
import test from 'node:test'
import { scrollHeader, visibleHeader } from '../src/chat/messages/mobileHeader.ts'

test('the single mobile room header ignores small scroll reversals', () => {
  const partial = scrollHeader(visibleHeader, 64, 26, 52)
  assert.equal(partial.hidden, false)
  const hidden = scrollHeader(partial, 70, 6, 52)
  assert.equal(hidden.hidden, true)
  const bounce = scrollHeader(hidden, 67, -3, 52)
  assert.equal(bounce.hidden, true)
  assert.deepEqual(scrollHeader(bounce, 60, -7, 52), visibleHeader)
})

test('slow scrolling in a short room counts movement before the transcript clears the header', () => {
  let state = visibleHeader
  for (let top = 1; top <= 104; top++) {
    state = scrollHeader(state, top, 1, 104)
    assert.equal(state.hidden, top === 104)
  }
  assert.deepEqual(scrollHeader(state, 103, -1, 104), visibleHeader)
})

test('the top, desktop and search always restore controls, including in focus mode', () => {
  const hidden = scrollHeader(visibleHeader, 72, 72, 52)
  assert.equal(hidden.hidden, true)
  assert.deepEqual(scrollHeader(hidden, 0, -72, 52), visibleHeader)
  assert.deepEqual(scrollHeader(hidden, 51, 0, 52), visibleHeader)
  assert.deepEqual(scrollHeader(hidden, 800, 728, 0), visibleHeader)
  assert.deepEqual(scrollHeader(visibleHeader, 900, 0, 104), visibleHeader)
})
