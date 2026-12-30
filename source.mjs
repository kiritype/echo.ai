import { z } from 'zod'
import {
  cap,
  fields,
  flexRoute,
  header,
  id,
  interactionsModel,
  rates,
  routerId,
  routerSource,
} from './schema.mjs'

const priceFields = { standard: rates.optional(), flex: rates.optional() }
function review(method) {
  return z
    .strictObject({
      official: z.enum(['unknown', 'supported', 'unsupported']),
      source: z.url({ protocol: /^https$/ }).optional(),
      checkedAt: z.iso.date().optional(),
      verification: z.enum(['pending', 'verified', 'recheck']),
      method: method.optional(),
      verifiedAt: z.iso.date().optional(),
      suspended: z.boolean().optional(),
    })
    .refine(
      (review) =>
        !!review.source === !!review.checkedAt &&
        (review.official === 'unknown' || review.source) &&
        !!review.method === !!review.verifiedAt &&
        (review.verification === 'recheck' || !!review.method === (review.verification === 'verified')),
      '공식 지원에는 출처와 확인일, 검증 완료에는 방법과 검증일이 필요합니다.',
    )
    .optional()
}
const features = z
  .strictObject({
    flex: review(z.enum(['receipt', 'response'])),
    cacheOptimization: review(z.literal('interactions-comparison')),
    automaticCache: review(z.literal('usage')),
    noWrite: review(z.literal('response')),
    prefix: review(z.literal('usage')),
  })
  .optional()

function blocked(review) {
  return review?.suspended || review?.verification === 'recheck' || review?.official === 'unsupported'
}
function grantDate(review, support = review) {
  if (review?.verification === 'verified') return { verifiedAt: review.verifiedAt }
  if (support?.official === 'supported') return { officialAt: support.checkedAt }
}
const limits = { contextWindow: cap, maxOutput: cap }
const direct = z.record(
  id,
  z.strictObject({
    ...limits,
    maxInput: cap,
    asOf: z.iso.date().optional(),
    levels: fields.levels,
    searchChat: fields.searchChat,
    pricing: z
      .strictObject({
        ...priceFields,
        standard: rates,
        validUntil: fields.validUntil,
        nextStandard: fields.nextRates,
        nextFlex: fields.nextFlexRates,
      })
      .optional(),
    features,
  }),
)
const openrouter = z.record(
  routerId,
  z.strictObject({
    ...limits,
    features,
    pricing: z
      .strictObject({ ...priceFields, flexValidUntil: z.iso.date().optional() })
      .refine((value) => value.standard || value.flex, 'OpenRouter 단가를 입력하세요.')
      .optional(),
  }),
)

const sourceSchema = z
  .strictObject({
    format: z.literal(1),
    ...header,
    openrouterAsOf: z.iso.date(),
    routes: z.strictObject({
      google: direct,
      vertex: direct,
      vertexRegional: direct,
      openai: direct,
      anthropic: direct,
      openrouter,
    }),
  })
  .refine((source) => source.sources.includes(routerSource), 'OpenRouter 목록의 출처를 확인하세요.')

// Only client fields are emitted. Validate the resulting v3 document before
// generating the two older formats from it.
export function projectSource(candidate) {
  const { format, routes, openrouterAsOf, sources, ...metadata } = sourceSchema.parse(candidate)
  const doc = { version: 3, ...metadata, sources: sources.filter((url) => url !== routerSource), flex: [] }
  for (const [provider, entries] of Object.entries(routes)) {
    const models = {}
    for (const [model, { pricing, features, ...row }] of Object.entries(entries)) {
      const location = provider + '/' + model
      if (row.asOf > metadata.asOf) throw Error(location + '의 기준일이 카탈로그보다 늦습니다.')
      for (const review of Object.values(features ?? {})) {
        if (
          (review.source && !sources.includes(review.source)) ||
          review.checkedAt > metadata.asOf ||
          review.verifiedAt > metadata.asOf
        )
          throw Error(location + '의 공식 출처와 확인일·검증일을 확인하세요.')
      }
      if (provider === 'google' && Object.hasOwn(metadata.googleAliases, model))
        throw Error(location + '은 별칭으로만 사용하세요.')
      const flex = features?.flex
      if (flex && !blocked(flex)) {
        const date = grantDate(flex)
        if (date && flexRoute({ provider, model })) doc.flex.push({ provider, model, ...date })
        else if (date?.verifiedAt) throw Error(location + '은 앱에서 Flex를 처리할 수 없습니다.')
      }
      const cache = features?.cacheOptimization
      const automatic = features?.automaticCache
      const compatible = provider === 'vertex' && interactionsModel.test(model)
      if (cache?.verification === 'verified' && !blocked(cache) && !compatible)
        throw Error(location + '은 앱에서 캐시 최적화를 처리할 수 없습니다.')
      if (provider === 'vertex' && (blocked(cache) || blocked(automatic))) row.cacheOptimization = false
      else if (compatible && automatic?.official === 'supported')
        row.cacheOptimization = { mode: 'interactions', ...grantDate(cache, automatic) }
      if (pricing) {
        const { standard, flex, validUntil, nextStandard, nextFlex, flexValidUntil } = pricing
        if (standard) row.rates = standard
        if (flex) row.flexRates = flex
        if (validUntil) row.validUntil = validUntil
        if (nextStandard) row.nextRates = nextStandard
        if (nextFlex) row.nextFlexRates = nextFlex
        if (flexValidUntil) row.flexValidUntil = flexValidUntil
      }
      // A review can exist before the first price or limit. Do not send empty rows.
      if (Object.keys(row).some((key) => key !== 'asOf')) models[model] = row
      else if (!Object.keys(features ?? {}).length) throw Error(location + '에 모델 정보가 없습니다.')
    }
    if (provider === 'openrouter') {
      doc.openrouter = {
        source: routerSource,
        asOf: openrouterAsOf,
        unit: 'USD per million text tokens; request in USD',
        models,
      }
    } else doc[provider] = models
  }
  return doc
}
