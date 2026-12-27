import { z } from 'zod'

const effortLevels = ['minimal', 'low', 'medium', 'high', 'xhigh']

export const referenceFile = 'model-catalog-v2.json'
export const legacyFile = 'model-catalog-v1.json'
export const referenceLimit = 512 * 1024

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
const date = z.iso.date()
const cap = z.int().positive().max(100_000_000).optional()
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
        row.searchChat !== undefined) &&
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
const catalog = z
  .strictObject({
    version: z.union([z.literal(1), z.literal(2)]),
    revision,
    asOf: date,
    unit: z.literal('USD per million text tokens, standard streaming'),
    sources: z.array(z.url({ protocol: /^https$/ }).max(512)).max(50),
    googleAliases: z.record(id, id),
    google: models,
    vertex: models,
    vertexRegional: models,
    openai: models,
    anthropic: models,
  })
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
export const referenceSchema = catalog.refine((doc) => doc.version === 2, '형식 2 카탈로그가 필요합니다.')
export const legacySchema = catalog.refine((doc) => doc.version === 1, '형식 1 카탈로그가 필요합니다.')
