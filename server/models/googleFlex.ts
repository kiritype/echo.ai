import type { FlexInfo } from '../../shared/models/serviceTier.ts'
import { googleModelAliases } from '../../shared/models/google.ts'
import type { Rates } from '../../shared/types.ts'

type Quote = Pick<FlexInfo, 'rates' | 'standard' | 'validUntil' | 'nextRates' | 'nextStandard'>

// /docs/flex-inference.md lists the supported models independently of prices.
// Never interpret an unfamiliar table or a partially parsed row as withdrawal.
function supportedModels(markdown: string) {
  const sections = markdown
    .split(/^## /m)
    .slice(1)
    .filter((s) => /^Supported models(?: \{#supported-models\})?\s*(?:\n|$)/i.test(s))
  if (sections.length !== 1) return
  const rows = sections[0]
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.includes('|'))
  if (
    !/^\|\s*Model\s*\|\s*Flex inference\s*\|$/i.test(rows[0]) ||
    !/^\|\s*:?-+:?\s*\|\s*:?-+:?\s*\|$/.test(rows[1])
  )
    return
  const ids = new Set<string>()
  const seen = new Set<string>()
  for (const row of rows.slice(2)) {
    const match = row.match(
      /^\|\s*\[[^\]]+\]\(\/docs\/models\/([\w-][\w.-]*)\)\s*\|\s*([✔✓✅✗✘❌])\uFE0F?\s*\|$/,
    )
    if (!match) return
    const [, id, mark] = match
    if (seen.has(id)) return
    seen.add(id)
    if (/[✗✘❌]/.test(mark) || /(?:^|-)(?:embedding|image|tts|live|audio|transcribe)(?:-|$)/i.test(id))
      continue
    ids.add(id)
  }
  if (ids.size) return { ids, seen }
}

type Price = { value: number; variable?: boolean; validUntil?: string; next?: number }
const dateLabel = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', dateStyle: 'long' })

function textPrice(cell: string, at: number): Price | undefined {
  // Cache storage is billed hourly. The implicit read rate is separate and
  // may be identical across tiers even when generation costs are halved.
  const price = cell
    .replace(/^\*Same as Standard\*\s*/i, '')
    .replace(/\s*\$\d+(?:\.\d+)?\s*\/\s*1,000,000 tokens per hour\b.*/i, '')
    .replace(/\s+Implicit caching only\b.*/i, '')
  const amount = price.match(/^\$(\d+(?:\.\d+)?)(.*)$/)
  if (!amount || Number(amount[1]) > 1e12) return
  const value = Number(amount[1])
  const condition = amount[2].trim()
  if (
    !condition ||
    /^\(text(?:\s*\/\s*(?:audio|video|image))*\)(?: \$\d+(?:\.\d+)? \(audio\))?$/i.test(condition)
  )
    return { value }
  if (/^, prompts <= (\d+k)(?: tokens)? \$\d+(?:\.\d+)?, prompts > \1(?: tokens)?$/i.test(condition))
    return { value, variable: true }

  const change = condition.match(
    /^through ([A-Za-z]+ \d{1,2}, \d{4})\. \$(\d+(?:\.\d+)?) starting ([A-Za-z]+ \d{1,2}, \d{4})\.?$/,
  )
  if (!change) return
  const through = Date.parse(change[1] + ' UTC')
  const next = Number(change[2])
  const start = through + 86400000
  if (
    !Number.isFinite(through) ||
    next > 1e12 ||
    dateLabel.format(through) !== change[1] ||
    dateLabel.format(start) !== change[3]
  )
    return
  return at >= start
    ? { value: next }
    : { value, validUntil: new Date(through).toISOString().slice(0, 10), next }
}

// /docs/pricing.md embeds separate HTML tables for Standard, Batch, Flex
// and Priority. Parse only the paid USD per million token column.
function paidTable(table: string, at: number) {
  const rows = Array.from(table.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gis), ([, row]) =>
    Array.from(row.matchAll(/<t[dh]\b[^>]*>(.*?)<\/t[dh]>/gis), ([, cell]) =>
      cell
        .replace(/<br\s*\/?>/gi, ' ')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replace(/\s+/g, ' ')
        .trim(),
    ),
  )
  const column = rows[0]?.findIndex((s) => /^Paid Tier, per 1M tokens in USD$/i.test(s))
  if (column === undefined || column <= 0) return
  const rates: Rates = {}
  const changed: Rates = {}
  let validUntil: string | undefined
  for (const row of rows.slice(1)) {
    const key = /^Input price\b/i.test(row[0])
      ? 'input'
      : /^Output price\b/i.test(row[0])
        ? 'output'
        : /^Context caching price\b/i.test(row[0])
          ? 'cacheRead'
          : undefined
    if (!key) continue
    const price = textPrice(row[column] ?? '', at)
    if (!price || rates[key] !== undefined || row.length !== rows[0].length) return {}
    rates[key] = price.value
    if (price.variable) rates.variable = true
    if (price.validUntil) {
      if (validUntil && validUntil !== price.validUntil) return {}
      validUntil = price.validUntil
      changed[key] = price.next
    }
  }
  if (rates.input === undefined || rates.output === undefined) return {}
  return validUntil ? { rates, validUntil, next: { ...rates, ...changed } } : { rates }
}

export function googleFlex(support: string, pricing: string, at: number): Map<string, Quote> | undefined {
  const models = supportedModels(support)
  if (!models || !Number.isFinite(at)) return
  const { ids } = models
  const result = new Map<string, Quote>()
  for (const id of ids) result.set(id, {})
  let recognized = false
  const seen = new Set<string>()
  for (const section of pricing.split(/^## /m).slice(1)) {
    const id = section
      .split('\n', 1)[0]
      .trim()
      .match(/\{#([\w-][\w.-]*)\}$/)?.[1]
    if (!id || !ids.has(id)) continue
    if (seen.has(id)) return
    seen.add(id)
    const tables = new Map<string, ReturnType<typeof paidTable>>()
    for (const [, tier, table] of section.matchAll(/^(Standard|Flex)\s*<table\b[^>]*>(.*?)<\/table>/gms)) {
      if (tables.has(tier)) return
      tables.set(tier, paidTable(table, at))
    }
    const flex = tables.get('Flex')
    const standard = tables.get('Standard')
    if (flex) recognized = true
    if (flex?.validUntil && standard?.validUntil && flex.validUntil !== standard.validUntil) continue
    const quote: Quote = {}
    if (flex?.rates) quote.rates = flex.rates
    if (standard?.rates) quote.standard = standard.rates
    const validUntil = flex?.validUntil ?? standard?.validUntil
    if (validUntil) {
      quote.validUntil = validUntil
      if (flex?.rates) quote.nextRates = flex.next ?? flex.rates
      if (standard?.rates) quote.nextStandard = standard.next ?? standard.rates
    }
    result.set(id, quote)
  }
  if (!recognized) return
  // An explicit entry for the alias, including a denial, takes precedence.
  for (const [alias, canonical] of googleModelAliases) {
    const quote = result.get(canonical)
    if (quote && !models.seen.has(alias)) result.set(alias, quote)
  }
  return result
}
