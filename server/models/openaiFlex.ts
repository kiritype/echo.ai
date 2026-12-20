import type { Rates } from '../../shared/types.ts'

// The official Markdown price list separates Flex and Batch even when prices match.
// Read the text-token tables only. Never infer support from the standard price.
function tokenPrices(section: string) {
  const prices = new Map<string, Rates>()
  let columns: string[] = []
  for (const row of section.split('\n')) {
    if (!row.startsWith('|')) {
      columns = []
      continue
    }
    const cells = row
      .split('|')
      .slice(1, -1)
      .map((x) => x.trim())
    if (cells[0] === 'Model') {
      columns = cells.map((x) => x.toLowerCase().replace(/^short context /, ''))
      if (!columns.includes('input') || !columns.includes('output')) return
      continue
    }
    if (!columns.length || /^:?-+:?$/.test(cells[0])) continue
    const id = cells[0]?.match(/^([\w.-]+)(?: \(<[\d,]+K context length\))?$/)?.[1]
    if (!id || cells.length !== columns.length || prices.has(id)) return
    function value(name: string) {
      const raw = cells[columns.indexOf(name)]
      if (!raw || !/^\$\d+(?:\.\d+)?$/.test(raw)) return
      const amount = Number(raw.slice(1))
      if (amount <= 1e12) return amount
    }
    const input = value('input'),
      output = value('output'),
      cacheRead = value('cached input')
    if (input === undefined || output === undefined) return
    const rates: Rates = { input, output }
    if (cacheRead !== undefined) rates.cacheRead = cacheRead
    if (value('long context input') !== undefined || value('long context output') !== undefined)
      rates.variable = true
    prices.set(id, rates)
  }
  if (prices.size) return prices
}

export function openaiFlex(text: string) {
  const normalized = text.replaceAll('\r', '')
  if (!/Prices per 1M tokens/i.test(normalized)) return
  const sections = normalized.split(/^#{2,5} /m)
  const table = (title: string) => {
    const matches = sections.filter((section) => section.split('\n', 1)[0].trim() === title)
    if (matches.length === 1) return tokenPrices(matches[0])
  }
  const standard = table('Standard pricing data')
  const flex = table('Flex')
  if (!flex) return
  return new Map([...flex].map(([id, rates]) => [id, { rates, standard: standard?.get(id) }]))
}
