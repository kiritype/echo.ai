import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { json } from 'node:stream/consumers'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import {
  defaultIllustration,
  type Illustration,
  type IllustrationConfig,
} from '../labs/illustrations/config.ts'
import { createApp } from '../server/app.ts'
import { sceneExcerpt, sceneInput } from '../server/media/sceneWriter.ts'
import { connectedSettings } from '../shared/models/modelRoutes.ts'
import type { UsageReport } from '../shared/chat/usage.ts'
import type { AppearancePerson, SavedAppearance } from '../labs/illustrations/appearance.ts'
import { tokens } from '../server/chat/transcript.ts'
import { seeds } from '../server/storage/seeds.ts'
import type { Library, Room } from '../shared/types.ts'

const roomPath = (room: Room) => 'rooms/' + room.id
const scenes = (room: Room) => roomPath(room) + '/illustrations'
const checkpoint = 'sdxl/test.safetensors'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return address.port
}
async function until(done: () => boolean) {
  const deadline = Date.now() + 5000
  while (!done()) {
    assert.ok(Date.now() < deadline, 'Timed out waiting for the local fixture')
    await delay(10)
  }
}

async function setup(t: TestContext, protectedImages = false) {
  const base = resolve(tmpdir())
  const dir = await mkdtemp(join(base, 'echo-illustrations-'))
  const png = await sharp({ create: { width: 512, height: 512, channels: 3, background: '#277986' } })
    .png()
    .toBuffer()
  const mock = {
    replies: [] as string[],
    chats: [] as string[],
    prompts: [] as string[],
    conversions: [] as { model: string; max_tokens: number; messages: { role: string; content: string }[] }[],
    tags: 'pier, moonlight\n@라온|silver hair, green eyes\n@허구|purple eyes',
    hold: undefined as Promise<void> | undefined,
    fail: false,
    paired: false,
  }
  const model = createServer(async (req, res) => {
    const path = req.url!
    const send = (data: unknown) =>
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
    if (path === '/v1/chat/completions') {
      const body = (await json(req)) as (typeof mock.conversions)[number]
      if (body.model === 'tagger') {
        mock.conversions.push(body)
        await mock.hold
        return send({
          choices: [{ message: { content: mock.tags }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 143, completion_tokens: 35 },
        })
      }
      mock.chats.push(JSON.stringify(body))
      const reply = mock.replies.shift()
      if (!reply) return res.writeHead(400).end()
      res.setHeader('Content-Type', 'text/event-stream')
      const split = Math.max(1, reply.indexOf('[[ECHO_SCENE:') + 5)
      for (const content of [reply.slice(0, split), reply.slice(split)])
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
      return res.end('data: [DONE]\n\n')
    }
    if (path === '/object_info')
      return send({
        CheckpointLoaderSimple: { input: { required: { ckpt_name: [[checkpoint]] } } },
        KSampler: { input: { required: { sampler_name: [['euler']], scheduler: [['normal']] } } },
        CLIPTextEncode: {},
        EmptyLatentImage: {},
        VAEDecode: {},
        PreviewImage: {},
      })
    if (path === '/prompt') {
      const { prompt } = (await json(req)) as { prompt: { positive: { inputs: { text: string } } } }
      mock.prompts.push(prompt.positive.inputs.text)
      await mock.hold
      return send({ prompt_id: randomUUID() })
    }
    if (path.startsWith('/history/')) {
      const status = { completed: !mock.fail, status_str: mock.fail ? 'error' : 'success' }
      const outputs = { preview: { images: [{ type: 'temp', filename: 'fixture.png', subfolder: '' }] } }
      return send({ [path.split('/').at(-1)!]: { status, outputs } })
    }
    if (path.startsWith('/view?')) return res.writeHead(200, { 'Content-Type': 'image/png' }).end(png)
    res.writeHead(404).end()
  })
  const port = await listen(model)
  const config = { ...defaultIllustration, checkpoint, port, width: 512, height: 512, positive: 'watercolor' }
  const options = { mediaKey: protectedImages ? randomBytes(32) : undefined, isPaired: () => mock.paired }
  let app = createApp(dir, options)
  let server = createServer(app.app)
  let origin = 'http://127.0.0.1:' + (await listen(server))
  const close = async () => {
    app.resetApprovals()
    await server[Symbol.asyncDispose]()
    app.db.db.close()
  }
  t.after(async () => {
    await close()
    await model[Symbol.asyncDispose]()
    assert.equal(dirname(dir), base)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  app.db.saveBot(seeds[0])
  async function restart() {
    await close()
    app = createApp(dir, options)
    server = createServer(app.app)
    origin = 'http://127.0.0.1:' + (await listen(server))
  }
  function block() {
    let release!: () => void
    mock.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    return release
  }
  const request = (path: string, body?: unknown) =>
    fetch(
      origin + '/api/' + path,
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: origin },
            body: JSON.stringify(body),
          },
    )
  async function api<T = Room>(path: string, body?: unknown, status = 200): Promise<T> {
    const response = await request(path, body)
    const result = await response.json()
    assert.equal(response.status, status, result.error)
    return result
  }
  const open = () => api('bots/' + seeds[0].id + '/rooms', {})
  const list = (room: Room) => api<Illustration[]>(scenes(room))
  const idle = () => until(() => !app.illustrations.busy)
  async function configure(enabled = true, mode: IllustrationConfig['mode'] = 'manual') {
    const { settings } = await api<Library>('library')
    return api<Library>('settings', {
      ...settings,
      interval: 0,
      labs: { ...settings.labs, illustrations: enabled },
      illustration: { ...config, mode },
      chat: { ...settings.chat, baseUrl: 'http://127.0.0.1:' + port + '/v1', model: 'writer' },
    })
  }
  const enable = (room: Room, enabled = true) =>
    api(roomPath(room) + '/prefs', {
      title: room.title,
      baseUpdated: room.updated,
      prefs: { ...room.prefs, illustrations: enabled, memoryInterval: 0 },
    })
  const draw = (room: Room, overrides = {}, status = 202) =>
    api(
      scenes(room),
      {
        turnId: room.messageIds!.at(-1),
        baseUpdated: room.updated,
        image: null,
        prompt: 'lighthouse',
        ...overrides,
      },
      status,
    )
  async function chat(room: Room, reply: string, retry = false) {
    mock.replies.push(reply)
    const path = roomPath(room)
    const response = await request(path + '/send', { count: room.count, content: retry ? '' : '계속', retry })
    const text = await response.text()
    assert.equal(response.status, 200, text)
    assert.match(text, /"done":true/)
    assert.doesNotMatch(text, /ECHO_SCENE/)
    assert.doesNotMatch(text, /\[\[DRAW\]\]/)
    return api(path)
  }
  async function separate(mode: IllustrationConfig['mode'] = 'ai', minTurns = 1) {
    const { settings } = await configure()
    const s = connectedSettings(settings)
    await api('settings', {
      ...s,
      illustration: {
        ...config,
        mode,
        minTurns,
        rememberAppearance: true,
        promptModel: {
          source: 'custom',
          connectionId: s.chat.connectionId,
          model: 'tagger',
          maxInput: 300,
          maxOutput: 128,
        },
      },
    })
  }
  return {
    separate,
    mock,
    config,
    request,
    api,
    configure,
    open,
    enable,
    list,
    draw,
    chat,
    idle,
    restart,
    block,
    folder: join(dir, 'illustrations'),
  }
}

test('illustration settings and per-room access survive restart and restore encrypted pictures without regenerating', async (t) => {
  const { config, mock, api, request, open, configure, enable, draw, list, idle, restart, folder } =
    await setup(t, true)
  const { port } = config
  assert.equal((await api<Library>('library')).settings.labs?.illustrations, false)
  await api('illustrations/check', { port, url: 'https://example.invalid' }, 400)
  assert.deepEqual((await api<{ checkpoints: string[] }>('illustrations/check', { port })).checkpoints, [
    checkpoint,
  ])
  const { settings } = await configure()
  assert.deepEqual(settings.illustration, config)
  await api('settings', { ...settings, illustration: { ...config, width: 1536, height: 1536 } }, 400)
  const a = await open()
  const b = await open()
  await draw(a, {}, 400)
  let current = await enable(a)
  assert.equal(current.prefs.externalImages, a.prefs.externalImages)
  mock.paired = true
  await api('illustrations/check', { port }, 400)
  await api('settings', { ...settings, illustration: { ...config, steps: 10 } }, 403)
  await api('settings', { ...settings, labs: { ...settings.labs, illustrations: false } }, 403)
  await draw(current, {}, 400)
  mock.paired = false
  await draw(current)
  await idle()
  const [first] = await list(current)
  assert.ok(first.image)
  assert.equal((await api(roomPath(a))).updated, current.updated)
  const path = scenes(a) + '/' + first.image
  const bytes = Buffer.from(await (await request(path)).arrayBuffer())
  assert.equal((await sharp(bytes).metadata()).width, config.width)
  const stored = await readFile(join(folder, first.image + '.png'))
  assert.notDeepEqual(stored, bytes)
  await draw(b, {}, 400)
  const other = await enable(b)
  assert.deepEqual(await list(other), [])
  assert.equal((await request(scenes(b) + '/' + first.image)).status, 404)
  await draw(other, { reference: first.image }, 409)
  await draw(other, { turnId: first.turnId }, 409)
  current = await enable(current, false)
  assert.equal((await request(path)).ok, false)
  assert.equal((await request(scenes(a))).ok, false)
  await enable(current)
  await configure(false)
  assert.equal((await request(path)).ok, false)
  await configure()
  await restart()
  assert.deepEqual((await api<Library>('library')).settings.illustration, config)
  assert.deepEqual(await list(a), [first])
  assert.deepEqual(Buffer.from(await (await request(path)).arrayBuffer()), bytes)
  assert.deepEqual(mock.prompts, ['watercolor, lighthouse'])
})

test('separate writer receives a bounded scene only, remembers a new NPC, and skips chat retries and intervening turns', async (t) => {
  const { separate, open, enable, mock, chat, idle, api, restart, draw, list } = await setup(t)
  await separate('ai', 2)
  let room = await enable(await open())
  room = await chat(room, '이전 대화만의 비밀 문장')
  await idle()
  assert.equal(mock.conversions.length, 0)
  assert.match(mock.chats[0], /DRAW/)
  assert.doesNotMatch(mock.chats[0], /ECHO_SCENE/)
  const text =
    '은발에 초록 눈인 라온이 왔다.\n![](https://example.invalid/image.png)\n' +
    '파도 소리가 들렸다. '.repeat(150) +
    '달이 떴다.'
  room = await chat(room, text + '\n[[DRAW]]')
  await idle()
  assert.equal(room.messages.at(-1)?.content, text)
  assert.equal(mock.conversions.length, 1)
  const body = mock.conversions[0]
  assert.equal(body.max_tokens, 128)
  assert.deepEqual(
    body.messages.map((m) => m.role),
    ['system', 'user'],
  )
  assert.ok(body.messages.reduce((n, m) => n + tokens(m.content), 0) <= 300)
  assert.match(body.messages[1].content, /라온.*달이 떴다/s)
  assert.doesNotMatch(
    JSON.stringify(body),
    /example\.invalid|이전 대화만|watercolor|ECHO_SCENE|자정의 주파수/,
  )
  const people = await api<SavedAppearance[]>(roomPath(room) + '/appearances')
  assert.deepEqual(
    people.map((p) => [p.name, p.kind, p.manual]),
    [['라온', 'npc', false]],
  )
  assert.deepEqual(mock.prompts, ['watercolor, silver hair, green eyes, pier, moonlight'])
  await restart()
  room = await chat(room, '라온이 돌아섰다.')
  await idle()
  assert.doesNotMatch(mock.chats.at(-1)!, /DRAW|ECHO_SCENE/)
  assert.equal(mock.conversions.length, 1)
  await draw(room)
  await idle()
  assert.equal(mock.conversions.length, 1)
  assert.match(mock.prompts.at(-1)!, /silver hair/)
  mock.tags = 'stars, ocean\n@라온|black hair'
  room = await chat(room, '라온이 하늘을 올려다본다.\n[[DRAW]]')
  await idle()
  assert.equal(mock.conversions.length, 2)
  assert.equal(mock.prompts.at(-1), 'watercolor, silver hair, green eyes, stars, ocean')
  assert.equal((await list(room)).length, 3)
  room = await chat(room, '같은 밤이다.', true)
  assert.doesNotMatch(mock.chats.at(-1)!, /DRAW|ECHO_SCENE/)
  assert.equal(mock.conversions.length, 2)
  const { groups } = await api<UsageReport>('usage')
  assert.equal(groups.find((g) => g.kind === 'scene')?.totals.input, 286)
  assert.equal(groups.find((g) => g.kind === 'scene')?.totals.output, 70)
  assert.equal(groups.find((g) => g.kind === 'image')?.totals.images, 3)
})

test('only visible scene details and names inside the final excerpt reach the model', () => {
  const text = sceneExcerpt(
    '라온이 등대에서 <!--\n메모\n--> <script>내부값</script> ~~~code~~~ ![그림](https://example.invalid/a)\n' +
      '기다렸다. '.repeat(500) +
      '유나도 왔다. ' +
      '모래 위로 '.repeat(500) +
      '해가 뜬다.',
  )
  assert.doesNotMatch(text, /메모|내부값|code|그림|example/)
  for (const limit of [250, 500, 2000]) {
    const { system, content } = sceneInput(text, limit, true, ['라온', '유나'])
    assert.ok(tokens(system) + tokens(content) + 20 <= limit)
    assert.doesNotMatch(system, /라온|유나/)
    assert.doesNotMatch(content, /유나/)
    assert.match(content, /라온이 등대에서.*해가 뜬다/s)
    assert.match(content, /고정 외형 생략 \["라온"\]/)
  }
})

test('explicit conversion and cached redraws never send the full transcript or double charge', async (t) => {
  const { separate, open, enable, mock, idle, api, restart, draw, list } = await setup(t)
  await separate('manual')
  const room = await enable(await open())
  const input = { turnId: room.messageIds![0], baseUpdated: room.updated, text: '달빛 아래 등대' }
  const convert = () => api<{ prompt: string }>(scenes(room) + '/prompt', input)
  await api(scenes(room) + '/prompt', { ...input, baseUpdated: 0 }, 409)
  await api(scenes(room) + '/prompt', { ...input, turnId: randomUUID() }, 409)
  mock.paired = true
  await api(scenes(room) + '/prompt', input, 400)
  mock.paired = false
  assert.equal(mock.conversions.length, 0)
  const [a, b] = await Promise.all([convert(), convert()])
  assert.equal(a.prompt, 'pier, moonlight')
  assert.deepEqual(a, b)
  assert.equal(mock.conversions.length, 1)
  assert.equal(mock.prompts.length, 0)
  await restart()
  assert.deepEqual(await convert(), a)
  await draw(room, a)
  await idle()
  const [image] = await list(room)
  await draw(room, { ...a, image: image.image })
  await idle()
  assert.equal(mock.conversions.length, 1)
  assert.equal(mock.prompts.length, 2)
  assert.deepEqual(await api(roomPath(room) + '/appearances'), [])
})

test('a discarded scene conversion counts as a failed request with its actual tokens and no cached result', async (t) => {
  const { separate, open, enable, mock, block, request, api } = await setup(t)
  await separate('manual')
  const room = await enable(await open())
  const input = { turnId: room.messageIds![0], baseUpdated: room.updated, text: '달빛과 등대' }
  const path = scenes(room) + '/prompt'
  const release = block()
  const pending = request(path, input)
  let disabled: Room
  try {
    await until(() => mock.conversions.length === 1)
    disabled = await enable(room, false)
  } finally {
    release()
  }
  assert.equal((await pending).status, 400)
  const totals = async () => (await api<UsageReport>('usage')).groups.find((g) => g.kind === 'scene')!.totals
  const failed = await totals()
  assert.equal(failed.failed, 1)
  assert.equal(failed.input, 143)
  assert.equal(failed.output, 35)
  const active = await enable(disabled)
  await api(path, { ...input, baseUpdated: active.updated })
  assert.equal(mock.conversions.length, 2)
  assert.equal((await totals()).failed, 1)
})

test('drawing and redrawing use the latest roster tags without calling a language model', async (t) => {
  const { separate, open, enable, api, draw, idle, list, mock } = await setup(t)
  await separate('manual')
  const room = await enable(await open())
  const people = await api<AppearancePerson[]>(roomPath(room) + '/appearance-roster')
  const actor = people.find((p) => p.kind === 'cast' && p.name === seeds[0].characters[0].name)!
  const save = roomPath(room) + '/appearances?view=roster'
  const added = await api<AppearancePerson[]>(save, {
    op: 'add',
    subject: actor.subject,
    name: actor.name,
    tags: 'silver hair',
  })
  await draw(room, { prompt: 'studio microphone' })
  await idle()
  const [first] = await list(room)
  assert.ok(first.image)
  assert.equal(first.prompt, 'studio microphone')
  const revision = added.find((p) => p.subject === actor.subject)!.revision
  await api(save, { op: 'edit', revision, tags: 'brown hair, green eyes' })
  await draw(room, { image: first.image, prompt: first.prompt })
  await idle()
  assert.deepEqual(mock.prompts, [
    'watercolor, silver hair, studio microphone',
    'watercolor, brown hair, green eyes, studio microphone',
  ])
  assert.equal(mock.conversions.length, 0)
  assert.equal(mock.chats.length, 0)
})

test('every-turn mode has no extra writer instructions, bad prompt generation leaves saved chat intact', async (t) => {
  const { separate, open, enable, mock, idle, chat, list } = await setup(t)
  await separate('always')
  let room = await enable(await open())
  mock.tags = '@라온|bad response'
  room = await chat(room, '배가 돌아왔다.')
  await idle()
  assert.equal(room.messages.at(-1)?.content, '배가 돌아왔다.')
  assert.equal((await list(room))[0].status, 'failed')
  assert.equal(mock.prompts.length, 0)
  assert.equal(mock.conversions.length, 1)
  assert.doesNotMatch(mock.chats[0], /DRAW|ECHO_SCENE/)
  mock.tags = 'light house'
  room = await chat(room, '불이 켜졌다.')
  await idle()
  assert.equal(mock.prompts.length, 1)
  assert.equal(mock.conversions.length, 2)
})

test('branches start hidden and share finished files only until the final reference is removed', async (t) => {
  const { configure, open, enable, draw, idle, api, list, folder, mock } = await setup(t)
  await configure()
  const original = await enable(await open())
  await draw(original)
  await idle()
  const [first] = await list(original)
  const branch = await api(roomPath(original) + '/branch', { count: original.count })
  assert.ok(!branch.prefs.illustrations)
  const other = await enable(branch)
  const [copy] = await list(other)
  assert.equal(copy.image, first.image)
  assert.notEqual(copy.turnId, first.turnId)
  assert.equal(mock.prompts.length, 1)
  await draw(original, { image: first.image, prompt: 'autumn' })
  await idle()
  assert.equal((await readdir(folder)).length, 2)
  assert.deepEqual(await list(other), [copy])
  await api(roomPath(other) + '/delete', { baseUpdated: other.updated })
  assert.deepEqual(await readdir(folder), [(await list(original))[0].image + '.png'])
})

test('manual draws reject duplicates and stale tabs, preserve a prior result on failure and collect replaced files', async (t) => {
  const { mock, api, configure, open, enable, draw, idle, list, folder, block } = await setup(t)
  await configure()
  const a = await enable(await open())
  const release = block()
  await draw(a)
  await until(() => mock.prompts.length === 1)
  assert.equal((await list(a))[0].status, 'running')
  await draw(a, {}, 409)
  release()
  await idle()
  const [first] = await list(a)
  assert.ok(first.image)
  await draw(a, {}, 409)
  mock.fail = true
  await draw(a, { image: first.image, prompt: 'moon' })
  await idle()
  const [failed] = await list(a)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.image, first.image)
  assert.equal(failed.prompt, first.prompt)
  mock.fail = false
  await draw(a, { image: first.image, prompt: 'sunrise' })
  await idle()
  const [second] = await list(a)
  assert.ok(second.image && second.image !== first.image)
  assert.equal(second.status, undefined)
  assert.deepEqual(await readdir(folder), [second.image + '.png'])
  await api(roomPath(a) + '/delete', { baseUpdated: a.updated })
  assert.deepEqual(await readdir(folder), [])
  assert.equal(mock.prompts.length, 3)
})

test('a held redraw leaves chat writable and survives interruption without replaying it or a disabled room’s queue', async (t) => {
  const { mock, configure, open, enable, draw, idle, list, chat, restart, block } = await setup(t)
  await configure()
  const first = await enable(await open())
  const second = await enable(await open())
  await draw(first)
  await idle()
  const [original] = await list(first)
  assert.ok(original.image)
  const release = block()
  await draw(first, { image: original.image, prompt: 'sunset' })
  await until(() => mock.prompts.length === 2)
  const continued = await chat(first, '파도가 들렸다.')
  assert.equal(continued.count, first.count + 2)
  await draw(second)
  assert.equal((await list(second))[0].status, 'queued')
  await enable(await enable(second, false))
  assert.equal((await list(second))[0].status, 'failed')
  await restart()
  release()
  await idle()
  const [interrupted] = await list(continued)
  assert.equal(interrupted.status, 'failed')
  assert.equal(interrupted.image, original.image)
  assert.deepEqual(mock.prompts, ['watercolor, lighthouse', 'watercolor, sunset'])
})

test('edits preserve unchanged later pictures but detach their own picture and reject late results with the same turn ID', async (t) => {
  const { mock, api, configure, open, enable, draw, list, chat, folder, idle, block } = await setup(t)
  await configure()
  const a = await chat(await enable(await open()), '등대에 불이 들어왔다.')
  await draw(a, { turnId: a.messageIds!.at(-2) }, 409)
  await draw(a)
  await idle()
  const [first] = await list(a)
  assert.ok(first.image)
  const edit = (room: Room, pos: number) =>
    api(roomPath(room) + '/edit', { pos, baseUpdated: room.updated, content: '달이 떴다.' })
  const changed = await edit(a, 0)
  assert.deepEqual(await list(changed), [first])
  const release = block()
  await draw(changed, { image: first.image })
  await until(() => mock.prompts.length === 2)
  const edited = await edit(changed, changed.count - 1)
  assert.equal(edited.messageIds!.at(-1), first.turnId)
  release()
  await idle()
  assert.deepEqual(await list(edited), [])
  assert.deepEqual(await readdir(folder), [])
  await draw(changed, {}, 409)
})

test('AI mode draws only a tagged new answer, never an old turn, unselected room or retry; always mode survives image failure', async (t) => {
  const { mock, api, configure, open, enable, list, idle, chat, restart } = await setup(t)
  await configure(true, 'ai')
  const other = await open()
  await chat(other, '바람이 분다.')
  assert.doesNotMatch(mock.chats.at(-1)!, /ECHO_SCENE/)
  let a = await enable(await open())
  a = await chat(a, '걸음을 멈췄다.')
  assert.match(mock.chats.at(-1)!, /ECHO_SCENE/)
  assert.deepEqual(await list(a), [])
  const reply = '배가 다가왔다.\n[[ECHO_SCENE: ferry, moonlight]]'
  a = await chat(a, reply)
  await idle()
  assert.equal(a.messages.at(-1)!.content, '배가 다가왔다.')
  assert.deepEqual(mock.prompts, ['watercolor, ferry, moonlight'])
  const [picture] = await list(a)
  assert.equal(picture.turnId, a.messageIds!.at(-1))
  assert.ok(picture.image)
  await restart()
  assert.deepEqual(await list(a), [picture])
  a = await chat(a, reply, true)
  assert.equal(a.messageIds!.at(-1), picture.turnId)
  await idle()
  assert.equal(mock.prompts.length, 1)
  assert.deepEqual(await list(a), [])
  await configure(true, 'always')
  mock.fail = true
  a = await chat(a, '밤이 깊어졌다.')
  await idle()
  assert.equal((await list(a))[0].status, 'failed')
  assert.equal(mock.prompts.at(-1), 'watercolor, 밤이 깊어졌다.')
  mock.fail = false
  a = await chat(a, '하늘이 밝아졌다.')
  await idle()
  assert.equal(a.messages.at(-2)?.role, 'user')
  assert.equal(a.messages.at(-3)?.content, '밤이 깊어졌다.')
  assert.ok((await list(a))[1].image)
  const branch = await api(roomPath(a) + '/branch', { count: a.count })
  assert.ok(!branch.prefs.illustrations)
  assert.equal(mock.prompts.length, 3)
})
