import { lstatSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { routerEntry, routerId } from '../server/models/referenceSchema.ts'
import { atomicFile } from '../server/security/protection.ts'
import { routerInfo } from '../shared/models/catalogSource.ts'

const url = 'https://openrouter.ai/api/v1/models'

// Check the source envelope and the section we replace. The independent catalog
// build validates all routes, including the manually maintained feature records.
const direct = z.record(z.string(), z.looseObject({}))
const sourceSchema = z.looseObject({
  format: z.literal(1),
  revision: z.int().positive().lt(Number.MAX_SAFE_INTEGER),
  asOf: z.iso.date(),
  openrouterAsOf: z.iso.date(),
  unit: z.literal('USD per million text tokens, standard streaming'),
  sources: z.array(z.url({ protocol: /^https$/ })).refine((items) => items.includes(url)),
  googleAliases: z.record(z.string(), z.string()),
  routes: z.looseObject({
    google: direct,
    vertex: direct,
    vertexRegional: direct,
    openai: direct,
    anthropic: direct,
    openrouter: z.record(routerId, z.looseObject({ pricing: z.looseObject({}).optional() })),
  }),
})

const cap = z
  .int()
  .positive()
  .max(100_000_000)
  .nullish()
  .transform((value) => value ?? undefined)
const amount = z
  .string()
  .regex(/^(?:-1|\d+(?:\.\d+)?(?:e-?\d+)?)$/i)
  .refine((s) => Number(s) <= 1e6 && (Number(s) !== 0 || !/[1-9]/.test(s.split(/e/i)[0])))
  .optional()
const listing = z.object({
  id: routerId,
  context_length: cap,
  top_provider: z.object({ context_length: cap, max_completion_tokens: cap }).optional(),
  pricing: z
    .object({
      prompt: amount,
      completion: amount,
      input_cache_read: amount,
      input_cache_write: amount,
      internal_reasoning: amount,
      request: amount,
      overrides: z.array(z.unknown()).optional(),
    })
    .optional(),
})
const responseSchema = z.object({
  data: z.array(z.looseObject({ architecture: z.object({ output_modalities: z.array(z.string()).min(1) }) })),
})

async function download(request: typeof fetch) {
  const response = await request(url, {
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  const limit = 4_000_000
  if (
    response.status !== 200 ||
    !response.body ||
    !response.headers.get('content-type')?.match(/^application\/json(?:;|$)/i) ||
    Number(response.headers.get('content-length')) > limit
  ) {
    await response.body?.cancel()
    throw Error('공개 모델 목록을 확인할 수 없습니다.')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let text = '',
    bytes = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return responseSchema.parse(JSON.parse(text + decoder.decode()))
      bytes += value.byteLength
      if (bytes > limit) throw Error('공개 모델 목록이 너무 큽니다.')
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function updateModelCatalog(
  path: string,
  { request = fetch, now = new Date() }: { request?: typeof fetch; now?: Date } = {},
) {
  const date = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1) throw Error('카탈로그 원고 파일을 확인하세요.')
  const original = readFileSync(path, 'utf8')
  const source: z.infer<typeof sourceSchema> = JSON.parse(original)
  if (!sourceSchema.safeParse(source).success || source.asOf > date || source.openrouterAsOf > source.asOf)
    throw Error('카탈로그 원고의 형식과 기준일을 확인하세요.')
  const { data } = await download(request)
  const models = data
    .filter((row) => row.architecture.output_modalities.includes('text'))
    .map((row) => listing.parse(row))
  const received = new Set(models.map((row) => row.id))
  const missing = Object.keys(source.routes.openrouter).filter((id) => !received.has(id))
  if (missing.length) throw Error('공개 목록에서 빠진 모델을 원고에서 직접 확인하세요. ' + missing.join(', '))
  if (!received.size || received.size !== models.length)
    throw Error('모델 목록이 비었거나 ID가 중복되었습니다.')
  source.routes.openrouter = Object.fromEntries(
    models
      .sort((a, b) => a.id.localeCompare(b.id, 'en'))
      .map((row) => {
        const prior = source.routes.openrouter[row.id]
        const { contextWindow, maxOutput, rates: listed } = routerInfo(row)
        // Dynamic routes can still list a zero request fee without any token prices.
        const rates = listed?.input === undefined && listed?.output === undefined ? undefined : listed
        if (!contextWindow && !maxOutput && !rates)
          throw Error('한도와 요금이 모두 누락되었습니다. ' + row.id)
        const { standard: previous, ...manual } = prior?.pricing ?? {}
        routerEntry.parse({
          contextWindow,
          maxOutput,
          rates,
          flexRates: manual.flex,
          flexValidUntil: manual.flexValidUntil,
        })
        const pricing = rates || Object.keys(manual).length ? { standard: rates, ...manual } : undefined
        return [row.id, { ...prior, contextWindow, maxOutput, pricing }]
      }),
  )
  source.revision++
  source.asOf = source.openrouterAsOf = date
  if (original !== readFileSync(path, 'utf8')) throw Error('조회 중 카탈로그 원고가 변경되었습니다.')
  atomicFile(path, JSON.stringify(source, null, 2) + '\n')
  return { date, count: models.length, revision: source.revision }
}

if (import.meta.main) {
  const [path, ...extra] = process.argv.slice(2)
  if (!path || extra.length)
    throw Error('node scripts/update-model-catalog.ts <catalog 작업 폴더>/model-catalog.json')
  const result = await updateModelCatalog(path)
  console.log(`OpenRouter ${result.count}개 · ${result.date} · revision ${result.revision}`)
  console.log('catalog 작업 폴더에서 변경 내역을 검토하고 npm test와 npm run catalog:check를 실행하세요.')
}
