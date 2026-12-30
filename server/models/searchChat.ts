import type { TokenReceipt } from '../../shared/chat/tokenReceipt.ts'
import type { SearchPrice } from '../../shared/models/reference.ts'
import type { Provider } from '../../shared/models/config.ts'
import { sourceUrl, type RouterSearchEngine, type SearchAttribution } from '../../shared/models/searchChat.ts'

export type GroundingMetadata = {
  webSearchQueries?: unknown
  groundingChunks?: { web?: { uri?: unknown; title?: unknown } }[]
  searchEntryPoint?: { renderedContent?: unknown }
}

// One collector per generation. The same attribution can be reported repeatedly
// in SSE frames. No query text, URLs or suggestion markup go into receipts.
export class SearchChat {
  readonly routerEngine?: RouterSearchEngine
  private routerCount?: number
  private queries = new Set<string>()
  private sources = new Map<string, string>()
  private suggestions?: string
  private incomplete = false

  constructor(engine?: RouterSearchEngine) {
    this.routerEngine = engine
  }

  private addSource(url: unknown, label: unknown) {
    if (this.sources.size >= 64) return
    const uri = sourceUrl(url)
    if (!uri || this.sources.has(uri)) return
    const title = typeof label === 'string' ? label.trim().slice(0, 300) : ''
    this.sources.set(uri, title || new URL(uri).hostname)
  }

  observeRouter(annotations: unknown, count: unknown) {
    // These are cumulative counters, including usage-only frames with no choices.
    if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) this.routerCount = count
    if (!Array.isArray(annotations)) return
    for (const note of annotations) {
      if (this.sources.size >= 64) break
      if (note?.type === 'url_citation') this.addSource(note.url_citation?.url, note.url_citation?.title)
    }
  }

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
        this.addSource(chunk?.web?.uri, chunk?.web?.title)
      }
    const html = data.searchEntryPoint?.renderedContent
    if (typeof html === 'string' && html.trim() && html.length <= 65536) this.suggestions = html
  }

  attribution(provider: Provider): SearchAttribution | undefined {
    // Omit only the display markup. It may be the sole evidence of a search in usage().
    const suggestions = provider === 'vertex' ? undefined : this.suggestions
    if (!this.sources.size && !suggestions) return
    return {
      sources: Array.from(this.sources, ([uri, title]) => ({ uri, title })),
      ...(suggestions && { suggestions }),
    }
  }

  usage(price?: SearchPrice): NonNullable<TokenReceipt['searchChat']> {
    if (this.routerEngine) return { routerEngine: this.routerEngine, queries: this.routerCount }
    if (!price) throw new Error('검색 단가를 확인할 수 없습니다.')
    // Google reports queries supporting citations, not all billable queries.
    // Never subtract the account's shared free allowance from a local counter.
    const known = !this.incomplete && (this.queries.size > 0 || (!this.sources.size && !this.suggestions))
    const count = known ? { queries: this.queries.size } : {}
    return { ...count, billing: price.billing, unitUsd: price.unitUsd }
  }

  get searched() {
    return !!(
      this.routerCount ||
      this.queries.size ||
      this.incomplete ||
      this.sources.size ||
      this.suggestions
    )
  }
}
