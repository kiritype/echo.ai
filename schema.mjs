import { z } from 'zod'

const effortLevels = ['minimal', 'low', 'medium', 'high', 'xhigh']

export const referenceFile = 'model-catalog-v3.json'
export const previousFile = 'model-catalog-v2.json'
export const legacyFile = 'model-catalog-v1.json'
export const referenceLimit = 512 * 1024

const date = z.iso.date()
function dated(fields) {
  return z.union([
    z.strictObject({ ...fields, verifiedAt: date }),
    z.strictObject({ ...fields, officialAt: date }),
  ])
}

const price = z.number().nonnegative().max(1e12)
export const rates = z.strictObject({
  input: price,
  output: price,
  cacheRead: price.optional(),
  cacheWrite: price.optional(),
  reasoning: price.optional(),
  request: price.optional(),
  variable: z.boolean().optional(),
})
export const fields = {
  cacheOptimization: z.union([z.literal(false), dated({ mode: z.literal('interactions') })]).optional(),
  searchChat: z
    .union([z.literal(false), z.strictObject({ billing: z.enum(['query', 'request']), unitUsd: price })])
    .optional(),
  levels: z
    .array(z.enum(effortLevels))
    .max(effortLevels.length)
    .refine(
      (values) =>
        values.every((value, i) => !i || effortLevels.indexOf(values[i - 1]) < effortLevels.indexOf(value)),
      '추론 단계를 낮은 순서대로 중복 없이 지정하세요.',
    )
    .optional(),
  rates: rates.optional(),
  flexRates: rates.optional(),
  validUntil: z.iso.date().optional(),
  nextRates: rates.optional(),
  nextFlexRates: rates.optional(),
}
const revision = z.int().positive()
const directModel = /^[a-zA-Z0-9][\w.-]*$/
const routerModel = /^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/
export const interactionsModel = /^gemini-4-[a-z0-9][a-z0-9.-]*$/
export function flexRoute({ provider, model }) {
  return provider === 'openrouter'
    ? routerModel.test(model)
    : (provider === 'google' || provider === 'openai') && directModel.test(model)
}
const flexGrantsSchema = z
  .array(
    dated({
      provider: z.enum(['google', 'openai', 'openrouter']),
      model: z.string().max(200),
    }).refine(flexRoute, 'Flex 목록에는 제공자별 정확한 모델 ID를 지정하세요.'),
  )
  .refine(
    (grants) => new Set(grants.map(({ provider, model }) => provider + ':' + model)).size === grants.length,
    'Flex 목록에 같은 제공자와 모델이 중복되었습니다.',
  )
export const cap = z.int().positive().max(100_000_000).optional()
export const routerSource = 'https://openrouter.ai/api/v1/models'
export const routerId = z
  .string()
  .max(200)
  .regex(/^~?[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*(?::[a-z0-9][\w.+-]*)*$/i)
const routerRow = z
  .strictObject({
    contextWindow: cap,
    maxOutput: cap,
    rates: rates.optional(),
    flexRates: rates.optional(),
    flexValidUntil: date.optional(),
  })
  .refine(
    (row) =>
      (row.contextWindow || row.maxOutput || row.rates || row.flexRates) &&
      (!row.flexValidUntil || row.flexRates),
    'OpenRouter 한도와 단가를 확인하세요.',
  )
const routerSnapshot = z.strictObject({
  source: z.literal(routerSource),
  unit: z.literal('USD per million text tokens; request in USD'),
  asOf: date,
  models: z.record(routerId, routerRow).refine((rows) => Object.keys(rows).length > 0),
})
const entry = z
  .strictObject({
    ...fields,
    asOf: date.optional(),
    maxInput: cap,
    maxOutput: cap,
    contextWindow: cap,
  })
  .refine(
    (row) =>
      (row.levels ||
        row.rates ||
        row.maxInput ||
        row.maxOutput ||
        row.contextWindow ||
        row.searchChat !== undefined ||
        row.cacheOptimization !== undefined) &&
      (!row.flexRates || row.rates) &&
      (row.validUntil
        ? row.rates && row.nextRates && !!row.nextFlexRates === !!row.flexRates
        : !row.nextRates && !row.nextFlexRates),
    '모델 정보나 단가 전환 조건을 확인하세요.',
  )
export const id = z
  .string()
  .max(200)
  .regex(/^[a-zA-Z0-9][\w.@-]*$/)
const models = z.record(id, entry)
export const header = {
  revision,
  asOf: date,
  unit: z.literal('USD per million text tokens, standard streaming'),
  sources: z.array(z.url({ protocol: /^https$/ }).max(512)).max(50),
  googleAliases: z.record(id, id),
}
const catalog = z
  .strictObject({
    version: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    ...header,
    flex: flexGrantsSchema.optional(),
    openrouter: routerSnapshot.optional(),
    google: models,
    vertex: models,
    vertexRegional: models,
    openai: models,
    anthropic: models,
  })
  .refine(
    (doc) => !doc.openrouter || (doc.version === 3 && doc.openrouter.asOf <= doc.asOf),
    'OpenRouter 목록은 형식 3 전용이며 기준일을 넘을 수 없습니다.',
  )
  .refine(
    (doc) =>
      doc.flex === undefined ||
      (doc.version === 3 &&
        doc.flex.every(
          ({ provider, model, verifiedAt, officialAt }) =>
            (verifiedAt ?? officialAt) <= doc.asOf &&
            (provider !== 'google' || !Object.hasOwn(doc.googleAliases, model)),
        )),
    'Flex는 형식 3의 정확한 모델에만 지정하며 확인일과 검증일은 카탈로그 기준일을 넘을 수 없습니다.',
  )
  .refine(
    (doc) =>
      [doc.google, doc.vertexRegional, doc.openai, doc.anthropic].every((group) =>
        Object.values(group).every((row) => row.cacheOptimization === undefined),
      ) &&
      Object.entries(doc.vertex).every(
        ([model, { cacheOptimization }]) =>
          cacheOptimization === undefined ||
          (doc.version === 3 &&
            (!cacheOptimization ||
              ((cacheOptimization.verifiedAt ?? cacheOptimization.officialAt) <= doc.asOf &&
                (!cacheOptimization.officialAt || interactionsModel.test(model))))),
      ),
    '캐시 최적화는 형식 3의 Vertex 글로벌 항목에만 지정하며 확인일과 검증일은 카탈로그 기준일을 넘을 수 없습니다.',
  )
  .refine(
    (doc) =>
      Object.keys(doc.google).length > 0 &&
      Object.entries(doc.googleAliases).every(
        ([alias, target]) => !Object.hasOwn(doc.google, alias) && Object.hasOwn(doc.google, target),
      ) &&
      Object.values(doc.anthropic).every((row) => !row.levels && !row.flexRates) &&
      [
        doc.openai,
        doc.anthropic,
        ...(doc.version === 1 ? [doc.google, doc.vertex, doc.vertexRegional] : []),
      ].every((group) => Object.values(group).every((row) => row.searchChat === undefined)),
    '모델 목록, 별칭과 제공자별 항목을 확인하세요.',
  )
export const referenceSchema = catalog.refine((doc) => doc.version === 3, '형식 3 카탈로그가 필요합니다.')
export const previousSchema = catalog.refine((doc) => doc.version === 2, '형식 2 카탈로그가 필요합니다.')
export const legacySchema = catalog.refine((doc) => doc.version === 1, '형식 1 카탈로그가 필요합니다.')
