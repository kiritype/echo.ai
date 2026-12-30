import { z } from 'zod'
import { effortLevels } from '../../shared/models/reasoning.ts'
import type { FeatureDate } from '../../shared/models/reference.ts'

export const referenceFile = 'model-catalog-v3.json'
export const referenceLimit = 512 * 1024

const date = z.iso.date()
function dated<T extends z.ZodRawShape>(fields: T) {
  return z.union([
    z.strictObject({ ...fields, verifiedAt: date }),
    z.strictObject({ ...fields, officialAt: date }),
  ])
}
const dateOf = (grant: FeatureDate) => grant.verifiedAt ?? grant.officialAt

const price = z.number().nonnegative().max(1e12)
const rates = z.strictObject({
  input: price,
  output: price,
  cacheRead: price.optional(),
  cacheWrite: price.optional(),
  reasoning: price.optional(),
  request: price.optional(),
  variable: z.boolean().optional(),
})
const fields = {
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
const interactionsModel = /^gemini-4-[a-z0-9][a-z0-9.-]*$/
export const flexGrantsSchema = z
  .array(
    dated({
      provider: z.enum(['google', 'openai', 'openrouter']),
      model: z.string().max(200),
    }).refine(
      ({ provider, model }) => (provider === 'openrouter' ? routerModel : directModel).test(model),
      'Flex 목록에는 제공자별 정확한 모델 ID를 지정하세요.',
    ),
  )
  .refine(
    (grants) => new Set(grants.map(({ provider, model }) => provider + ':' + model)).size === grants.length,
    'Flex 목록에 같은 제공자와 모델이 중복되었습니다.',
  )
export const featureCatalogSchema = z
  .strictObject({
    revision,
    asOf: date,
    flex: flexGrantsSchema,
    cacheOptimization: z
      .array(dated({ model: z.string().max(200).regex(interactionsModel) }))
      .max(3000)
      .refine((grants) => new Set(grants.map(({ model }) => model)).size === grants.length),
  })
  .refine((value) =>
    [...value.flex, ...value.cacheOptimization].every((grant) => dateOf(grant) <= value.asOf),
  )
const cap = z.int().positive().max(100_000_000).optional()
// Public listings also include rolling aliases and priced variants. These
// identifiers are not valid grants or endpoint lookup paths.
export const routerId = z
  .string()
  .max(200)
  .regex(/^~?[a-z0-9][\w.+-]*\/[a-z0-9][\w.+-]*(?::[a-z0-9][\w.+-]*)*$/i)
const routerFields = { contextWindow: cap, maxOutput: cap, flexValidUntil: date.optional() }
export const routerEntry = z
  .strictObject({ ...routerFields, rates: rates.optional(), flexRates: rates.optional() })
  .refine(
    (row) =>
      (row.contextWindow || row.maxOutput || row.rates || row.flexRates) &&
      (!row.flexValidUntil || row.flexRates),
  )
const openrouter = z.strictObject({
  source: z.literal('https://openrouter.ai/api/v1/models'),
  unit: z.literal('USD per million text tokens; request in USD'),
  asOf: date,
  models: z.record(routerId, routerEntry).refine((rows) => Object.keys(rows).length > 0),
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
const id = z
  .string()
  .max(200)
  .regex(/^[a-zA-Z0-9][\w.@-]*$/)
const models = z.record(id, entry)
export const referenceSchema = z
  .strictObject({
    version: z.literal(3),
    revision,
    asOf: date,
    flex: flexGrantsSchema.optional(),
    unit: z.literal('USD per million text tokens, standard streaming'),
    sources: z.array(z.url({ protocol: /^https$/ }).max(512)).max(50),
    googleAliases: z.record(id, id),
    google: models,
    vertex: models,
    vertexRegional: models,
    openai: models,
    openrouter: openrouter.optional(),
    anthropic: models,
  })
  .refine((doc) => !doc.openrouter || doc.openrouter.asOf <= doc.asOf)
  .refine(
    (doc) =>
      doc.flex === undefined ||
      doc.flex.every(
        (grant) =>
          dateOf(grant) <= doc.asOf &&
          (grant.provider !== 'google' || !Object.hasOwn(doc.googleAliases, grant.model)),
      ),
    'Flex는 정확한 모델에만 지정하며 확인일과 검증일은 카탈로그 기준일을 넘을 수 없습니다.',
  )
  .refine(
    (doc) =>
      Object.keys(doc.google).length > 0 &&
      [doc.google, doc.vertexRegional, doc.openai, doc.anthropic].every((group) =>
        Object.values(group).every((row) => row.cacheOptimization === undefined),
      ) &&
      Object.entries(doc.vertex).every(
        ([model, { cacheOptimization }]) =>
          !cacheOptimization ||
          (dateOf(cacheOptimization) <= doc.asOf &&
            (!('officialAt' in cacheOptimization) || interactionsModel.test(model))),
      ) &&
      Object.entries(doc.googleAliases).every(
        ([alias, target]) => !Object.hasOwn(doc.google, alias) && Object.hasOwn(doc.google, target),
      ) &&
      Object.values(doc.openai).every((row) => row.searchChat === undefined) &&
      Object.values(doc.anthropic).every(
        (row) => !row.levels && !row.flexRates && row.searchChat === undefined,
      ),
    '모델 목록, 별칭과 제공자별 항목을 확인하세요.',
  )
export type ReferenceDocument = z.infer<typeof referenceSchema>

// Only a projection of a validated row is stored with the selected connection.
export const savedReferenceSchema = z.strictObject({ ...fields, ...routerFields, revision, asOf: date })
