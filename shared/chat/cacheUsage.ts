import type { TokenReceipt } from './tokenReceipt.ts'

type Entry = Pick<TokenReceipt, 'usage' | 'rates'>

// Compare the same input at its original standard rate with the cache rates
// on that request. Output, fees and the provider's reported total stay intact.
function cachePrices({ usage, rates }: Entry) {
  const { cacheRead, cacheWrite } = usage
  if (cacheRead === undefined || rates?.input === undefined || rates.variable) return
  if (cacheRead && rates.cacheRead === undefined) return
  if (cacheWrite && rates.cacheWrite === undefined) return
  // A separately priced write can offset the entire read discount.
  if (cacheWrite === undefined && rates.cacheWrite !== undefined && rates.cacheWrite !== rates.input) return
  return {
    standard: (cacheRead + (cacheWrite ?? 0)) * rates.input,
    cached: cacheRead * (rates.cacheRead ?? 0) + (cacheWrite ?? 0) * (rates.cacheWrite ?? 0),
  }
}

const valid = (n?: number) => n === undefined || (Number.isSafeInteger(n) && n >= 0)

export function summarizeCache(entries: readonly Entry[]) {
  const read = { tokens: 0, count: 0 }
  const write = { tokens: 0, count: 0 }
  const hit = { tokens: 0, input: 0, count: 0, requestsWithRead: 0 }
  const excluded = { missing: 0, empty: 0, invalid: 0 }
  let standard = 0,
    cached = 0,
    priced = 0
  for (const entry of entries) {
    const { input, cacheRead, cacheWrite } = entry.usage
    if (
      !valid(input) ||
      !valid(cacheRead) ||
      !valid(cacheWrite) ||
      (input !== undefined && (cacheRead ?? 0) + (cacheWrite ?? 0) > input)
    ) {
      excluded.invalid++
      continue
    }
    // Both hit counts use the same measured requests. A reported zero read
    // is a miss. A missing read or missing input cannot establish the rate.
    if (input === 0) excluded.empty++
    else if (input === undefined || cacheRead === undefined) excluded.missing++
    else {
      hit.tokens += cacheRead
      hit.input += input
      hit.count++
      if (cacheRead > 0) hit.requestsWithRead++
    }
    if (cacheRead !== undefined) {
      read.tokens += cacheRead
      read.count++
    }
    if (cacheWrite !== undefined) {
      write.tokens += cacheWrite
      write.count++
    }
    const prices = cachePrices(entry)
    if (prices && Number.isFinite(prices.standard) && Number.isFinite(prices.cached)) {
      standard += prices.standard
      cached += prices.cached
      priced++
    }
  }
  // Equal read discounts and write surcharges can cancel to a tiny signed
  // rounding error. Avoid showing a fictitious sub-won charge.
  const delta = standard - cached
  const usd = Math.abs(delta) <= Number.EPSILON * (standard + cached) ? 0 : delta / 1e6
  return { read, write, hit, excluded, saved: { usd, count: priced } }
}
