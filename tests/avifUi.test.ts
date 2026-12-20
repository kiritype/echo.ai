import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { upload } from '../src/shared/api/files.ts'
import { fileEntries, planFiles } from '../src/vault/gallery/galleryUploads.ts'
import { relationPeople } from '../src/chat/memory/relationPeople.ts'

test('AVIF file and directory uploads handle missing browser MIME without allowing unrelated files', async (t) => {
  const files = [
    new File(['a'], 'one.avif', { type: 'image/avif' }),
    new File(['b'], 'two.AVIF'),
    new File(['c'], 'three.avif', { type: 'application/octet-stream' }),
    new File(['d'], 'wrong.avif', { type: 'image/svg+xml' }),
    new File(['e'], 'other.txt'),
    new File([], 'empty.avif'),
  ]
  const gallery = { items: [], folders: [], revision: 0, usage: {} }
  const { accepted, skipped } = planFiles(gallery, '배경', fileEntries(files))
  assert.deepEqual(
    accepted.map((e) => e.path),
    ['배경/one.avif', '배경/two.AVIF', '배경/three.avif'],
  )
  assert.equal(skipped.length, 3)
  const requests: File[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    assert.equal(path, '/api/upload')
    assert.equal(new Headers(options.headers).get('Content-Type'), 'image/avif')
    requests.push(options.body as File)
    return Response.json({ url: '/uploads/sky.avif' })
  })
  for (const { file } of accepted) assert.equal(await upload(file), '/uploads/sky.avif')
  for (const file of files.slice(3)) await assert.rejects(upload(file), /AVIF/)
  assert.deepEqual(requests, files.slice(0, 3))
})

test('relationship avatars accept AVIF uploads and keep arbitrary URLs out of the page', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RelationEditor } = await vite.ssrLoadModule('/src/chat/memory/RelationEditor.tsx')
  const characters = [{ id: 'guest', name: '나루', avatar: '/uploads/naru.avif' }]
  const relations = [{ id: 'one', from: '나루', fromId: 'guest', to: '여행자', label: '친구', detail: '' }]
  const props = {
    bot: { characters },
    room: { prefs: { avatar: 'https://media.invalid/external.avif' } },
    userName: '여행자',
    people: relationPeople(characters, '여행자', relations),
    relations,
  }
  const html = renderToStaticMarkup(createElement(RelationEditor, props))
  assert.match(html, /src="\/uploads\/naru\.avif"/)
  assert.doesNotMatch(html, /external\.avif/)
})
