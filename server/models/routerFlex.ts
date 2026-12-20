import { isDeepStrictEqual } from 'node:util'
import { routerInfo } from '../../shared/models/catalogSource.ts'
import type { Rates } from '../../shared/types.ts'

type Quote = { rates?: Rates }
const modelId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i.test(id)

function record(value: unknown) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
}

function activeFlex(row: Record<string, unknown>) {
  return row.service_tier === 'flex' && (row.status === undefined || row.status === 0)
}

function merge(previous: Quote | undefined, row: Record<string, unknown>): Quote {
  // Published token prices already include the endpoint's promotional discount.
  const { rates } = routerInfo(row)
  if (previous && !isDeepStrictEqual(previous.rates, rates)) return { rates: { variable: true } }
  return rates ? { rates } : {}
}

// /endpoints/zdr only covers a subset of providers. Absence is not a negative.
export function routerFlexIndex(data: unknown): Map<string, Quote> {
  const result = new Map<string, Quote>()
  const rows = record(data)?.data
  if (Array.isArray(rows)) {
    for (const item of rows) {
      const row = record(item)
      if (row && modelId(row.model_id) && activeFlex(row))
        result.set(row.model_id, merge(result.get(row.model_id), row))
    }
  }
  return result
}

// A dated canonical slug may resolve to the public base ID. Require an explicit
// match in the response rather than guessing from a shared prefix or variant.
export function routerFlexDetail(data: unknown, model: string): (Quote & { supported: boolean }) | undefined {
  const detail = record(record(data)?.data)
  if (!modelId(model) || !detail || !modelId(detail.id) || !Array.isArray(detail.endpoints)) return
  const id = detail.id
  let confirmed = id === model
  let quote: Quote | undefined
  for (const item of detail.endpoints) {
    const row = record(item)
    if (!row || row.model_id !== id) return
    if (row.service_tier !== null && typeof row.service_tier !== 'string') return
    if (row.status !== undefined && !Number.isInteger(row.status)) return
    if (!confirmed && typeof row.name === 'string' && row.name.endsWith(' | ' + model))
      confirmed = model.split('/')[0] === id.split('/')[0] && /-\d{8}$/.test(model)
    if (activeFlex(row)) quote = merge(quote, row)
  }
  if (confirmed) return quote ? { supported: true, ...quote } : { supported: false }
}
