import { randomInt, randomUUID } from 'node:crypto'
import http, { type IncomingMessage } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import { z } from 'zod'
import type { ComfyCatalog, IllustrationConfig } from '../../labs/illustrations/config.ts'
import { comfyPort, illustrationConfigSchema } from '../../labs/illustrations/schema.ts'
import { scenePrompt } from '../../labs/illustrations/prompt.ts'

// Never route scene text or pixels through environment proxies. The caller can
// supply only a port, and the HTTP client does not follow redirects.
const direct = new http.Agent({ proxyEnv: {}, keepAlive: false })
const maxImage = 12 * 1024 * 1024
class ComfyError extends Error {}
type Post = { data: Buffer; type: string }

async function request(port: number, path: string, signal: AbortSignal, limit: number, post?: Post) {
  if (!comfyPort.safeParse(port).success)
    throw new ComfyError('ComfyUI 포트는 1024~65535 사이의 정수로 입력하세요.')
  signal.throwIfAborted()
  const timed = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    http
      .request(
        {
          hostname: '127.0.0.1',
          port,
          path,
          agent: direct,
          signal: timed,
          method: post ? 'POST' : 'GET',
          headers: post ? { 'Content-Type': post.type, 'Content-Length': post.data.length } : {},
        },
        resolve,
      )
      .on('error', reject)
      .end(post?.data)
  })
  try {
    if (response.statusCode !== 200) {
      if (path === '/prompt' && response.statusCode === 400)
        throw new ComfyError('ComfyUI가 생성 요청을 거절했습니다. 모델과 노드 설정을 확인하세요.')
      throw new ComfyError('ComfyUI 응답을 확인할 수 없습니다. 포트와 실행 상태를 확인하세요.')
    }
    const chunks: Buffer[] = []
    let size = 0
    if (Number(response.headers['content-length']) > limit) throw Error()
    for await (const chunk of response) {
      size += chunk.length
      if (size > limit) throw Error()
      chunks.push(chunk)
    }
    timed.throwIfAborted()
    return Buffer.concat(chunks, size)
  } finally {
    response.destroy()
  }
}

async function json(port: number, path: string, signal: AbortSignal, post?: Post): Promise<unknown> {
  const limit = path === '/object_info' ? 16 * 1024 * 1024 : 1024 * 1024
  return JSON.parse((await request(port, path, signal, limit, post)).toString('utf8'))
}

// Only fixed messages may reach Echo. ComfyUI errors and validation responses
// can contain the entire submitted prompt or local filesystem paths.
async function run<T>(signal: AbortSignal | undefined, task: (active: AbortSignal) => Promise<T>) {
  const timeout = AbortSignal.timeout(10 * 60_000)
  const active = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    const result = await task(active)
    active.throwIfAborted()
    return result
  } catch (error) {
    if (signal?.aborted) throw new ComfyError('ComfyUI 응답 대기를 중단했습니다.')
    if (timeout.aborted)
      throw new ComfyError('ComfyUI 응답 대기 시간이 지났습니다. 작업 대기열을 확인하세요.')
    if (error instanceof ComfyError) throw error
    throw new ComfyError('로컬 ComfyUI에 연결하거나 응답을 읽지 못했습니다. 실행 상태와 포트를 확인하세요.')
  }
}

const node = z.object({ input: z.object({ required: z.record(z.string(), z.unknown()) }) })
function choices(spec: unknown, maxLength: number) {
  // ComfyUI supports both [values, options] and ['COMBO', { options: values }].
  if (!Array.isArray(spec)) return []
  const list: unknown = spec[0] === 'COMBO' ? spec[1]?.options : spec[0]
  if (!Array.isArray(list)) return []
  return list.filter(
    (entry): entry is string =>
      typeof entry === 'string' &&
      !!entry &&
      entry.length <= maxLength &&
      !/[\x00-\x1f:]/.test(entry) &&
      entry.split(/[\\/]/).every((part) => part && part !== '..' && part !== '.'),
  )
}

async function catalog(port: number, signal: AbortSignal, reference = false): Promise<ComfyCatalog> {
  const info = z.record(z.string(), z.unknown()).parse(await json(port, '/object_info', signal))
  const required = [
    'CheckpointLoaderSimple',
    'CLIPTextEncode',
    'EmptyLatentImage',
    'KSampler',
    'VAEDecode',
    'PreviewImage',
  ]
  if (reference) required.push('LoadImage', 'VAEEncode')
  if (required.some((key) => !info[key]))
    throw new ComfyError('ComfyUI에서 그림 생성에 필요한 기본 노드를 찾을 수 없습니다.')
  const fields = (key: string) => node.parse(info[key]).input.required
  const sampler = fields('KSampler')
  const checkpoints = choices(fields('CheckpointLoaderSimple').ckpt_name, 512)
  if (!checkpoints.length)
    throw new ComfyError('ComfyUI에서 체크포인트를 찾지 못했습니다. 모델 폴더를 확인하세요.')
  const samplers = choices(sampler.sampler_name, 100)
  const schedulers = choices(sampler.scheduler, 100)
  if (!samplers.length || !schedulers.length)
    throw new ComfyError('ComfyUI 샘플러와 스케줄러 목록을 확인하세요.')
  const loras = info.LoraLoader ? choices(fields('LoraLoader').lora_name, 512) : []
  return { checkpoints, loras, samplers, schedulers }
}

export function inspectComfy(port: number, signal?: AbortSignal): Promise<ComfyCatalog> {
  return run(signal, (active) => catalog(port, active))
}

async function cleanPng(data: Buffer, { width, height }: IllustrationConfig, resize = false) {
  try {
    if (data.length > maxImage || data.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n') throw Error()
    const image = sharp(data, { limitInputPixels: 1_600_000, failOn: 'warning' }).timeout({ seconds: 5 })
    const meta = await image.metadata()
    if (meta.format !== 'png' || (meta.pages ?? 1) !== 1) throw Error()
    if (resize) image.resize(width, height, { fit: 'cover' })
    else if (meta.width !== width || meta.height !== height) throw Error()
    // ComfyUI writes the complete graph (including text) in PNG metadata.
    return await image.png().toBuffer()
  } catch {
    throw new ComfyError(
      resize ? '참조 그림을 읽지 못했습니다.' : '생성된 그림의 형식이나 크기가 올바르지 않습니다.',
    )
  }
}

async function upload(config: IllustrationConfig, reference: Buffer, signal: AbortSignal) {
  const filename = 'echo-' + randomUUID() + '.png'
  const form = new FormData()
  form.set('type', 'temp')
  form.set('image', new Blob([await cleanPng(reference, config, true)], { type: 'image/png' }), filename)
  const body = new Response(form)
  const saved = await json(config.port, '/upload/image', signal, {
    type: body.headers.get('content-type')!,
    data: Buffer.from(await body.arrayBuffer()),
  })
  z.object({ type: z.literal('temp'), name: z.literal(filename), subfolder: z.literal('') }).parse(saved)
  return filename + ' [temp]'
}

function workflow(c: IllustrationConfig, scene: string, reference?: string) {
  const graph: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {}
  const add = (id: string, class_type: string, inputs: Record<string, unknown>) => {
    graph[id] = { class_type, inputs }
    return [id, 0]
  }
  const base = add('base', 'CheckpointLoaderSimple', { ckpt_name: c.checkpoint })
  const model = c.lora
    ? add('style', 'LoraLoader', {
        model: base,
        clip: ['base', 1],
        lora_name: c.lora,
        strength_model: c.loraStrength,
        strength_clip: c.loraStrength,
      })
    : base
  const clip = [model[0], 1]
  const vae = ['base', 2]
  const text = scenePrompt(c.positive, scene)
  const positive = add('positive', 'CLIPTextEncode', { clip, text })
  const negative = add('negative', 'CLIPTextEncode', { clip, text: c.negative })
  const latent = reference
    ? add('latent', 'VAEEncode', { pixels: add('source', 'LoadImage', { image: reference }), vae })
    : add('latent', 'EmptyLatentImage', { width: c.width, height: c.height, batch_size: 1 })
  const samples = add('sample', 'KSampler', {
    model,
    positive,
    negative,
    latent_image: latent,
    seed: randomInt(2 ** 32),
    steps: c.steps,
    cfg: c.cfg,
    sampler_name: c.sampler,
    scheduler: c.scheduler,
    denoise: reference ? c.denoise : 1,
  })
  const images = add('decode', 'VAEDecode', { samples, vae })
  add('preview', 'PreviewImage', { images })
  return graph
}

const preview = z.object({
  preview: z.object({
    images: z.tuple([
      z.object({
        type: z.literal('temp'),
        subfolder: z.literal(''),
        filename: z.string().regex(/^[\w-]{1,160}\.png$/),
      }),
    ]),
  }),
})

export function generateComfy(
  config: IllustrationConfig,
  prompt: string,
  signal?: AbortSignal,
  reference?: Buffer,
): Promise<Buffer> {
  return run(signal, async (active) => {
    if (!illustrationConfigSchema.safeParse(config).success)
      throw new ComfyError('장면 일러스트 설정을 확인하고 다시 저장하세요.')
    const { port, checkpoint, lora, sampler, scheduler } = config
    const available = await catalog(port, active, !!reference)
    if (!available.checkpoints.includes(checkpoint))
      throw new ComfyError('저장한 체크포인트가 없습니다. 실험실에서 다시 선택하세요.')
    if (lora && !available.loras.includes(lora))
      throw new ComfyError('저장한 LoRA가 없습니다. 실험실에서 다시 선택하세요.')
    if (!available.samplers.includes(sampler) || !available.schedulers.includes(scheduler))
      throw new ComfyError('사용할 수 없는 샘플러 또는 스케줄러입니다. 실험실에서 다시 선택하세요.')
    const image = reference ? await upload(config, reference, active) : undefined
    const graph = workflow(config, prompt, image)
    const submitted = await json(port, '/prompt', active, {
      type: 'application/json',
      data: Buffer.from(JSON.stringify({ prompt: graph })),
    })
    const id = z.object({ prompt_id: z.uuid() }).parse(submitted).prompt_id
    // Poll only our own job. Never resubmit or interrupt the shared queue.
    for (;;) {
      const history = z.record(z.string(), z.unknown()).parse(await json(port, '/history/' + id, active))
      if (!Object.hasOwn(history, id)) {
        await delay(750, undefined, { signal: active })
        continue
      }
      const job = z
        .object({
          status: z.object({ completed: z.boolean(), status_str: z.string() }),
          outputs: z.unknown(),
        })
        .parse(history[id])
      if (!job.status.completed || job.status.status_str !== 'success')
        throw new ComfyError('ComfyUI가 그림을 완성하지 못했습니다. 모델 호환성과 GPU 메모리를 확인하세요.')
      const file = preview.parse(job.outputs).preview.images[0]
      const data = await request(port, '/view?' + new URLSearchParams(file), active, maxImage)
      return cleanPng(data, config)
    }
  })
}
