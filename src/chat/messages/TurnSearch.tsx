import { t, useLocale } from '../../i18n/index.ts'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Ban,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CirclePlus,
  List,
  Pin,
  Search,
  X,
} from 'lucide-react'
import {
  characterNameKey,
  maxOnceTurns,
  type Memory,
  type Room,
  type Turn,
  type TurnChunk,
  type TurnRecallMode,
} from '../../../shared/types.ts'
import { renderNames, type NameRange } from '../../../shared/chat/names.ts'

type TurnSearchActions = {
  start?: 'find' | 'list' | 'once'
  onClose?: () => void
  onMatch?: (index?: number) => void
  onceIds?: string[]
  onOnce?: (ids: string[]) => void
  onTurnRecall?: (answerId: string, mode: TurnRecallMode | 'auto') => Promise<void>
  onJump?: (inputIndex: number) => void
}

const filters = {
  all: 'common.all',
  pin: 'common.pin',
  exclude: 'chat.excludeFromSearch',
  once: 'chat.thisReplyOnly',
} as const
type Filter = keyof typeof filters
const pageSize = 6

// Match the bubble's name expansion, including protected code, addresses
// and greetings whose names were frozen when the room was created.
export function indexMessages(messages: Turn[], userName?: string, title?: string, opening?: NameRange[]) {
  return messages.map(({ role, content }, i) => {
    const displayed =
      (i === 0 && opening) || userName === undefined ? content : renderNames(content, { userName, title })
    const raw = characterNameKey(content)
    const key = displayed === content ? raw : characterNameKey(displayed) + '\n' + raw
    return { role, content, displayed, key }
  })
}

// Use the same turn numbers as recall, but only expose complete exchanges.
export function indexTurns(
  messages: (Turn & { key?: string })[],
  chunks: TurnChunk[] = [],
  facts: Memory['facts'] = [],
) {
  const chunksByTurn = new Map(chunks.map((chunk) => [chunk.turn, chunk]))
  const factsById = new Map(facts.map((fact) => [fact.id, fact]))
  let turn = 0
  return messages
    .flatMap((message, inputIndex) => {
      if (message.role !== 'user') return []
      turn++
      const answer = messages[inputIndex + 1]
      if (answer?.role !== 'assistant') return []
      const chunk = chunksByTurn.get(turn)
      const memory = chunk && {
        summary: chunk.summary,
        source: chunk.source,
        keywords: chunk.keywords.join(' · '),
        characters: chunk.characters.join(' · '),
        facts: chunk.factIds
          .flatMap((id) => {
            const fact = factsById.get(id)
            if (!fact) return []
            const state = fact.pending
              ? t('memory.pendingReview')
              : fact.validUntil !== undefined
                ? t('memory.retired')
                : ''
            return [state ? `${fact.content} (${state})` : fact.content]
          })
          .join('\n'),
        relations: chunk.relations
          .map(({ from, to, label, detail }) =>
            [`${from} → ${to}`, label, detail].filter(Boolean).join(' · '),
          )
          .join('\n'),
      }
      return [
        {
          turn,
          inputIndex,
          input: message.key ?? characterNameKey(message.content),
          answer: answer.key ?? characterNameKey(answer.content),
          ...(memory && {
            memory,
            metadata: characterNameKey(
              [memory.summary, memory.keywords, memory.characters, memory.facts, memory.relations].join('\n'),
            ),
          }),
        },
      ]
    })
    .reverse()
}

export function searchTurns(
  index: ReturnType<typeof indexTurns>,
  rules: Room['turnRecall'],
  messageIds: Room['messageIds'],
  onceIds: string[],
  query: string,
  filter: Filter,
) {
  const keywords = characterNameKey(query)
  const number = /^(?:(?:#|turn)\s*(\d+)|(\d+)\s*(?:턴|ターン))$/i.exec(keywords)
  const terms = !keywords || number ? [] : [...new Set(keywords.split(' '))]
  const counts = { all: 0, pin: 0, exclude: 0, once: 0 }
  const results = index.flatMap(({ turn, inputIndex, input, answer, metadata, memory }) => {
    if (number && turn !== Number(number[1] ?? number[2])) return []
    if (
      keywords !== String(turn) &&
      !terms.every((term) => input.includes(term) || answer.includes(term) || metadata?.includes(term))
    )
      return []
    const id = messageIds?.[inputIndex + 1]
    const rule = id ? rules?.[id] : undefined
    const once = !!id && onceIds.includes(id)
    counts.all++
    if (rule) counts[rule]++
    if (once) counts.once++
    if (filter !== 'all' && (filter === 'once' ? !once : rule !== filter)) return []
    // Expand only when a transcript excerpt alone would hide why this turn matched.
    const expand = terms.some(
      (term) => !input.includes(term) && !answer.includes(term) && metadata?.includes(term),
    )
    return [{ turn, inputIndex, id, rule, once, ...(memory && { memory, expand }) }]
  })
  return { terms, results, counts }
}

// Prefer what the reader saw. Show original notation when only the raw
// message can explain a match, including a mixed name and notation query.
export function MessageExcerpt({
  message: { content, displayed },
  terms,
}: {
  message: ReturnType<typeof indexMessages>[number]
  terms: string[]
}) {
  if (displayed === content) return <TurnExcerpt content={content} terms={terms} />
  const shown = characterNameKey(displayed)
  const raw = characterNameKey(content)
  const originalOnly = terms.filter((term) => !shown.includes(term) && raw.includes(term))
  if (!originalOnly.length) return <TurnExcerpt content={displayed} terms={terms} />
  if (terms.every((term) => !shown.includes(term) || raw.includes(term)))
    return <TurnExcerpt content={content} terms={terms} />
  return (
    <span>
      <TurnExcerpt content={displayed} terms={terms} />
      {t('chat.sourceSeparator')}
      <TurnExcerpt content={content} terms={originalOnly} />
    </span>
  )
}

// Only build excerpts for the visible page. Never interpret transcript markup or load remote media.
export function TurnExcerpt({ content, terms, full }: { content: string; terms: string[]; full?: boolean }) {
  const normalized = content.normalize('NFKC').trim()
  const text = full ? normalized : normalized.replace(/\s+/gu, ' ')
  let key = text.toLowerCase()
  const parts: ReactNode[] = []
  let start = 0
  let end = full ? text.length : Math.min(text.length, 104)
  while (terms.length && start < end) {
    let hit = Infinity
    let length = 0
    for (const term of terms) {
      const i = key.indexOf(term, start)
      if (i >= 0 && (i < hit || (i === hit && term.length > length))) {
        hit = i
        length = term.length
      }
    }
    if (!length) break
    if (!full && !parts.length) {
      start = Math.max(0, hit - 32)
      end = Math.min(text.length, start + Math.max(104, length + 48))
      if (start) parts.push('…')
      // Subsequent hits need only scan the visible excerpt.
      key = key.slice(0, end)
    }
    if (hit >= end) break
    parts.push(text.slice(start, hit), <mark key={hit}>{text.slice(hit, hit + length)}</mark>)
    start = hit + length
  }
  return (
    <span>
      {parts}
      {text.slice(start, end)}
      {end < text.length && '…'}
    </span>
  )
}

export function TurnSearch({
  room,
  workTitle,
  external,
  disabled,
  start = 'list',
  onMatch,
  onClose,
  onceIds = [],
  onOnce,
  onJump,
  onTurnRecall,
}: TurnSearchActions & { room: Room; workTitle?: string; external?: boolean; disabled?: boolean }) {
  const language = useLocale()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>(start === 'once' ? 'once' : 'all')
  const [expanded, expandList] = useState(start !== 'find')
  const [hit, move] = useState(0)
  const [error, warn] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState(1)
  const { prefs, turnRecall, messageIds } = room
  const messages = useMemo(
    () => indexMessages(room.messages, prefs.userName, workTitle, room.openingNames),
    [room.messages, prefs.userName, workTitle, room.openingNames],
  )
  const index = useMemo(
    () => indexTurns(messages, room.chunks, room.memory.facts),
    [messages, room.chunks, room.memory.facts, language],
  )
  const { terms, results, counts } = useMemo(
    () => searchTurns(index, turnRecall, messageIds, onceIds, query, filter),
    [index, turnRecall, messageIds, onceIds, query, filter],
  )
  // First scenes and incomplete turns have no pair to pin, but are still searchable.
  const standalone = useMemo(() => {
    if (!terms.length || filter !== 'all') return []
    return messages.flatMap((message, i) => {
      const paired =
        message.role === 'user' ? messages[i + 1]?.role === 'assistant' : messages[i - 1]?.role === 'user'
      if (paired) return []
      return terms.every((term) => message.key.includes(term)) ? [i] : []
    })
  }, [messages, terms, filter])
  const hits = useMemo(() => {
    const key = characterNameKey(query)
    if (!key) return []
    const found = [...standalone]
    for (const { inputIndex } of results) {
      const input = messages[inputIndex].key
      const answer = messages[inputIndex + 1].key
      const inInput = input.includes(key)
      const inAnswer = answer.includes(key)
      if (inInput) found.push(inputIndex)
      if (inAnswer) found.push(inputIndex + 1)
      if (!inInput && !inAnswer) {
        found.push(terms.length && terms.every((t) => answer.includes(t)) ? inputIndex + 1 : inputIndex)
      }
    }
    return found.sort((a, b) => a - b)
  }, [query, messages, results, terms, standalone])
  const cursor = hits.length ? ((hit % hits.length) + hits.length) % hits.length : 0
  const focused = hits[cursor]
  useEffect(() => {
    onMatch?.(expanded ? undefined : focused)
  }, [focused, expanded, onMatch])
  useEffect(() => () => onMatch?.(undefined), [onMatch])
  useEffect(() => {
    panel.current?.scrollTo(0, 0)
  }, [query, filter, page])
  async function change(id: string, mode: TurnRecallMode | 'auto') {
    warn('')
    try {
      await onTurnRecall?.(id, mode)
    } catch (e) {
      warn(e instanceof Error ? e.message : t('common.saveSettingsFailed'))
    }
  }
  const rows = useMemo(
    () =>
      standalone.length
        ? [...results, ...standalone.map((inputIndex) => ({ inputIndex, turn: undefined }))].sort(
            (a, b) => b.inputIndex - a.inputIndex,
          )
        : results,
    [results, standalone],
  )
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  const current = Math.min(page, pages)
  const off = !prefs.historyTurns

  return (
    <section className="turn-search stack" aria-label={t('chat.searchRoom')}>
      <div className="turn-find row">
        <label className="turn-query">
          <Search size={17} />
          <input
            autoFocus
            type="search"
            aria-label={t('chat.searchMessagesAndMemory')}
            placeholder={t('chat.searchPlaceholder')}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.key !== 'Enter' || !hits.length) return
              e.preventDefault()
              if (expanded) {
                if (!disabled) onJump?.(hits[hits.length - 1])
              } else move((n) => n + (e.shiftKey ? -1 : 1))
            }}
            value={query}
            maxLength={160}
            onChange={(e) => {
              setQuery(e.target.value)
              move(0)
              setPage(1)
            }}
          />
        </label>
        {!expanded && (
          <>
            <small role="status">
              {hits.length ? cursor + 1 : 0}/{hits.length}
            </small>
            <button
              className="icon"
              title={t('chat.previousResult')}
              disabled={!hits.length}
              onClick={() => move(hit - 1)}
            >
              <ChevronUp size={16} />
            </button>
            <button
              className="icon"
              title={t('chat.nextResult')}
              disabled={!hits.length}
              onClick={() => move(hit + 1)}
            >
              <ChevronDown size={16} />
            </button>
          </>
        )}
        <button
          className="turn-list-toggle"
          aria-expanded={expanded}
          title={t('chat.searchResults')}
          onClick={() => {
            if (expanded) setFilter('all')
            expandList(!expanded)
          }}
        >
          <List size={16} />
          {expanded ? t('chat.collapseResults') : t('common.list')}
        </button>
        {onClose && (
          <button className="icon" title={t('chat.closeSearch')} onClick={onClose}>
            <X size={16} />
          </button>
        )}
      </div>
      {expanded && (
        <div className="turn-list stack" ref={panel}>
          <div className="turn-filters row" role="group" aria-label={t('chat.searchFilters')}>
            {(Object.keys(filters) as Filter[]).map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  setFilter(f)
                  move(0)
                  setPage(1)
                }}
              >
                {t(filters[f])} <span>{counts[f] + (f === 'all' ? standalone.length : 0)}</span>
              </button>
            ))}
          </div>
          {error && (
            <div role="alert" className="error">
              {error}
            </div>
          )}
          <div className="hint">
            <details>
              <summary>{t('chat.recallRulesHelp')}</summary>
              <p>{t('chat.pinLimitHint')}</p>
              <p>{t('chat.recallRuleSaveHint')}</p>
              <p>{t('chat.excludeScope')}</p>
              <p>{t('chat.onceScope')}</p>
            </details>
            {off && <strong>{t('chat.onceHistoryHint')}</strong>}
            {external && <p>{t('chat.recallExternalCost')}</p>}
          </div>
          {onceIds.length >= maxOnceTurns && (
            <small role="status">{t('chat.onceLimitHint', maxOnceTurns)}</small>
          )}
          {!index.length && !standalone.length ? (
            <p className="panel hint">{t('chat.searchRequiresExchange')}</p>
          ) : (
            <div className="turn-results row">
              <small role="status">{t('chat.searchResultCount', rows.length)}</small>
              {(query || filter !== 'all') && (
                <button
                  onClick={() => {
                    setQuery('')
                    setFilter('all')
                    setPage(1)
                  }}
                >
                  {t('common.reset')}
                </button>
              )}
              {pages > 1 && (
                <nav className="row" aria-label={t('chat.resultPagination')}>
                  <button
                    className="icon"
                    aria-label={t('navigation.previousPage')}
                    disabled={current === 1}
                    onClick={() => setPage(current - 1)}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <small>
                    {current} / {pages}
                  </small>
                  <button
                    className="icon"
                    aria-label={t('navigation.nextPage')}
                    disabled={current === pages}
                    onClick={() => setPage(current + 1)}
                  >
                    <ChevronRight size={16} />
                  </button>
                </nav>
              )}
            </div>
          )}
          {!!index.length && !results.length && !standalone.length && (
            <p className="panel hint">{t('chat.noMatchingMessages')}</p>
          )}
          {rows.slice((current - 1) * pageSize, current * pageSize).map((row) => {
            if (row.turn === undefined) {
              const i = row.inputIndex
              return (
                <article className="turn-match panel" key={i}>
                  <div className="row memory-between">
                    <strong>
                      {i === 0 && messages[i].role === 'assistant'
                        ? t('common.openingScene')
                        : t('chat.message')}
                    </strong>
                    <button disabled={disabled || !onJump} onClick={() => onJump?.(i)}>
                      {t('chat.jumpToMessageLink')}
                      <ArrowUpRight size={15} />
                    </button>
                  </div>
                  <MessageExcerpt message={messages[i]} terms={terms} />
                </article>
              )
            }
            const { turn, inputIndex, id, rule, once, memory, expand } = row
            const target =
              hits.includes(inputIndex + 1) && !hits.includes(inputIndex) ? inputIndex + 1 : inputIndex
            return (
              <article className="turn-match panel" key={id || inputIndex} aria-label={t('chat.turn', turn)}>
                <div className="row memory-between">
                  <strong>
                    {t('chat.turn', turn)}
                    {memory && (
                      <span className="memory-badge">
                        {memory.source === 'model' ? t('memory.modelSummary') : t('memory.excerpt')}
                      </span>
                    )}
                  </strong>
                  <button disabled={disabled || !onJump} onClick={() => onJump?.(target)}>
                    {t('chat.jumpToMessageLink')}
                    <ArrowUpRight size={15} />
                  </button>
                </div>
                {memory && (
                  <>
                    <p className="turn-preview">
                      <b>{t('common.summary')}</b>
                      <TurnExcerpt content={memory.summary} terms={terms} />
                    </p>
                    <details className="turn-chunk" open={expand}>
                      <summary>{t('memory.chunkDetails')}</summary>
                      {[
                        [t('common.summary'), memory.summary],
                        [t('common.keywords'), memory.keywords],
                        [t('relationship.person'), memory.characters],
                        [t('memory.facts'), memory.facts],
                        [t('relationship.changes'), memory.relations],
                      ].map(([label, content]) => (
                        <p key={label}>
                          <b>{label}</b>
                          {content ? (
                            <TurnExcerpt content={content} terms={terms} full />
                          ) : (
                            <span>{t('common.none')}</span>
                          )}
                        </p>
                      ))}
                    </details>
                  </>
                )}
                {(!memory || !!terms.length) && (
                  <>
                    <p>
                      <b>{t('common.input')}</b>
                      <MessageExcerpt message={messages[inputIndex]} terms={terms} />
                    </p>
                    <p>
                      <b>{t('common.reply')}</b>
                      <MessageExcerpt message={messages[inputIndex + 1]} terms={terms} />
                    </p>
                  </>
                )}
                {id ? (
                  <div className="turn-buttons row">
                    {onTurnRecall && (
                      <>
                        <button
                          aria-pressed={rule === 'pin'}
                          disabled={disabled}
                          onClick={() => change(id, rule === 'pin' ? 'auto' : 'pin')}
                        >
                          <Pin size={14} />
                          {rule === 'pin' ? t('common.unpin') : t('chat.pinMemory')}
                        </button>
                        <button
                          aria-pressed={rule === 'exclude'}
                          disabled={disabled}
                          onClick={() => change(id, rule === 'exclude' ? 'auto' : 'exclude')}
                        >
                          <Ban size={14} />
                          {t('chat.excludeFromSearch')}
                        </button>
                      </>
                    )}
                    <button
                      aria-pressed={once}
                      disabled={
                        disabled ||
                        !onOnce ||
                        (!once && (rule === 'pin' || onceIds.length >= maxOnceTurns || off))
                      }
                      title={rule === 'pin' ? t('chat.turnAlreadyPinned') : undefined}
                      onClick={() =>
                        onOnce?.(once ? onceIds.filter((item) => item !== id) : [...onceIds, id])
                      }
                    >
                      <CirclePlus size={14} />
                      {t('chat.thisReplyOnly')}
                    </button>
                  </div>
                ) : (
                  <small>{t('chat.missingMessageId')}</small>
                )}
                {rule === 'exclude' && (
                  <small>{once ? t('chat.onceOverrideHint') : t('chat.excludedChunkHint')}</small>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
