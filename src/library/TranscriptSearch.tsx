import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import type { Catalog } from '../../shared/types.ts'
import { characterNameKey } from '../../shared/types.ts'
import {
  pageHits,
  type SearchCursor,
  type SearchPage,
  type SearchHit,
} from '../../shared/chat/transcriptSearch.ts'
import { t, locale } from '../i18n/index.ts'
import { request, errorText } from '../shared/api/api.ts'
import { RouteLink } from '../shared/ui/RouteLink.tsx'
import { TurnExcerpt } from '../chat/messages/TurnSearch.tsx'
import { messageRoute } from '../chat/messages/messageLink.ts'

export function TranscriptSearch({
  query,
  library,
  navigate,
}: {
  query: string
  library: Catalog
  navigate: (path: string) => void
}) {
  const [pages, setPages] = useState<SearchCursor[]>([])
  const [result, setResult] = useState<SearchPage>({ hits: [] })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(!!query)
  const [attempt, retry] = useState(0)
  const controller = useRef<AbortController>(null)
  const list = useRef<HTMLDivElement>(null)
  const rooms = useMemo(() => new Map(library.rooms.map((r) => [r.id, r])), [library.rooms])
  const works = useMemo(() => new Map(library.bots.map((b) => [b.id, b.title])), [library.bots])
  useEffect(() => {
    if (!query) return
    const abort = new AbortController()
    controller.current = abort
    if (list.current) list.current.scrollTop = 0
    setResult({ hits: [] })
    setBusy(true)
    setError('')
    async function run() {
      const hits: SearchHit[] = []
      let cursor = pages.at(-1)
      do {
        const page = await request<SearchPage>(
          'transcript-search',
          { query, cursor, limit: pageHits - hits.length },
          abort.signal,
        )
        if (abort.signal.aborted) return
        if (page.expired) {
          setResult(page)
          setError(t('nav.stale'))
          return
        }
        hits.push(...page.hits)
        cursor = page.cursor
        if (page.hits.length || !cursor) setResult({ hits: [...hits], cursor })
      } while (cursor && hits.length < pageHits)
    }
    const timer = window.setTimeout(
      () => {
        run()
          .catch((err) => {
            if (!abort.signal.aborted) setError(errorText(err))
          })
          .finally(() => {
            if (!abort.signal.aborted) setBusy(false)
          })
      },
      pages.length ? 0 : 200,
    )
    return () => {
      window.clearTimeout(timer)
      abort.abort()
    }
  }, [query, pages, attempt])
  const terms = characterNameKey(query).split(' ')
  return (
    <section className="transcript-results" aria-label={t('chat.searchResults')}>
      <div className="row">
        <strong>{t('nav.full')}</strong>
        <span className="spacer" />
        {busy && <small role="status">{t('common.loading')}</small>}
        {busy && (
          <button
            className="secondary"
            onClick={() => {
              controller.current?.abort()
              setBusy(false)
              setError(t('nav.stopped'))
            }}
          >
            {t('common.cancel')}
          </button>
        )}
        {!result.expired && (pages.length > 0 || (!busy && result.cursor)) && (
          <nav className="row" aria-label={t('chat.resultPagination')}>
            <button
              className="icon"
              aria-label={t('navigation.previousPage')}
              disabled={!pages.length}
              onClick={() => setPages(pages.slice(0, -1))}
            >
              <ChevronLeft size={17} />
            </button>
            <small>{pages.length + 1}</small>
            <button
              className="icon"
              aria-label={t('navigation.nextPage')}
              disabled={busy || !result.cursor || !!error}
              onClick={() => result.cursor && setPages([...pages, result.cursor])}
            >
              <ChevronRight size={17} />
            </button>
          </nav>
        )}
      </div>
      {error && (
        <div className="row" role="status">
          {error}
          <button className="secondary" onClick={() => (result.expired ? setPages([]) : retry(attempt + 1))}>
            {t('common.retry')}
          </button>
        </div>
      )}
      <div className="transcript-hit-list" ref={list}>
        {!busy && !error && !result.hits.length && (
          <div className="desk-empty stack" role="status">
            <Search size={26} />
            {query ? t('chat.noMatchingMessages') : t('nav.searchHint')}
          </div>
        )}
        {result.hits.map((hit) => {
          const room = rooms.get(hit.roomId)
          const to = messageRoute(hit)
          const work = room && works.get(room.botId)
          return (
            <RouteLink className="transcript-hit" key={hit.messageId} to={to} activate={() => navigate(to)}>
              <span className="row">
                <strong>{room?.title ?? t('nav.stale')}</strong>
                <small>{work}</small>
                <span className="spacer" />
                <small>
                  {hit.turn ? t('chat.turn', hit.turn) : t('common.openingScene')} ·{' '}
                  {hit.role === 'user' ? t('common.input') : t('common.reply')}
                </small>
                <small>{new Date(hit.updated).toLocaleString(locale())}</small>
              </span>
              <TurnExcerpt content={hit.excerpt} terms={terms} full />
            </RouteLink>
          )
        })}
      </div>
    </section>
  )
}
