import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'
import express from 'express'
import { JobManager, type Work } from '../server/chat/jobs.ts'
import { registerReplyImages } from '../server/media/replyImages.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { StreamImages } from '../src/shared/ui/streamImages.ts'

const first = 'https://images.invalid/a.png?token=example'
const second = 'https://images.invalid/b.png'
const image = (url: string) => '![](' + url + ')'
const png = { type: 'image/png', data: Buffer.from('fixture') }

function gateForTest() {
  let resolve!: () => void, reject!: (error: Error) => void
  const promise = new Promise<void>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  return { promise, resolve, reject }
}

async function fixture(t: TestContext, load: (url: string, signal: AbortSignal) => Promise<typeof png>) {
  const db = new Store(':memory:')
  const bot = { ...seeds[0], id: randomUUID() }
  db.saveBot(bot)
  const room = db.start(bot)
  const jobs = new JobManager(db)
  const app = express()
  registerReplyImages(app, db.db, load, jobs)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    jobs.disconnect()
    server.close()
    db.db.close()
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const get = (id: string, slot: number | string = 0) =>
    fetch('http://127.0.0.1:' + address.port + '/api/reply-images/' + id + '/' + slot)
  function start(kind: 'send' | 'retry' | 'summary' = 'send') {
    let work!: Work
    const gate = gateForTest()
    const { job, finished } = jobs.start(
      db.room(room.id),
      db.settings,
      kind,
      'test',
      randomUUID(),
      (w) => {
        work = w
        return gate.promise
      },
      () => 'failed',
    )
    function save() {
      work.commitAnswer(() => {
        db.replaceAfter(room.id, room.count, [
          { role: 'user', content: 'test' },
          { role: 'assistant', content: job.text! },
        ])
        return db.room(room.id).messageIds!.at(-1)
      })
      return job.replyId!
    }
    return { job, work, save, gate, finished }
  }
  return { db, room, jobs, start, get }
}

test('only complete Markdown from the server draft uses the transient relay, with the room policy', async (t) => {
  const calls: string[] = []
  const { db, room, start, get } = await fixture(t, async (href) => {
    calls.push(href)
    return png
  })
  const { job, work, save, gate, finished } = start()
  const id = job.imageId!
  assert.ok(id && id !== job.id)
  assert.equal((await get(job.id)).status, 404)
  work.delta(['~~~md', image(first), '~~~', '<img src="' + first + '">', '', '![](' + first].join('\n'))
  assert.equal((await get(id)).status, 404)
  assert.deepEqual(calls, [])
  work.delta(')\n문장')
  assert.equal((await get(id, '0?version=' + randomUUID())).status, 404)
  const response = await get(id)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(await response.text(), 'fixture')
  assert.equal((await get(id, 1)).status, 404)
  work.delta('\n' + image(second))
  assert.equal((await get(id, 1)).status, 200)
  assert.deepEqual(calls, [first, second])
  const answerId = save()
  assert.equal((await get(id, 1)).status, 200)
  gate.resolve()
  await finished
  assert.equal((await get(id)).status, 404)
  assert.equal((await get(answerId, 1)).status, 200)
  assert.ok(!JSON.stringify(new JobManager(db).snapshot()).includes(id))
  const current = db.room(room.id)
  db.savePrefs(current, current.title, {
    ...current.prefs,
    externalImages: false,
  })
  const retry = start('retry')
  retry.work.delta(image(first))
  assert.equal(retry.job.imageId, undefined)
  assert.equal((await get(answerId)).status, 404)
  retry.gate.resolve()
  await retry.finished
  const summary = start('summary')
  assert.equal(summary.job.imageId, undefined)
  summary.gate.resolve()
  await summary.finished
})

test('the relay rechecks the saved answer when a download outlasts its job', async (t) => {
  const gate = gateForTest()
  const seen = gateForTest()
  const { start, get } = await fixture(t, async () => {
    seen.resolve()
    await gate.promise
    return png
  })
  const task = start()
  task.work.delta(image(first))
  const pending = get(task.job.imageId!)
  await seen.promise
  task.save()
  task.gate.resolve()
  await task.finished
  gate.resolve()
  assert.equal(await (await pending).text(), 'fixture')
})

for (const action of ['stop', 'disconnect', 'error'] as const) {
  test('running and queued images are abandoned on ' + action, async (t) => {
    const busy = gateForTest()
    let calls = 0,
      cancelled = 0
    const { start, jobs, room, get } = await fixture(t, async (_, signal) => {
      if (++calls === 4) busy.resolve()
      await once(signal, 'abort')
      cancelled++
      throw Error()
    })
    const task = start()
    task.work.delta(image(first))
    const id = task.job.imageId!
    const responses = Promise.all(Array.from({ length: 6 }, () => get(id)))
    await busy.promise
    if (action === 'disconnect') {
      jobs.disconnect()
      assert.equal(jobs.streamingReply(id), undefined)
    }
    if (action === 'stop') jobs.stop(room.id, task.job.id)
    task.gate.reject(Error())
    await task.finished
    for (const response of await responses) assert.equal(response.status, 404)
    assert.equal(calls, 4)
    assert.equal(cancelled, 4)
  })
}

test('rendering later deltas, duplicate slots and a committed reply share a single image lease', async (t) => {
  const pool = new StreamImages()
  t.after(() => pool.clear())
  const { start } = await fixture(t, async () => png)
  const task = start()
  const ref = {
    id: task.job.imageId!,
    href: first,
    path: '/api/reply-images/draft/0',
    streaming: true,
  }
  const request = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('pixels', { headers: { 'content-type': 'image/png' } }),
  )
  const draft = pool.acquire(ref)!
  const duplicate = pool.acquire({
    ...ref,
    path: '/api/reply-images/draft/1',
  })!
  draft.release()
  duplicate.release()
  const later = pool.acquire(ref)!
  const url = await later.pending
  assert.equal(url, await draft.pending)
  assert.equal(url, await duplicate.pending)
  task.work.delta(image(first))
  const id = task.save()
  task.gate.resolve()
  pool.settle(await task.finished)
  later.release()
  const stored = {
    ...ref,
    streaming: false,
    id,
    path: '/api/reply-images/' + id + '/0',
  }
  const saved = pool.acquire(stored)!
  assert.equal(saved.url, url)
  assert.equal(request.mock.callCount(), 1)
  assert.equal(pool.acquire({ ...stored, href: second }), undefined)
  assert.equal(pool.acquire({ ...stored, id: randomUUID() }), undefined)
  saved.release()
  pool.clear()
  assert.equal(pool.acquire(stored), undefined)
})
