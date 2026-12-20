import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { BookImage, Transcript } from '../src/chat/export/book.ts'
import { collectImages, imagePath } from '../src/chat/export/images.ts'
import { bookName, matchesRevision } from '../src/chat/export/prepare.ts'

const remote = '/api/reply-images/6e333c20-f2d2-4229-916d-c471aebf85bc/0'
const picture: BookImage = { mime: 'image/jpeg', width: 1, height: 1, bytes: new Uint8Array(1) }
const sample: Transcript = {
  title: '대화',
  work: '작품',
  updated: 1,
  messages: ['first', 'second', 'first', 'third'].map((key) => ({
    role: 'assistant',
    label: '답변',
    parts: [{ kind: 'image', key, alt: '삽화' }],
  })),
  sources: new Map([
    ['first', { path: '/art/ivy.webp' }],
    ['second', { path: remote, external: true }],
    ['third', { path: '/uploads/third.webp' }],
  ]),
}

test('exports accept only image routes with matching provenance and respect external image settings', async () => {
  for (const path of [
    'https://invalid.example/media',
    '//invalid.example/x',
    '/api/library',
    '/uploads/../art/x.webp',
    '/uploads/a.webp?query',
    '/uploads/a.avif?query',
    '/uploads/../a.avif',
    '/art/x.avif',
    '/art/b.svg',
  ]) {
    for (const external of [true, false]) assert.equal(imagePath({ path, external }, true), undefined)
  }
  assert.equal(imagePath({ path: remote, external: false }, true), undefined)
  assert.equal(imagePath({ path: '/uploads/iris.avif' }, false), '/uploads/iris.avif')
  assert.equal(imagePath({ path: '/uploads/iris.avif', external: true }, true), undefined)
  assert.equal(imagePath({ path: '/art/ivy.webp', external: true }, true), undefined)
  assert.equal(imagePath({ path: remote, external: true }, true), remote)
  const calls: string[] = []
  const missing = await collectImages(
    sample,
    new Map(),
    false,
    new AbortController().signal,
    () => {},
    async (path) => {
      calls.push(path)
      return picture
    },
  )
  assert.deepEqual(calls, ['/art/ivy.webp', '/uploads/third.webp'])
  assert.deepEqual(missing, [{ position: 2, reason: '외부 이미지 표시 꺼짐', retry: false }])
})

test('illustrations are bounded, reused and retried only on failure with every missing position reported', async () => {
  let active = 0,
    peak = 0
  const images = new Map<string, BookImage>()
  const signal = new AbortController().signal
  const reports: number[] = []
  const missing = await collectImages(
    sample,
    images,
    true,
    signal,
    (i) => reports.push(i),
    async (path) => {
      peak = Math.max(++active, peak)
      await pause(1)
      active--
      if (path === '/art/ivy.webp') throw Error('missing')
      return picture
    },
  )
  assert.equal(peak, 2)
  assert.deepEqual(reports, [1, 2, 3])
  assert.deepEqual(
    missing.map((m) => [m.position, m.retry]),
    [
      [1, true],
      [3, true],
    ],
  )
  const calls: string[] = []
  const retried = await collectImages(
    sample,
    images,
    true,
    signal,
    () => {},
    async (path) => {
      calls.push(path)
      return picture
    },
  )
  assert.deepEqual(retried, [])
  assert.deepEqual(calls, ['/art/ivy.webp'])
  assert.equal(images.size, 3)
})

test('cancel stops the queue without marking missing or caching late pictures', async () => {
  const task = new AbortController()
  const images = new Map<string, BookImage>()
  await assert.rejects(
    collectImages(
      sample,
      images,
      true,
      task.signal,
      () => assert.fail(),
      async () => {
        task.abort()
        return picture
      },
    ),
    { name: 'AbortError' },
  )
  assert.equal(images.size, 0)
})

test('a renamed, changed or deleted session or a different work version cannot finish a stale export', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const bot = seeds[0]
  db.saveBot(bot, 101)
  const room = db.start(bot)
  const before = db.library()
  const revision = { ...room, workUpdated: before.bots[0].updated }
  assert.equal(matchesRevision(before, revision), true)
  assert.equal(matchesRevision({ ...before, rooms: [] }, revision), false)
  db.saveBot({ ...bot, title: '새 제목' }, 102)
  assert.equal(matchesRevision(db.library(), revision), false)
  db.savePrefs(room, '다른 세션명', room.prefs)
  assert.equal(matchesRevision({ ...before, rooms: db.library().rooms }, revision), false)
})

test('export filenames preserve Korean, replace unsafe characters and avoid Windows device names', () => {
  assert.equal(bookName('기차 / 밤: 2', 'epub'), '기차 _ 밤_ 2.epub')
  assert.equal(bookName(' CON ', 'pdf'), '_CON.pdf')
  assert.equal(bookName('...', 'pdf'), '대화.pdf')
  assert.equal(bookName('별'.repeat(59) + '🌙의 밤', 'pdf'), '별'.repeat(59) + '🌙.pdf')
})
