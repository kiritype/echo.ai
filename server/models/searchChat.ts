import type { TokenReceipt } from '../../shared/chat/tokenReceipt.ts'
import { sourceUrl, type SearchAttribution } from '../../shared/models/searchChat.ts'

export type GroundingMetadata = {
  webSearchQueries?: unknown
  groundingChunks?: { web?: { uri?: unknown; title?: unknown } }[]
  searchEntryPoint?: { renderedContent?: unknown }
}

// One collector per generation. The same attribution can be reported repeatedly
// in SSE frames. No query text, URLs or suggestion markup go into receipts.
export class SearchChat {
  private queries = new Set<string>()
  private sources = new Map<string, string>()
  private suggestions?: string
  private incomplete = false

  observe(data?: GroundingMetadata) {
    if (!data) return
    if (Array.isArray(data.webSearchQueries))
      for (const query of data.webSearchQueries) {
        if (typeof query !== 'string' || !query.trim()) continue
        if (query.length > 4096 || this.queries.size >= 100) this.incomplete = true
        else this.queries.add(query.trim())
      }
    if (Array.isArray(data.groundingChunks))
      for (const chunk of data.groundingChunks) {
        if (this.sources.size >= 64) break
        const web = chunk?.web
        const uri = sourceUrl(web?.uri)
        if (!uri || this.sources.has(uri)) continue
        const title = typeof web?.title === 'string' ? web.title.trim().slice(0, 300) : ''
        this.sources.set(uri, title || new URL(uri).hostname)
      }
    const html = data.searchEntryPoint?.renderedContent
    if (typeof html === 'string' && html.trim() && html.length <= 65536) this.suggestions = html
  }

  attribution(): SearchAttribution | undefined {
    if (!this.sources.size && !this.suggestions) return
    return {
      sources: Array.from(this.sources, ([uri, title]) => ({ uri, title })),
      suggestions: this.suggestions,
    }
  }

  usage(model: string): NonNullable<TokenReceipt['searchChat']> {
    // Google reports queries supporting citations, not all billable queries.
    // Never subtract the account's shared free allowance from a local counter.
    const known = !this.incomplete && (this.queries.size > 0 || (!this.sources.size && !this.suggestions))
    const count = known ? { queries: this.queries.size } : {}
    return /^(?:models\/)?gemini-2\.5-/.test(model)
      ? { ...count, billing: 'request', unitUsd: 0.035 }
      : { ...count, billing: 'query', unitUsd: 0.014 }
  }

  get searched() {
    return !!(this.queries.size || this.incomplete || this.sources.size || this.suggestions)
  }
}
