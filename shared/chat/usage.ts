import type { TokenReceipt } from './tokenReceipt.ts'

// Every field is additive. Keep the denominators so a missing value is
// distinguishable from a reported zero after combining any set of groups.
export function emptyUsage() {
  return {
    requests: 0,
    sceneRequests: 0,
    images: 0,
    failed: 0,
    input: 0,
    inputs: 0,
    output: 0,
    outputs: 0,
    reasoning: 0,
    reasonings: 0,
    cacheRead: 0,
    cacheReads: 0,
    reportedUsd: 0,
    reported: 0,
    estimatedUsd: 0,
    estimated: 0,
    searches: 0,
    pricedSearches: 0,
    searchUsd: 0,
  }
}

export type UsageTotals = ReturnType<typeof emptyUsage>
export type UsageGroup = Pick<TokenReceipt, 'model' | 'connectionId' | 'requestedTier' | 'serviceTier'> & {
  kind: TokenReceipt['kind'] | 'scene' | 'image'
  provider: TokenReceipt['provider'] | 'comfyui'
  day: string
  botId: string
  roomId: string
  totals: UsageTotals
}
export type UsageReport = { today: string; groups: UsageGroup[] }

export function searchCostUsd(search: NonNullable<TokenReceipt['searchChat']>) {
  if (search.queries === 0) return 0
  const units = search.billing === 'request' ? 1 : search.billing === 'query' ? search.queries : undefined
  if (units === undefined || search.unitUsd === undefined) return
  return units * search.unitUsd
}
