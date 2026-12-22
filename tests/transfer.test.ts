import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { watch } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { buffer } from 'node:stream/consumers'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import yauzl from 'yauzl'
import yazl from 'yazl'
import { createApp } from '../server/app.ts'
import { BOX_OVERHEAD, openBox, seal } from '../server/security/cryptoBox.ts'
import { seeds } from '../server/storage/seeds.ts'
import type { Bot } from '../shared/types.ts'
import { widgetKey } from '../shared/widgets/widgetKey.ts'
import { phoneWork } from './tupleFixture.ts'
import { scopedWorkAssets } from '../shared/works/workAssets.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const privateMarker = 'local-only-' + randomUUID()
const imageRules = [
  '손님의 표정이 바뀌면 대사 바로 위에 그림을 한 줄로 표시한다.',
  '기본 01 | 미소 02',
  '![](https://images.example.org/guest/{표정}.webp)',
].join('\n')

async function instance(t: TestContext, mediaKey?: Buffer) {
  const root = resolve(tmpdir())
  const dir = await mkdtemp(join(root, 'echo-transfer-'))
  const { app, db, importing } = createApp(dir, { mediaKey })
  const server = createServer(app)
  t.after(async () => {
    await server[Symbol.asyncDispose]()
    db.db.close()
    assert.equal(dirname(dir), root)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  function request(
    path: string,
    data?: unknown,
    mime = Buffer.isBuffer(data) ? 'application/zip' : 'application/json',
  ) {
    return fetch(origin + '/api/' + path, {
      redirect: 'error',
      method: data === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, 'Content-Type': mime },
      body: Buffer.isBuffer(data) ? new Uint8Array(data) : JSON.stringify(data),
    })
  }
  async function api(path: string, data?: unknown) {
    const res = await request(path, data)
    const result = await res.json()
    assert.ok(res.ok, path + ' · ' + result.error)
    return result
  }
  async function download(bot: Bot, format: 'echo' | 'atelier') {
    const path = 'bots/' + bot.id + '/export'
    assert.deepEqual(await api(path + '-check', { format }), { ok: true })
    const res = await request(path + '?format=' + format)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type') ?? '', /^application\/zip/)
    assert.match(res.headers.get('content-disposition') ?? '', /^attachment;.*\.zip/i)
    return Buffer.from(await res.arrayBuffer())
  }
  async function imported(path: string, data: unknown) {
    const { id } = await api('works/' + path, data)
    assert.match(id, uuid)
    return db.bot(id)
  }
  return { dir, db, request, api, download, imported, origin, importing }
}

async function unpack(bytes: Buffer) {
  const zip = await yauzl.fromBufferPromise(bytes)
  const entries = new Map<string, Buffer>()
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName.endsWith('/')) continue
      assert.ok(!entries.has(entry.fileName), 'Duplicate entry ' + entry.fileName)
      const data = await buffer(await zip.openReadStreamPromise(entry))
      assert.ok(!data.includes(privateMarker), 'Private data in ' + entry.fileName)
      entries.set(entry.fileName, data)
    }
  } finally {
    zip.close()
  }
  return entries
}

function pack(manifest: unknown, files: [string, Buffer][]) {
  const zip = new yazl.ZipFile()
  const bytes = buffer(zip.outputStream)
  zip.addBuffer(Buffer.from(JSON.stringify(manifest)), 'work.json', {
    compress: false,
  })
  for (const [path, data] of files) zip.addBuffer(data, path)
  zip.end()
  return bytes
}

function story(cover: string, portrait: string): Bot {
  const [lead, guest] = seeds[0].characters
  return {
    ...seeds[0],
    id: randomUUID(),
    cover,
    prompt: '잊힌 목소리를 기록한다.',
    greeting: '첫 방송을 시작합니다.',
    openings: [{ id: 'roof', title: '옥상', content: '지붕에 빗방울이 떨어진다.' }],
    characters: [
      { ...lead, avatar: cover, group: '방송국' },
      {
        ...guest,
        avatar: portrait,
        always: false,
        keywords: ['잡음'],
        scanTurns: 4,
        includeOpening: false,
      },
    ],
    initialRelations: [
      {
        fromId: lead.id,
        toId: guest.id,
        label: '경쟁자',
        detail: '같은 방송 시간을 원한다.',
      },
    ],
    images: [
      { id: 'dawn', name: '새벽', url: cover, description: '아침 방송' },
      { id: 'guest', name: '손님', url: portrait, characterId: guest.id },
    ],
  }
}

const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')

test('image pack round-trips original bytes, roles, names and repeated keys without expanding the work', async (t) => {
  const app = await instance(t, randomBytes(32))
  const pixel = sharp({ create: { width: 8, height: 4, channels: 3, background: '#caf' } })
  const avif = await pixel.clone().avif().toBuffer()
  const webp = await pixel.clone().webp().toBuffer()
  const png = await pixel.clone().png().toBuffer()
  const bot = { ...story('', ''), images: [], imagePack: randomUUID() }
  const meta = { format: 'echo.ai/work', version: 1, bot }
  const common = { source: 'scene', role: 'expression', name: '이름', key: 'A.default', hash: digest(avif) }
  const entries = [
    { ...common, ordinal: 0, declared: 'image/webp' },
    { ...common, ordinal: 1 },
    { ...common, ordinal: 2, key: 'A.B.C', hash: digest(webp) },
    { ...common, ordinal: 3, key: 'B.default', hash: digest(png) },
    { ...common, ordinal: 4, key: 'X.dup' },
    { ...common, ordinal: 5, key: 'X.dup', hash: digest(png) },
    { ...common, ordinal: 0, source: 'cover', role: 'background', key: '', name: '표지' },
  ]
  const files: [string, Buffer][] = [avif, webp, png].map((data) => ['image-pack/' + digest(data), data])
  const index = { version: 1, entries }
  const zip = await pack(meta, [['image-pack.json', Buffer.from(JSON.stringify(index))], ...files])
  const imported = await app.imported('import', zip)
  assert.match(imported.imagePack!, uuid)
  assert.notEqual(imported.imagePack, bot.imagePack)
  assert.equal((await readdir(join(app.dir, 'uploads'))).length, 3)
  assert.ok(!JSON.stringify(await app.api('library')).includes(common.hash))
  assert.equal(imported.assets, undefined)
  assert.deepEqual(imported.images, [])
  const path = 'image-packs/' + imported.imagePack + '/'
  for (const [key, mime, data] of [
    ['A.default', 'image/avif', avif],
    ['A.B.C', 'image/webp', webp],
    ['B.default', 'image/png', png],
  ] as const) {
    const res = await app.request(path + key)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), mime)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), data)
  }
  assert.equal((await app.request(path + 'X.dup')).status, 409)
  assert.equal((await app.request(path + 'X.none')).status, 404)
  assert.equal((await app.request(path + '..%2Ftest.png')).status, 404)
  assert.equal((await app.request('bots', { ...imported, id: randomUUID() })).status, 400)
  assert.equal((await app.request('bots', { ...imported, imagePack: randomUUID() })).status, 400)
  await app.api('bots', { ...imported, title: '수정됨', imagePack: undefined })
  const saved = app.db.bot(imported.id)
  assert.equal(saved.imagePack, imported.imagePack)
  const room = app.db.start(saved)
  const branch = app.db.create(saved, room, room.count)
  assert.equal(app.db.bot(branch.botId).imagePack, imported.imagePack)
  const exported = await app.download(saved, 'echo')
  const archived = await unpack(exported)
  assert.deepEqual(JSON.parse(archived.get('image-pack.json')!.toString()), index)
  assert.equal(archived.size, files.length + 2)
  for (const [name, data] of files) assert.deepEqual(archived.get(name), data)
  const copy = await app.imported('import', exported)
  assert.notEqual(copy.imagePack, saved.imagePack)
  const copyPath = 'image-packs/' + copy.imagePack + '/A.default'
  assert.equal((await app.request(copyPath)).status, 200)
  await app.api('bots/' + copy.id + '/delete', { baseUpdated: app.db.workCard(copy.id).updated })
  assert.equal((await app.request(copyPath)).status, 404)
  assert.equal((await app.request(path + 'A.default')).status, 200)
})

test('image packs index large reference sets with one stored file per digest and no gallery aliases', async (t) => {
  const app = await instance(t)
  const bot = { ...story('', ''), images: [], imagePack: randomUUID() }
  const meta = { format: 'echo.ai/work', version: 1, bot }
  const raw = await sharp({ create: { width: 3, height: 2, channels: 3, background: '#abc' } }).png().toBuffer()
  const hash = digest(raw)
  const entries = Array.from({ length: 20001 }, (_, ordinal) => ({
    source: 'sample', name: '표정', key: '표정.' + ordinal, role: 'emotion', ordinal, hash,
  }))
  const zip = await pack(meta, [
    ['image-pack.json', Buffer.from(JSON.stringify({ version: 1, entries }))],
    ['image-pack/' + hash, raw],
  ])
  const work = await app.imported('import', zip)
  const path = 'image-packs/' + work.imagePack + '/' + encodeURIComponent('표정.20000')
  const image = await app.request(path)
  assert.equal(image.status, 200)
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), raw)
  const files = await readdir(join(app.dir, 'uploads'))
  assert.equal(files.length, 1)
  assert.equal((await fetch(app.origin + '/uploads/' + files[0])).status, 404)
  const exported = await unpack(await app.download(work, 'echo'))
  assert.deepEqual(JSON.parse(exported.get('image-pack.json')!.toString()).entries, entries)
  assert.ok(exported.get('work.json')!.length < 100000)
  const broken = Buffer.from(raw)
  broken[broken.length - 1] ^= 1
  await writeFile(join(app.dir, 'uploads', files[0]), broken)
  assert.equal((await app.request(path)).status, 404)
  assert.equal((await app.request('bots/' + work.id + '/export-check', { format: 'echo' })).status, 400)
})

test('invalid image packs roll back all writes, including ordinary files and concurrent siblings', async (t) => {
  const app = await instance(t, randomBytes(32))
  const bot = { ...story('', ''), images: [], cover: '/uploads/ordinary.webp', imagePack: randomUUID() }
  const meta = { format: 'echo.ai/work', version: 1, bot }
  const pixel = sharp({ create: { width: 6, height: 5, channels: 3, background: '#cdf' } })
  const image = await pixel.clone().webp().toBuffer()
  const png = await pixel.clone().png().toBuffer()
  const bad = Buffer.from('wrong bytes')
  const entry = { source: 'gallery', role: 'scene', ordinal: 0, key: 'R.0', name: '', hash: digest(image) }
  const name = 'image-pack/' + entry.hash
  const files: [string, Buffer][] = [[bot.cover.slice(1), image], [name, image]]
  const list = (entries = [entry]): [string, Buffer] => ['image-pack.json', Buffer.from(JSON.stringify({ version: 1, entries }))]
  const stale = await pack(meta, [...files, list()])
  // Corrupt only the expected CRC of the indexed image in the central directory.
  const central = stale.lastIndexOf(name) - 46
  assert.equal(stale.readUInt32LE(central), 0x02014b50)
  stale[central + 16] ^= 1
  for (const zip of [
    stale,
    await pack(meta, files),
    await pack(meta, [...files, list(), list()]),
    await pack(meta, [...files, list(), [name, image]]),
    await pack(meta, [...files, list(), ['image-pack/' + digest(png), png]]),
    await pack(meta, [...files, list([{ ...entry, hash: digest(png) }])]),
    await pack(meta, [files[0], [name, png], list()]),
    await pack(meta, [...files, list([{ ...entry, ordinal: -1 }])]),
    await pack(meta, [...files, list([entry, { ...entry, ordinal: 1, hash: digest(bad) }]), ['image-pack/' + digest(bad), bad]]),
    await pack({ ...meta, bot: { ...bot, imagePack: undefined } }, [...files, list()]),
  ]) {
    assert.equal((await app.request('works/import', zip)).status, 400)
    assert.deepEqual(app.db.library().bots, [])
    assert.deepEqual(await readdir(join(app.dir, 'uploads')), [])
    assert.ok(!(await readdir(app.dir)).some((name) => name.startsWith('.work-')))
  }
  // A storage failure after the entire index has been inserted must roll back
  // both the SQL transaction and the newly written original files.
  app.db.db.exec("CREATE TEMP TRIGGER deny_work BEFORE INSERT ON bots BEGIN SELECT RAISE(ABORT, 'failed'); END")
  const valid = await pack(meta, [...files, list()])
  assert.equal((await app.request('works/import', valid)).status, 400)
  for (const name of ['image_packs', 'image_pack_entries', 'image_pack_files', 'bots'])
    assert.equal(app.db.db.prepare('SELECT 1 FROM ' + name).get(), undefined)
  assert.deepEqual(await readdir(join(app.dir, 'uploads')), [])
})

test('disconnecting during image pack decoding cancels outstanding writes before releasing storage', async (t) => {
  const app = await instance(t, randomBytes(32))
  const bot = { ...story('', ''), images: [], imagePack: randomUUID() }
  const images = await Promise.all(Array.from({ length: 64 }, (_, r) =>
    sharp({ create: { width: 128, height: 128, channels: 3, background: { r, g: 5, b: 10 } } }).png().toBuffer()
  ))
  const entries = images.map((image, ordinal) => ({
    source: 'archive', key: 'R.' + ordinal, name: '', role: 'scene', ordinal, hash: digest(image),
  }))
  const files: [string, Buffer][] = images.map((image) => ['image-pack/' + digest(image), image])
  const zip = await pack({ format: 'echo.ai/work', version: 1, bot }, [
    ['image-pack.json', Buffer.from(JSON.stringify({ version: 1, entries }))],
    ...files,
  ])
  const upload = httpRequest(app.origin + '/api/works/import', {
    method: 'POST', headers: { 'Content-Type': 'application/zip' },
  })
  const folder = join(app.dir, 'uploads')
  let interrupted = false
  const watcher = watch(folder, () => {
    watcher.close()
    interrupted = app.importing()
    upload.destroy()
  })
  try {
    const closed = new Promise<void>((resolve, reject) => {
      upload.once('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ECONNRESET') reject(error)
      })
      upload.once('response', () => reject(Error('Upload unexpectedly completed')))
      upload.once('close', () => resolve())
    })
    upload.end(zip)
    await closed
    assert.ok(interrupted)
    for (let i = 0; i < 200 && app.importing(); i++) await delay(10)
    assert.equal(app.importing(), false)
    assert.deepEqual(await readdir(folder), [])
    assert.ok(!(await readdir(app.dir)).some((name) => name.startsWith('.work-')))
    assert.deepEqual(app.db.library().bots, [])
  } finally {
    watcher.close()
    upload.destroy()
  }
})

test('widget tuple declarations survive Echo archive import, save, download and reimport', async (t) => {
  const target = await instance(t)
  const archive = await pack({ format: 'echo.ai/work', version: 1, bot: phoneWork }, [])
  const imported = await target.imported('import', archive)
  await target.api('bots', { ...imported, title: '연습 작품' })
  const saved = target.db.bot(imported.id)
  const copy = await target.imported('import', await target.download(saved, 'echo'))
  for (const bot of [imported, saved, copy]) {
    assert.deepEqual(bot.components, phoneWork.components)
    assert.deepEqual(bot.stateWidget, phoneWork.stateWidget)
  }
  assert.notEqual(copy.id, saved.id)
  assert.notEqual(
    await widgetKey(copy.id, copy.components[0]),
    await widgetKey(saved.id, saved.components[0]),
  )
})

test('imported room defaults and widget selection are preserved without overriding a branch', async (t) => {
  const target = await instance(t)
  const base = { ...story('', ''), images: [] }
  const stateWidget = { name: base.components[0].name, keywordProps: ['line'] }
  const first = {
    id: 'first',
    title: '첫 방송',
    enabled: true,
    always: false,
    keywords: ['방송'],
    content: '심야 방송',
  }
  const lore = [
    first,
    {
      ...first,
      id: 'later',
      characterId: base.characters[0].id,
      scanTurns: 2,
      includeOpening: true,
      inverse: true,
      group: '요일',
      dependsOn: [first.id],
    },
  ]
  const roomDefaults = {
    loreBudget: 7500,
    summaryGuide: '변경된 역만 기록한다.',
  }
  const bot = { ...base, stateWidget, roomDefaults, lore, loreIncludeOpening: false, preferLongerNames: true }
  const zip = (bot: Bot) => pack({ format: 'echo.ai/work', version: 1, bot }, [])
  const imported = await target.imported('import', await zip(bot))
  assert.deepEqual(imported, { ...bot, id: imported.id })
  const room = target.db.start(imported)
  assert.equal(room.prefs.loreBudget, 7500)
  assert.equal(room.prefs.summaryGuide, roomDefaults.summaryGuide)
  const changed = { ...imported, roomDefaults: undefined }
  target.db.saveBot(changed)
  const fresh = target.db.start(changed)
  assert.equal(fresh.prefs.loreBudget, 4000)
  assert.equal(fresh.prefs.summaryGuide, '')
  assert.deepEqual(target.db.create(changed, room, room.count).prefs, room.prefs)
  const invalid = { ...bot, components: [] }
  assert.equal((await target.request('works/import', await zip(invalid))).status, 400)
  const oversized = {
    ...bot,
    roomDefaults: { ...roomDefaults, loreBudget: 32001 },
  }
  assert.equal((await target.request('works/import', await zip(oversized))).status, 400)
})

test('work ZIP exports active expression files and roles but not room copies or library identities', async (t) => {
  const app = await instance(t)
  const bot = story('', '')
  const person = bot.characters[1]
  const id = randomUUID()
  const expressionId = randomUUID()
  person.actorSource = { id, version: 2 }
  person.portable = true
  person.includeName = false
  person.role = '작품 작가'
  bot.lore = [{ ...bot.lore[0], characterId: person.id, scanTurns: 5, includeOpening: false }]
  bot.images = [
    { id: 'i1', characterId: person.id, expressionId, name: 'actor_1', url: '/art/zero.webp' },
    { id: 'i2', name: 'actor_retired', retired: true, url: '/uploads/unavailable.webp' },
  ]
  app.db.saveBot(bot)
  const room = app.db.start(bot)
  await app.api('rooms/' + room.id + '/guests', {
    baseUpdated: room.updated,
    guestCharacters: [{ ...person, id: 'guest-room', name: '방 전용', description: privateMarker }],
    guestImages: [
      { id: 'i3', characterId: 'guest-room', name: 'room_only', url: '/uploads/unavailable.webp' },
    ],
  })
  const zip = await app.download(bot, 'echo')
  const entries = await unpack(zip)
  const text = entries.get('work.json')!.toString()
  for (const key of [id, expressionId, 'actorSource', 'actor_retired', 'room_only'])
    assert.ok(!text.includes(key))
  const copy = await app.imported('import', zip)
  assert.equal(copy.characters[1].role, '작품 작가')
  assert.equal(copy.characters[1].portable, true)
  assert.equal(copy.characters[1].includeName, false)
  assert.equal(copy.images[0].name, 'actor_1')
  assert.equal(copy.images[0].characterId, person.id)
  assert.deepEqual(copy.lore, bot.lore)
  assert.equal(copy.images.length, 1)
  assert.equal(app.db.bot(bot.id).images.length, 2)
})

test('work snapshots retain only paths referenced by their own Markdown fields', () => {
  const bot = story('', '')
  const names = ['프롬프트', '인사', '첫 장면', '로어북', '인물', '배역', '삭제']
  const bindings = names.map((name) => ({ path: name + '.png', url: '/art/zero.webp' }))
  bot.assets = bindings
  bot.prompt = '![](/images/프롬프트.png)'
  bot.greeting = '![](http://localhost:54321/images/인사.png)'
  bot.openings![0].content = '![](/images/첫%20장면.png)'
  bot.lore = [
    { id: 'l', title: '배경', keywords: [], content: '![](/images/로어북.png)', enabled: true, always: true },
  ]
  bot.characters[0].description = '![](/images/인물.png)'
  bot.characters[0].role = '![](asset:배역.png)'
  bot.characters[0].assets = bindings
  bot.characters[1].description = '![](/images/인물.png)'
  const next = scopedWorkAssets(bot)
  assert.deepEqual(next.assets, bindings.slice(0, 4))
  assert.deepEqual(next.characters[0].assets, bindings.slice(4, 6))
  assert.equal(next.characters[1].assets, undefined)
  assert.equal(bot.assets.length, 7)
  assert.equal(bot.characters[0].assets.length, 7)
})

test('Echo ZIP remaps linked Markdown files once without binding the recipient’s gallery', async (t) => {
  const source = await instance(t, randomBytes(32))
  const target = await instance(t, randomBytes(32))
  const art = await readFile(new URL('../public/art/zero.webp', import.meta.url))
  async function upload(app: typeof source) {
    const res = await app.request('upload', art, 'image/webp')
    assert.ok(res.ok)
    return (await res.json()).url as string
  }
  const url = await upload(source)
  const localUrl = await upload(target)
  const gallery = await target.api('gallery', {
    revision: 1,
    folders: [],
    items: ['개인.png', '배경.png'].map((path) => ({ id: randomUUID(), path, url: localUrl })),
  })
  const bot = story('', '')
  bot.images = []
  bot.prompt = '![](/images/배경.png) ![](/images/개인.png)\n\n' + imageRules
  const removed = { path: privateMarker + '.png', url: '/uploads/unavailable.webp' }
  bot.assets = [{ path: '배경.png', url }, removed]
  bot.characters[0].description = '![](/images/이슬/복장코드/상황코드.png)'
  bot.characters[0].assets = [{ path: '이슬/1/94.png', url }, { path: '이슬/2/95.png', url }, removed]
  source.db.saveBot(bot)
  const zip = await source.download(bot, 'echo')
  const files = await unpack(zip)
  assert.deepEqual(new Set(files.keys()), new Set(['work.json', url.slice(1)]))
  const copy = await target.imported('import', zip)
  const remapped = copy.assets![0].url
  assert.notEqual(remapped, url)
  assert.notEqual(remapped, localUrl)
  assert.deepEqual(copy.assets, [{ path: '배경.png', url: remapped }])
  assert.deepEqual(copy.characters[0].assets, [
    { path: '이슬/1/94.png', url: remapped },
    { path: '이슬/2/95.png', url: remapped },
  ])
  assert.equal(copy.prompt, bot.prompt)
  assert.equal(copy.characters[0].description, bot.characters[0].description)
  assert.deepEqual(await target.api('gallery'), gallery)
  const exported = await unpack(await target.download(copy, 'echo'))
  assert.deepEqual(exported.get(remapped.slice(1)), files.get(url.slice(1)))
  assert.equal(exported.size, 2)
})

test('long titles keep emoji intact when naming the download and its imported copy', async (t) => {
  const app = await instance(t)
  const prefix = '가'.repeat(69) + '🧡' + '나'.repeat(23)
  const bot = { ...story('', ''), images: [], title: prefix + '🌙제목' }
  app.db.saveBot(bot)
  const data = await app.download(bot, 'echo')
  const copy = await app.imported('import', data)
  assert.equal(copy.title, prefix + ' (사본)')
  assert.equal(app.db.bot(bot.id).title, bot.title)
})

test('Echo ZIP moves only the current work and its original images, including shared and built-in assets', async (t) => {
  const source = await instance(t)
  const target = await instance(t)
  const defaults = target.db.library().settings
  // A lossless noise fixture keeps the ZIP above the ordinary 6 MiB JSON body limit.
  const side = 1536
  const pixels = randomBytes(side * side * 3)
  const original = await sharp(pixels, {
    raw: { width: side, height: side, channels: 3 },
  })
    .webp({ lossless: true, effort: 0 })
    .toBuffer()
  const upload = 'uploads/' + randomUUID() + '.webp'
  const art = 'art/zero.webp'
  const builtIn = await readFile(new URL('../public/' + art, import.meta.url))
  await writeFile(join(source.dir, upload), original)
  await writeFile(join(source.dir, 'uploads', 'unused.webp'), privateMarker)
  const bot = story('/' + upload, '/' + art)
  const { db } = source
  db.saveBot({ ...bot, prompt: privateMarker })
  db.saveBot(bot)
  db.favorite(bot.id)
  db.saveSettings({
    ...db.settings,
    persona: privateMarker,
    chat: { ...db.settings.chat, apiKey: privateMarker },
  })
  const room = db.start(bot)
  db.replaceAfter(room.id, room.count, [{ role: 'user', content: privateMarker }])
  db.savePrefs(room, room.title, { ...room.prefs, note: privateMarker })
  db.saveMemory(
    room,
    {
      processed: 0,
      memory: {
        summary: privateMarker,
        facts: [
          {
            id: randomUUID(),
            content: privateMarker,
            keywords: [],
            pinned: true,
          },
        ],
        relations: [{ ...room.memory.relations[0], label: privateMarker }],
      },
    },
    '직접 편집',
  )
  const key = await widgetKey(bot.id, bot.components[0])
  await mkdir(join(source.dir, 'widgets'), { recursive: true })
  await writeFile(join(source.dir, 'widgets', key + '.js'), privateMarker)

  const zip = await source.download(bot, 'echo')
  assert.ok(zip.length > 6 * 1024 * 1024)
  const entries = await unpack(zip)
  assert.deepEqual(new Set(entries.keys()), new Set(['work.json', upload, art]))
  assert.deepEqual(JSON.parse(entries.get('work.json')!.toString()), {
    format: 'echo.ai/work',
    version: 1,
    bot,
  })
  assert.ok(entries.get(upload)?.equals(original))
  assert.ok(entries.get(art)?.equals(builtIn))

  const copy = await target.imported('import', zip)
  assert.notEqual(copy.id, bot.id)
  const portrait = copy.characters[1].avatar
  assert.notEqual(copy.cover, bot.cover)
  assert.notEqual(copy.cover, portrait)
  for (const url of [copy.cover, portrait]) assert.match(url, /^\/uploads\/[a-f0-9-]{36}\.webp$/)
  assert.deepEqual(copy, { ...story(copy.cover, portrait), id: copy.id })
  assert.equal((await readdir(join(target.dir, 'uploads'))).length, 2)
  assert.ok((await readFile(join(target.dir, copy.cover))).equals(original))
  assert.ok((await readFile(join(target.dir, portrait))).equals(builtIn))
  const library = target.db.library()
  assert.deepEqual(library.settings, defaults)
  assert.deepEqual(library.rooms, [])
  assert.equal(library.bots[0].favorite, false)
  const history = await target.api('bots/' + copy.id + '/history')
  assert.equal(history.length, 1)
  assert.deepEqual(history[0].value, copy)
  const copyKey = await widgetKey(copy.id, copy.components[0])
  assert.deepEqual(await target.api('widgets/' + copyKey), { script: null })

  const duplicate = await source.imported('import', zip)
  assert.notEqual(duplicate.id, bot.id)
  assert.notEqual(duplicate.title, bot.title)
  assert.notEqual(duplicate.cover, bot.cover)
  const duplicateKey = await widgetKey(duplicate.id, duplicate.components[0])
  assert.deepEqual(await source.api('widgets/' + duplicateKey), {
    script: null,
  })
  assert.equal(db.library().bots.length, 2)
  assert.deepEqual(db.bot(bot.id), bot)
  assert.equal(db.history('bot:' + bot.id).length, 2)
  assert.equal(db.room(room.id).memory.summary, privateMarker)
  assert.ok((await readFile(join(source.dir, upload))).equals(original))
})

test('protected uploads and widgets decrypt only at their own path and only for the local app', async (t) => {
  const key = randomBytes(32)
  const { dir, db, request, origin, api, download, imported } = await instance(t, key)
  const png = await sharp({ create: { width: 4, height: 6, channels: 3, background: '#ae7600' } })
    .png()
    .toBuffer()
  const { url } = await (await request('upload', png, 'image/png')).json()
  const path = url.slice(1)
  const saved = await readFile(join(dir, path))
  const decoded = openBox(key, saved, path)
  assert.equal(saved.length, decoded.length + BOX_OVERHEAD)
  assert.equal((await sharp(decoded).metadata()).format, 'webp')
  const image = await fetch(origin + url)
  assert.equal(image.headers.get('content-type'), 'image/webp')
  assert.equal(image.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), decoded)

  const bot = story(url, '/art/zero.webp')
  db.saveBot(bot)
  const widget = await widgetKey(bot.id, bot.components[0])
  const widgetPath = 'widgets/' + widget + '.js'
  await mkdir(join(dir, 'widgets'), { recursive: true })
  await writeFile(join(dir, widgetPath), seal(key, Buffer.from(privateMarker), widgetPath))
  assert.deepEqual(await api('widgets/' + widget), { script: privateMarker })
  await writeFile(join(dir, widgetPath), Buffer.from(privateMarker))
  const failed = await request('widgets/' + widget)
  assert.equal(failed.status, 400)
  assert.ok(!(await failed.text()).includes(privateMarker))

  const archive = await download(bot, 'echo')
  const exported = await unpack(archive)
  assert.deepEqual(exported.get(path), decoded)
  const copy = await imported('import', archive)
  const copied = await readFile(join(dir, copy.cover))
  assert.notDeepEqual(copied, saved)
  assert.deepEqual(openBox(key, copied, copy.cover.slice(1)), decoded)
  await writeFile(join(dir, path), copied)
  assert.equal((await fetch(origin + url)).status, 404)
  assert.equal((await request('bots/' + bot.id + '/export-check', { format: 'echo' })).status, 400)
  await writeFile(join(dir, path), decoded)
  assert.equal((await fetch(origin + url)).status, 404)
})

test('AVIF bytes survive protected upload, gallery aliases and an Echo ZIP round trip', async (t) => {
  const key = randomBytes(32)
  const { dir, request, origin, api, download, imported } = await instance(t, key)
  const original = await sharp({ create: { width: 8, height: 6, channels: 4, background: '#ae76008f' } })
    .avif()
    .toBuffer()
  const { url } = await (await request('upload', original, 'image/avif')).json()
  assert.match(url, /^\/uploads\/[a-f0-9-]{36}\.avif$/)
  const alias = { path: '방송/첫장면.png', url }
  await api('gallery', { revision: 1, folders: ['방송'], items: [{ id: randomUUID(), ...alias }] })
  const bot = story(url, '/art/zero.webp')
  bot.prompt += '\n![](/images/' + alias.path + ')'
  bot.assets = [alias]
  await api('bots', bot)
  const zip = await download(bot, 'echo')
  assert.deepEqual((await unpack(zip)).get(url.slice(1)), original)
  const copy = await imported('import', zip)
  assert.notEqual(copy.cover, url)
  assert.match(copy.cover, /\.avif$/)
  assert.equal(copy.characters[0].avatar, copy.cover)
  assert.equal(copy.images[0].url, copy.cover)
  assert.deepEqual(copy.assets, [{ ...alias, url: copy.cover }])
  for (const path of [url, copy.cover]) {
    const stored = await readFile(join(dir, path))
    assert.deepEqual(openBox(key, stored, path.slice(1)), original)
  }
  for (const path of [url, '/images/' + alias.path, copy.cover]) {
    const image = await fetch(origin + path)
    assert.equal(image.headers.get('content-type'), 'image/avif')
    assert.equal(image.headers.get('cache-control'), 'no-store')
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), original)
  }
})

test('large AVIF uploads are scaled as before while Echo ZIP imports keep full resolution', async (t) => {
  const { request, origin, imported } = await instance(t)
  const original = await sharp({ create: { width: 2561, height: 10, channels: 3, background: '#ac0' } })
    .avif()
    .toBuffer()
  const { url } = await (await request('upload', original, 'image/avif')).json()
  assert.match(url, /\.webp$/)
  const preview = await fetch(origin + url)
  assert.equal((await sharp(await preview.arrayBuffer()).metadata()).width, 2560)
  const path = 'uploads/large.avif'
  const bot = story('/' + path, '/' + path)
  const zip = await pack({ format: 'echo.ai/work', version: 1, bot }, [[path, original]])
  const copy = await imported('import', zip)
  assert.deepEqual(Buffer.from(await (await fetch(origin + copy.cover)).arrayBuffer()), original)
})

test('AVIF validation rejects broken pixels, sequence brands, appended bytes and mislabeled ZIP entries', async (t) => {
  const { request, db, dir } = await instance(t)
  const source = sharp({ create: { width: 8, height: 4, channels: 3, background: '#703040' } })
  const original = await source.avif().toBuffer()
  const broken = Buffer.from(original)
  const mdat = broken.indexOf('mdat')
  assert.ok(mdat > 0)
  broken.fill(0, mdat + 4)
  assert.equal((await sharp(broken).metadata()).format, 'heif')
  const sequence = Buffer.from(original)
  sequence.write('avis', 16)
  const valid = 'uploads/poster.avif'
  async function rejectZIP(name: string, data: Buffer) {
    const bot = story('/' + valid, '/' + name)
    const zip = await pack({ format: 'echo.ai/work', version: 1, bot }, [[valid, original], [name, data]])
    assert.equal((await request('works/import', zip)).status, 400)
    assert.deepEqual(await readdir(join(dir, 'uploads')), [])
    assert.deepEqual(db.library().bots, [])
  }
  for (const data of [broken, sequence, Buffer.concat([original, Buffer.from('extra')])]) {
    assert.equal((await request('upload', data, 'image/avif')).status, 400)
    await rejectZIP('uploads/bad.avif', data)
  }
  await rejectZIP('uploads/wrong.avif', await source.webp().toBuffer())
  await rejectZIP('uploads/wrong.webp', original)
})

test('a ZIP in progress is never staged in plaintext and is removed after failure', async (t) => {
  const { dir, origin } = await instance(t, randomBytes(32))
  const upload = httpRequest(origin + '/api/works/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
  })
  const response = once(upload, 'response')
  upload.write(Buffer.alloc(512 * 1024, privateMarker))
  let staged: Buffer | undefined
  try {
    for (let i = 0; i < 100; i++) {
      const name = (await readdir(dir)).find((file) => file.startsWith('.work-'))
      if (name) {
        staged = await readFile(join(dir, name))
        if (staged.length > 256 * 1024) break
      }
      await delay(20)
    }
  } finally {
    upload.end()
  }
  const [result] = await response
  result.resume()
  assert.equal(result.statusCode, 400)
  assert.ok(staged && staged.length > 256 * 1024)
  assert.ok(!staged.includes(privateMarker))
  assert.ok(!(await readdir(dir)).some((file) => file.startsWith('.work-')))
})

test('invalid archives leave no new uploads or works, including an error after a valid image', async (t) => {
  const { db, dir, request } = await instance(t)
  const a = 'uploads/' + randomUUID() + '.webp'
  const b = 'uploads/' + randomUUID() + '.webp'
  const bot = story('/' + a, '/' + b)
  const manifest = { format: 'echo.ai/work', version: 1, bot }
  const image = await sharp({
    create: { width: 2, height: 3, channels: 3, background: '#123456' },
  })
    .webp()
    .toBuffer()
  // A missing ZIP entry must not silently use a pre-existing file at the same local URL.
  await writeFile(join(dir, b), image)
  const prior = await readdir(join(dir, 'uploads'))
  const files: [string, Buffer][] = [
    [a, image],
    [b, image],
  ]
  // Keep a valid UUID and JSON after changing the payload, leaving the ZIP checksum stale.
  const tampered = await pack(manifest, files)
  const offset = tampered.indexOf(bot.id)
  assert.notEqual(offset, -1)
  tampered[offset] = bot.id[0] === 'a' ? 98 : 97
  for (const invalid of [
    Buffer.from('not a ZIP'),
    tampered,
    await pack({ ...manifest, version: 999 }, files),
    await pack(
      {
        ...manifest,
        bot: {
          ...story('', ''),
          images: [],
          prompt: '![](/images/장면.png)',
          assets: [{ path: '장면.png', url: '/' + b }],
        },
      },
      [],
    ),
    await pack({ ...manifest, bot: { ...bot, cover: '/uploads/../other.webp' } }, files),
    await pack(manifest, [...files, [a, image]]),
    await pack(manifest, [...files, ['widgets/extra.js', Buffer.from(privateMarker)]]),
    await pack(manifest, [[a, image]]),
    await pack(manifest, [
      [a, image],
      [b, Buffer.from('not WebP')],
    ]),
  ]) {
    const res = await request('works/import', invalid)
    assert.equal(res.status, 400)
    assert.ok((await res.json()).error)
    assert.deepEqual(db.library().bots, [])
    assert.deepEqual(await readdir(join(dir, 'uploads')), prior)
    assert.ok(!(await readdir(dir)).some((name) => name.startsWith('.work-')))
    assert.ok((await readFile(join(dir, b))).equals(image))
  }
  const wrongType = await request('works/import', await pack(manifest, files), 'text/plain')
  assert.ok([400, 415].includes(wrongType.status))
  assert.deepEqual(db.library().bots, [])
  assert.deepEqual(await readdir(join(dir, 'uploads')), prior)
})

test('export checks report missing local assets before a download starts', async (t) => {
  const { db, request } = await instance(t)
  const bot = story('/uploads/' + randomUUID() + '.webp', '/art/zero.webp')
  db.saveBot(bot)
  const check = await request('bots/' + bot.id + '/export-check', {
    format: 'echo',
  })
  assert.equal(check.status, 400)
  assert.ok((await check.json()).error)
  assert.deepEqual(db.bot(bot.id), bot)
})

test('AtelierX ZIP and a selected folder restore the same active manuscript, with no artwork or approvals', async (t) => {
  const source = await instance(t)
  const target = await instance(t)
  const bot = story('/art/frequency.webp', '/art/zero.webp')
  bot.prompt += '\n\n' + imageRules
  bot.characters[0].enabled = false
  bot.characters[0].description = privateMarker
  bot.lore.push({
    ...bot.lore[0],
    id: 'off',
    title: '생략',
    enabled: false,
    content: privateMarker,
  })
  source.db.saveBot(bot)
  const archive = await source.download(bot, 'atelier')
  const entries = await unpack(archive)
  assert.ok(entries.has('_keywords.md'))
  assert.equal(entries.get('메인.md')?.toString(), bot.prompt)
  assert.ok([...entries.keys()].every((path) => /\.(md|jsx)$/.test(path)))
  const title = '새 라디오'
  const fromZip = await target.imported('import?title=' + encodeURIComponent(title), archive)
  const files = Array.from(entries, ([name, data]) => ({
    path: '원고 폴더/' + name,
    text: data.toString(),
  }))
  const fromFolder = await target.imported('manuscript', {
    title: '폴더 원고',
    files,
  })
  assert.equal(fromZip.title, title)
  assert.equal(fromFolder.title, '폴더 원고')
  assert.equal(new Set([fromZip.id, fromFolder.id, bot.id]).size, 3)
  for (const copy of [fromZip, fromFolder]) {
    assert.equal(copy.prompt, bot.prompt)
    assert.equal(copy.greeting, bot.greeting)
    assert.equal(copy.openings?.[0].content, bot.openings?.[0].content)
    assert.equal(copy.openings?.[0].title, bot.openings?.[0].title)
    const guest = bot.characters[1]
    assert.equal(copy.characters.length, 1)
    assert.equal(copy.characters[0].name, guest.name)
    assert.equal(copy.characters[0].description, guest.description)
    assert.equal(copy.characters[0].always, false)
    assert.deepEqual(copy.characters[0].keywords, guest.keywords)
    assert.equal(copy.characters[0].avatar, '')
    assert.deepEqual(copy.lore, [bot.lore[0]])
    assert.equal(copy.components[0].name, bot.components[0].name)
    assert.equal(copy.components[0].code, bot.components[0].code)
    assert.equal(copy.cover, '')
    assert.deepEqual(copy.images, [])
    assert.deepEqual(copy.tags, [])
    assert.equal(copy.initialRelations?.length ?? 0, 0)
    const key = await widgetKey(copy.id, copy.components[0])
    assert.deepEqual(await target.api('widgets/' + key), { script: null })
  }
  assert.deepEqual(await readdir(join(target.dir, 'uploads')), [])

  for (const bad of [
    files.filter(({ path }) => !path.endsWith('_keywords.md')),
    [...files, files[0]],
    [...files, { path: '../메인.md', text: '오류' }],
  ]) {
    const res = await target.request('works/manuscript', {
      title: '원고 오류',
      files: bad,
    })
    assert.equal(res.status, 400)
    assert.ok((await res.json()).error)
  }
  assert.equal(target.db.library().bots.length, 2)
})

test('a long logical lore item retains every fragment, order and choice through work import and export', async (t) => {
  const app = await instance(t)
  const a = '{{#when::{{getvar::music}}::is::1}}' + '연주'.repeat(28000)
  const b = '악기'.repeat(28000) + '{{/when}}'
  const conditional = {
    parts: [b, a],
    order: [[1, 0, a.length], [0, 0, b.length]],
    variables: [{ name: 'music', kind: 'toggle', value: '0' }],
  }
  const entry = { id: 'concert', title: '무대', content: '', enabled: true, always: true, keywords: [], conditional }
  const bot = { ...seeds[0], cover: '', images: [], characters: [], lore: [entry] }
  const first = await app.imported('import', await pack({ format: 'echo.ai/work', version: 1, bot }, []))
  await app.api('bots', { ...first, title: '다음 공연' })
  const second = await app.imported('import', await app.download(first, 'echo'))
  assert.equal(second.lore.length, 1)
  assert.deepEqual(second.lore[0].conditional, conditional)
  const manuscript = await unpack(await app.download(first, 'atelier'))
  assert.ok([...manuscript.values()].some((value) => value.equals(Buffer.from(a + b))))
})
