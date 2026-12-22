import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { buffer, json } from 'node:stream/consumers'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { defaultIllustration } from '../labs/illustrations/config.ts'
import { generateComfy, inspectComfy } from '../server/media/comfy.ts'

const checkpoint = 'sdxl\\landscape.safetensors'
const lora = 'ink.safetensors'
const image = (w = 512) =>
  sharp({ create: { width: w, height: 512, channels: 3, background: '#409999' } })
    .withExif({ IFD0: { ImageDescription: 'sample metadata' } })
    .png()
    .toBuffer()
const file = { filename: 'ComfyUI_temp_abcde_00001_.png', subfolder: '', type: 'temp' }
type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>

async function setup(t: TestContext) {
  const id = randomUUID()
  const state = {
    paths: [] as string[],
    prompts: [] as Graph[],
    result: await image(),
    outputs: { anotherNode: { images: [{ ...file, filename: 'other.png' }] }, preview: { images: [{ ...file }] } },
    ref: undefined as File | undefined,
    redirect: false,
    fail: false,
    stop: undefined as AbortController | undefined,
    history: '/history/' + id,
  }
  const server = createServer(async (req, res) => {
    const path = req.url!
    state.paths.push(path)
    if (state.redirect) return res.writeHead(302, { Location: '/other' }).end()
    const reply = (value: unknown) =>
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    if (path === '/object_info')
      return reply({
        CheckpointLoaderSimple: { input: { required: { ckpt_name: [[checkpoint, '../unsafe', '/absolute']] } } },
        LoraLoader: { input: { required: { lora_name: ['COMBO', { options: [lora] }] } } },
        KSampler: { input: { required: { sampler_name: [['euler']], scheduler: [['normal']] } } },
        CLIPTextEncode: {},
        EmptyLatentImage: {},
        VAEDecode: {},
        PreviewImage: {},
        LoadImage: {},
        VAEEncode: {},
      })
    if (req.method === 'POST' && path === '/prompt') {
      const body = (await json(req)) as { prompt: Graph }
      state.prompts.push(body.prompt)
      return reply({ prompt_id: id })
    }
    if (req.method === 'POST' && path === '/upload/image') {
      const form = await new Response(await buffer(req), {
        headers: { 'Content-Type': req.headers['content-type']! },
      }).formData()
      state.ref = form.get('image') as File
      return reply({ name: state.ref.name, type: form.get('type'), subfolder: '' })
    }
    if (path === state.history) {
      if (state.stop) {
        state.stop.abort()
        return reply({})
      }
      const status = state.fail
        ? { completed: false, status_str: 'error', messages: ['sensitive text'] }
        : { completed: true, status_str: 'success' }
      return reply({ [id]: { status, outputs: state.outputs } })
    }
    if (path.startsWith('/view?')) return res.writeHead(200, { 'Content-Type': 'image/png' }).end(state.result)
    res.writeHead(404).end()
  }).listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const config = { ...defaultIllustration, port: address.port, width: 512, height: 512, checkpoint }
  return { state, config }
}

test('ComfyUI lists both combo formats, retains Windows names and blocks redirects, invalid ports and missing models', async (t) => {
  const { state, config } = await setup(t)
  assert.deepEqual(await inspectComfy(config.port), {
    checkpoints: [checkpoint],
    loras: [lora],
    samplers: ['euler'],
    schedulers: ['normal'],
  })
  for (const invalid of [0, 80, 1023, 65536, 8188.2, NaN]) await assert.rejects(inspectComfy(invalid), /포트/)
  await assert.rejects(generateComfy({ ...config, width: 1536, height: 1536 }, 'test'), /설정/)
  await assert.rejects(generateComfy({ ...config, checkpoint: 'missing' }, 'test'), /체크포인트/)
  await assert.rejects(generateComfy({ ...config, lora: 'missing' }, 'test'), /LoRA/)
  await assert.rejects(generateComfy({ ...config, sampler: 'missing' }, 'test'), /샘플러/)
  state.redirect = true
  await assert.rejects(inspectComfy(config.port))
  assert.deepEqual(state.paths, Array(5).fill('/object_info'))
})

test('ComfyUI sends a single SDXL prompt and uses only the selected preview with metadata removed', async (t) => {
  const { state, config } = await setup(t)
  const bytes = await generateComfy(config, 'lighthouse')
  const meta = await sharp(bytes).metadata()
  assert.equal(meta.format, 'png')
  assert.equal(meta.width, config.width)
  assert.ok((await sharp(state.result).metadata()).exif)
  assert.equal(meta.exif, undefined)
  assert.equal(state.prompts.length, 1)
  const [graph] = state.prompts
  assert.equal(graph.base.inputs.ckpt_name, checkpoint)
  assert.equal(graph.positive.inputs.text, config.positive + ', lighthouse')
  assert.equal(graph.negative.inputs.text, config.negative)
  assert.deepEqual(graph.latent.inputs, { width: 512, height: 512, batch_size: 1 })
  assert.equal(graph.sample.inputs.denoise, 1)
  assert.equal(graph.preview.class_type, 'PreviewImage')
  assert.equal(graph.style, undefined)
  assert.deepEqual(state.paths.slice(0, -1), ['/object_info', '/prompt', state.history])
  const url = new URL(state.paths.at(-1)!, 'http://127.0.0.1')
  assert.equal(url.pathname, '/view')
  assert.deepEqual(Object.fromEntries(url.searchParams), file)
})

test('ComfyUI img2img resizes and sanitizes the temp source, then feeds the LoRA model and CLIP to sampling', async (t) => {
  const { state, config } = await setup(t)
  await generateComfy({ ...config, lora }, 'port', undefined, await image(768))
  const [graph] = state.prompts
  assert.ok(state.ref)
  assert.equal(graph.source.inputs.image, state.ref.name + ' [temp]')
  const meta = await sharp(Buffer.from(await state.ref.arrayBuffer())).metadata()
  assert.equal(meta.width, config.width)
  assert.equal(meta.exif, undefined)
  assert.equal(graph.style.inputs.lora_name, lora)
  assert.deepEqual(graph.positive.inputs.clip, ['style', 1])
  assert.deepEqual(graph.sample.inputs.model, ['style', 0])
  assert.equal(graph.latent.class_type, 'VAEEncode')
  assert.equal(graph.sample.inputs.denoise, config.denoise)
})

test('ComfyUI rejects corrupt or unrelated images and does not relay private failure details', async (t) => {
  const { state, config } = await setup(t)
  state.fail = true
  await assert.rejects(generateComfy(config, 'port'), {
    message: /^ComfyUI가 그림을 완성하지 못했습니다\. 모델 호환성과 GPU 메모리를 확인하세요\.$/,
  })
  state.fail = false
  state.outputs.preview.images[0].filename = '../unrelated.png'
  await assert.rejects(generateComfy(config, 'port'))
  assert.equal(
    state.paths.some((path) => path.startsWith('/view')),
    false,
  )
  state.outputs.preview.images[0] = file
  state.result = await image(768)
  await assert.rejects(generateComfy(config, 'port'), /형식이나 크기/)
  state.result = Buffer.from('<svg/>')
  await assert.rejects(generateComfy(config, 'port'), /형식이나 크기/)
  await assert.rejects(generateComfy(config, 'port', undefined, state.result), /참조 그림/)
  assert.equal(state.paths.includes('/upload/image'), false)
})

test('aborting a pending job only stops local collection, never resubmits or interrupts shared work', async (t) => {
  const { state, config } = await setup(t)
  state.stop = new AbortController()
  await assert.rejects(generateComfy(config, 'port', state.stop.signal), /중단/)
  assert.deepEqual(state.paths, ['/object_info', '/prompt', state.history])
})
