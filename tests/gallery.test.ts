import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import {
  assetPath,
  checkAssetConflicts,
  imageMarkdown,
  localImagePath,
  referencedPaths,
  resolveAssets,
  type Gallery,
} from '../shared/works/gallery.ts'
import { createApp } from '../server/app.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { Room } from '../shared/types.ts'

test('ordinary Markdown links, loopback URL copies, escaping and foreign hosts', () => {
  const path = "이슬/1/미소 & 웃음 (2)'s.png"
  const src = assetPath(path)
  assert.equal(src, '/images/이슬/1/미소%20%26%20웃음%20%282%29%27s.png')
  assert.equal(imageMarkdown('이슬/1/95.png'), '![](/images/이슬/1/95.png)')
  for (const url of [
    src,
    'http://127.0.0.1:3321' + src,
    new URL(src, 'http://localhost:51123').href,
    'asset:' + src.slice(8),
  ]) {
    assert.equal(localImagePath(url), path)
    assert.deepEqual(referencedPaths('그림 ![미소](' + url + ')'), [path])
  }
  for (const url of [
    'https://external.example' + src,
    'http://localhost.example' + src,
    '//localhost' + src,
    'http://127.0.0.1:3000@host' + src,
    '/uploads/pic.png',
    'file:///c:/pictures/x.png',
  ]) {
    assert.equal(localImagePath(url), undefined)
    assert.deepEqual(referencedPaths('![](' + url + ')'), [])
  }
  for (const url of [
    '/images/../x.png',
    '/images/%2e%2e/x.png',
    '/images/%GG.png',
    '/images/x.png?secret',
    '/images/file.svg',
    '/images/%5cx.png',
  ])
    assert.equal(localImagePath(url), undefined)
  assert.deepEqual(referencedPaths('양식:![](/images/이슬/1/95.png) ![](/images/이슬/1/97.png)'), [
    '이슬/1/95.png',
    '이슬/1/97.png',
  ])
})

test('folder templates match one level per code and preserve copies until explicit relinking', () => {
  const files = [
    '이슬/1/95.png',
    '이슬/2/96.PNG',
    '이슬/1/extra/93.png',
    '비/1/95.png',
    '이슬/1/95.jpg',
    '95.png',
  ].map((path, i) => ({ path, url: '/uploads/f' + i + '.webp' }))
  for (const pattern of ['이슬/복장코드/상황코드.png', '이슬/{outfit}/{emotion}.png']) {
    const result = resolveAssets('규칙 ' + imageMarkdown(pattern), files)
    assert.deepEqual(result.assets, files.slice(0, 2))
    assert.deepEqual(result.missing, [])
  }
  for (const pattern of [
    '캐릭터코드/복장코드/상황코드.png',
    '상황코드.png',
    '이슬/../상황코드.png',
    '이슬/1/99.png',
  ]) {
    assert.deepEqual(resolveAssets(imageMarkdown(pattern), files), { assets: [], missing: [pattern] })
  }
  const first = files[0]
  const old = { ...first, url: '/uploads/old.webp' }
  const md = imageMarkdown(first.path.normalize('NFD'))
  assert.deepEqual(resolveAssets(md, files, [old]).assets, [old])
  assert.deepEqual(resolveAssets(md, files).assets, [first])
  assert.throws(() => checkAssetConflicts([[first], [old]]), /같은 경로/)
})

test('gallery API validates uploads and paths, retains old images through edits, branches, unlink and restart', async (t) => {
  const base = resolve(tmpdir())
  const dir = await mkdtemp(join(base, 'echo-gallery-'))
  const filename = join(dir, 'echo.sqlite')
  const old = new Store(filename)
  old.saveBot(seeds[0])
  const legacy = old.start(seeds[0])
  old.db.exec('DROP TABLE image_gallery; DROP TABLE turn_assets')
  old.db.close()
  const { app, db } = createApp(dir)
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    await server[Symbol.asyncDispose]()
    db.db.close()
    assert.equal(dirname(dir), base)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  assert.deepEqual(db.room(legacy.id), legacy)
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const host = 'http://127.0.0.1:' + address.port
  async function api<T = Gallery>(route: string, body?: unknown, expected = 200): Promise<T> {
    const res = await fetch(
      host + '/api/' + route,
      body === undefined
        ? {}
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    )
    const data = await res.json()
    assert.equal(res.status, expected, route + ' ' + data.error)
    return data
  }
  async function upload(name: string) {
    const res = await fetch(host + '/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'image/webp' },
      body: new Uint8Array(await readFile('public/art/' + name + '.webp')),
    })
    assert.equal(res.status, 200)
    return (await res.json()).url as string
  }
  const url = await upload('zero')
  const path = '이슬/1/미소 (1).png'
  const item = { id: randomUUID(), url, path }
  const gallery = await api('gallery')
  assert.deepEqual(gallery, { items: [], folders: [], revision: 1, usage: {} })
  const input = { ...gallery, folders: ['이슬', '이슬/1'], items: [item] }
  for (const bad of [
    { ...input, folders: [] },
    { ...input, items: [item, { ...item, id: randomUUID(), path: path.normalize('NFD').toUpperCase() }] },
    { ...input, items: [{ ...item, path: '../file.png' }] },
    { ...input, items: [{ ...item, url: '/uploads/missing.webp' }] },
    { ...input, items: [{ ...item, url: '/art/zero.webp' }] },
  ])
    await api('gallery', bad, 400)
  const saved = await api('gallery', input)
  await api('gallery', input, 400)
  const get = () => fetch(host + assetPath(path))
  const view = await get()
  assert.equal(view.headers.get('cache-control'), 'no-store')
  assert.equal(view.headers.get('content-type'), 'image/webp')
  assert.deepEqual(await view.arrayBuffer(), await (await fetch(host + url)).arrayBuffer())
  const original = { path, url }
  const md = imageMarkdown(path)
  const bot = { ...seeds[0], greeting: md, assets: [original] }
  db.saveBot(bot)
  const room = db.start(bot)
  assert.deepEqual(room.turnAssets, { 0: [original] })
  db.replaceAfter(room.id, 1, [
    { role: 'user', content: '안녕' },
    { role: 'assistant', content: '![](http://localhost:3321' + assetPath(path) + ')' },
  ])
  const usage = (await api('gallery')).usage[item.id]
  assert.ok(usage.some((s) => s.startsWith('작품 · ')) && usage.some((s) => s.startsWith('대화 기록 · ')))
  const replacement = { path, url: await upload('luna') }
  const replaced = await api('gallery', { ...saved, items: [{ ...item, ...replacement }] })
  assert.deepEqual(
    await (await get()).arrayBuffer(),
    await (await fetch(host + replacement.url)).arrayBuffer(),
  )
  db.saveBot({ ...bot, assets: [replacement] })
  const edited = await api<Room>('rooms/' + room.id + '/edit', { pos: 0, content: '수정 ' + md })
  assert.deepEqual(edited.turnAssets, { 0: [original], 2: [original] })
  const branch = await api<Room>('rooms/' + room.id + '/branch', { count: 3 })
  assert.deepEqual(branch.turnAssets, edited.turnAssets)
  db.replaceAfter(room.id, 2, [{ role: 'assistant', content: md }])
  assert.deepEqual(db.room(room.id).turnAssets, { 0: [original], 2: [replacement] })
  db.replaceAfter(room.id, 2, [{ role: 'assistant', content: md }], { available: [] })
  assert.deepEqual(db.room(room.id).turnAssets, { 0: [original] })
  await api('gallery', { ...replaced, items: [] })
  assert.equal((await get()).status, 404)
  assert.equal((await fetch(host + url)).status, 200)
  const reopened = new Store(filename)
  try {
    // HTTP returns plain objects while SQLite uses null-prototype rows.
    assert.deepEqual(JSON.parse(JSON.stringify(reopened.room(branch.id))), branch)
    assert.deepEqual(reopened.room(legacy.id), legacy)
    reopened.deleteRoom(branch.id)
    assert.deepEqual(reopened.db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    reopened.db.close()
  }
})
