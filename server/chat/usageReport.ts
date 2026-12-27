import type { DatabaseSync } from 'node:sqlite'
import type { TokenReceipt } from '../../shared/chat/tokenReceipt.ts'
import { emptyUsage, searchCostUsd, type UsageGroup, type UsageReport } from '../../shared/chat/usage.ts'
import { costUsd } from '../../shared/models/modelCatalog.ts'

function localDay(at: number) {
  const date = new Date(at)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-')
}

// A single streaming read. Leave lore, recall details, message links and
// prompt breakdowns in SQLite. Titles come from the current library by ID.
const projection = `
  SELECT rooms.bot_id, room_id, json_extract(body,
    '$.at', '$.provider', '$.model', '$.kind', '$.connectionId', '$.requestedTier', '$.serviceTier',
    '$.failed', '$.usage', '$.rates', '$.searchChat'
  ) AS fields
  FROM token_receipts JOIN rooms ON rooms.id=room_id
`

export function usageReport(db: DatabaseSync, now = Date.now()): UsageReport {
  const groups = new Map<string, UsageGroup>()
  for (const row of db.prepare(projection).iterate()) {
    const [
      at,
      provider,
      model,
      kind,
      connectionId,
      requestedTier,
      serviceTier,
      failed,
      usage,
      rates,
      search,
    ] = JSON.parse(String(row.fields)) as [
      number,
      TokenReceipt['provider'],
      string,
      TokenReceipt['kind'],
      string | null,
      TokenReceipt['requestedTier'] | null,
      TokenReceipt['serviceTier'] | null,
      boolean | null,
      TokenReceipt['usage'],
      TokenReceipt['rates'] | null,
      TokenReceipt['searchChat'] | null,
    ]
    const day = localDay(at)
    const roomId = String(row.room_id)
    const key = JSON.stringify([day, roomId, provider, model, kind, connectionId, requestedTier, serviceTier])
    let group = groups.get(key)
    if (!group) {
      group = {
        day,
        roomId,
        botId: String(row.bot_id),
        provider,
        model,
        kind,
        connectionId: connectionId ?? undefined,
        requestedTier: requestedTier ?? undefined,
        serviceTier: serviceTier ?? undefined,
        totals: emptyUsage(),
      }
      groups.set(key, group)
    }
    const t = group.totals
    t.requests++
    if (failed) t.failed++
    for (const field of ['input', 'output', 'reasoning', 'cacheRead'] as const) {
      if (usage[field] === undefined) continue
      t[field] += usage[field]
      t[`${field}s`]++
    }
    // Use the price captured for this exact request, before any aggregation.
    const cost = costUsd(rates ?? undefined, usage)
    if (cost !== undefined && Number.isFinite(cost)) {
      if (usage.costUsd !== undefined) {
        t.reported++
        t.reportedUsd += cost
      } else {
        t.estimated++
        t.estimatedUsd += cost
      }
    }
    if (search?.routerEngine) {
      // OpenRouter includes search charges in usage.cost. It can omit the count.
      t.routerSearches++
      if (search.queries !== undefined) {
        t.routerQueries += search.queries
        t.routerCounted++
      }
    } else if (search) {
      t.searches++
      const amount = searchCostUsd(search)
      if (amount !== undefined) {
        t.pricedSearches++
        t.searchUsd += amount
      }
    }
  }
  return { today: localDay(now), groups: Array.from(groups.values()) }
}
