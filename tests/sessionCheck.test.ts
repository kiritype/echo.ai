import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createSessionCheck } from '../src/settings/security/sessionCheck.ts'

const status = (state: string) => Response.json({ remote: true, state, otpEnabled: true })

function fixture(t: TestContext) {
  const replies: { signal: AbortSignal; path: string; resolve: (value: Response) => void }[] = []
  t.mock.method(
    globalThis,
    'fetch',
    (path: string, init: RequestInit) =>
      new Promise<Response>((resolve) => replies.push({ signal: init.signal!, path, resolve })),
  )
  const results: string[] = []
  const probe = createSessionCheck(true)
  const check = (touch = false) =>
    probe.run(
      touch,
      (view) => results.push(view.state),
      () => results.push('unavailable'),
    )
  return { probe, replies, results, check }
}

test('a transient failure or unexpected response never produces a mobile login decision', async (t) => {
  const { replies, results, check } = fixture(t)
  const failed = check(true)
  assert.equal(replies[0].path, '/api/security/activity')
  replies[0].resolve(Response.json({ error: 'retry' }, { status: 503 }))
  await failed
  const invalid = check()
  replies[1].resolve(Response.json({ state: 'ticket' }))
  await invalid
  const retry = check()
  assert.equal(replies[2].path, '/api/security/status')
  replies[2].resolve(status('ready'))
  await retry
  const revoked = check()
  replies[3].resolve(status('ticket'))
  await revoked
  assert.deepEqual(results, ['unavailable', 'unavailable', 'ready', 'ticket'])
})

test('backgrounding invalidates a pending check even if its response arrives after resume', async (t) => {
  const { replies, results, check, probe } = fixture(t)
  const old = check()
  await check()
  assert.equal(replies.length, 1)
  probe.cancel()
  assert.ok(replies[0].signal.aborted)
  const fresh = check()
  replies[0].resolve(status('ready'))
  await old
  assert.ok(probe.busy())
  assert.deepEqual(results, [])
  replies[1].resolve(status('ticket'))
  await fresh
  assert.deepEqual(results, ['ticket'])
  assert.ok(!probe.busy())
})

test('a stalled mobile check times out, releases the next check and ignores a late ticket', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { replies, results, check, probe } = fixture(t)
  const old = check()
  t.mock.timers.tick(12_000)
  assert.ok(replies[0].signal.aborted)
  assert.ok(!probe.busy())
  assert.deepEqual(results, ['unavailable'])
  const retry = check()
  replies[1].resolve(status('ready'))
  await retry
  replies[0].resolve(status('ticket'))
  await old
  t.mock.timers.tick(12_000)
  assert.deepEqual(results, ['unavailable', 'ready'])
})
