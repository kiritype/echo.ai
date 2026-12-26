import { t, locale } from '../../i18n/index.ts'
import { ChevronDown } from 'lucide-react'
import { maxOnceTurns, type Context } from '../../../shared/types.ts'
import type { RecallReport, TokenReceipt } from '../../../shared/chat/tokenReceipt.ts'

const number = (value: number) => value.toLocaleString(locale())
const sources = () => ({
  chunk: t('context.recall.previousChunk'),
  semantic: t('context.recall.semanticMatch'),
  past: t('context.recall.pastState'),
  current: t('context.recall.currentState'),
  input: t('usage.currentInput'),
  recent: t('context.recall.recentChat'),
  both: t('context.recall.inputAndHistory'),
  pin: t('common.pin'),
  once: t('chat.thisReplyOnly'),
})
const methods = () => ({
  hybrid: t('context.recall.hybridMode'),
  keyword: t('common.keywords'),
  fallback: t('context.recall.keywordFallback'),
})
const selectionStatus = () => ({
  history: t('context.recall.includedInHistory'),
  budget: t('context.recall.overBudget'),
  limit: t('context.recall.turnLimit'),
  disabled: t('context.recall.searchDisabled'),
  empty: t('context.recall.noExcerpt'),
  unavailable: t('context.recall.unavailableTurn'),
})

export function HistoryLimitNote({
  record,
}: {
  record: Pick<TokenReceipt, 'recallReport' | 'historyAvailable' | 'historyIncluded'>
}) {
  const { recallReport, historyAvailable, historyIncluded } = record
  if (!recallReport || historyAvailable === undefined || historyIncluded === undefined) return null
  const requested = Math.min(recallReport.recentTurns, historyAvailable)
  const pinsInWindow =
    recallReport.selected?.filter(
      (s) =>
        s.mode === 'pin' &&
        s.originalTokens !== undefined &&
        s.outcome === 'included' &&
        s.turn > historyAvailable - requested,
    ).length ?? 0
  const omitted = requested - historyIncluded - pinsInWindow
  if (omitted <= 0) return null
  const recovered = recallReport.included.filter((item) => item.recentFallback).length
  return (
    <div className="retry-note">
      {t('context.recall.historyOmitted', requested, omitted)}
      {recovered > 0 && t('context.recall.recoveredTurns', number(recovered))}
    </div>
  )
}

type Props = {
  report: RecallReport
  historyAvailable?: number
  preview?: boolean
  terms?: Context['recallTerms']
}

export function RecallReportPanel(props: Props) {
  const { omittedCharacters, omittedPinned, omittedSummary } = props.report
  const missing = [
    omittedCharacters && t('context.recall.conditionalCharacters', number(omittedCharacters)),
    omittedPinned && t('context.recall.pinnedMemories', number(omittedPinned)),
    omittedSummary &&
      (props.report.chunkTurns === undefined
        ? t('context.recall.cumulativeSummary')
        : t('memory.sharedMemo')),
  ].filter(Boolean)
  return (
    <>
      {missing.length > 0 && (
        <div className="retry-note">{t('context.recall.omittedByLimit', missing.join(' · '))}</div>
      )}
      <SelectionStatus {...props} />
      <RecallMatches {...props} />
    </>
  )
}

function SelectionStatus({ report, preview }: Props) {
  const { selected = [], excludedCount = 0 } = report
  // Quoted turns already have an entry with the source, tokens and excerpt status below.
  const groups = new Map<string, string[]>()
  let blocked = false
  for (const { turn, mode, outcome, originalTokens } of selected) {
    if (mode === 'pin' && originalTokens !== undefined) {
      const label = outcome === 'included' ? t('context.recall.fullText') : selectionStatus()[outcome]
      const key = t('context.recall.pinnedTokens', label, number(originalTokens))
      const turns = groups.get(key) ?? []
      turns.push(t('chat.turn', number(turn)))
      groups.set(key, turns)
      continue
    }
    if (outcome === 'included') continue
    if (mode === 'once' && outcome !== 'history') blocked = true
    const label = sources()[mode] + ' · ' + selectionStatus()[outcome]
    const turns = groups.get(label) ?? []
    turns.push(t('chat.turn', number(turn)))
    groups.set(label, turns)
  }
  if (!groups.size && !excludedCount) return null
  return (
    <div className="receipt-caption recall-selection">
      {preview && blocked && (
        <div role="alert" className="retry-note">
          {t('context.recall.missingOneTimeTurn')}
        </div>
      )}
      {Array.from(groups, ([label, turns]) => (
        <div key={label}>
          <b>{turns.join(', ')}</b> ·{' '}
          {turns.length > 1
            ? label.replace(t('context.recall.approximate'), t('context.recall.approximatePerTurn'))
            : label}
        </div>
      ))}
      {excludedCount > 0 && <div>{t('context.recall.excludedFromSearch', number(excludedCount))}</div>}
    </div>
  )
}

function RecallMatches({ report, historyAvailable, preview, terms }: Props) {
  const { enabled, recentTurns, budget, limit, matches, included } = report
  const chunked = report.chunkTurns !== undefined
  const method = !recentTurns
    ? t('context.recall.pausedByHistory')
    : !enabled
      ? t('context.recall.autoSearchOff')
      : report.method && methods()[report.method]
  if (chunked && !matches && !report.filtered && !report.uncovered) {
    const why = !recentTurns
      ? null
      : historyAvailable !== undefined && historyAvailable <= recentTurns
        ? t('context.recall.allTurnsRecent')
        : enabled && report.rejected
          ? t('context.recall.belowThreshold', number(report.rejected))
          : enabled
            ? t('context.recall.nothingToAdd')
            : null
    return (
      <div className="receipt-caption">
        {t('context.recall.memoryChunks')}
        {method && <span className="recall-method"> · {method}</span>}
        {why && ' · ' + why}
      </div>
    )
  }
  if (!chunked && (!enabled || !matches)) {
    const status = !enabled
      ? recentTurns
        ? t('common.off')
        : t('context.recall.disabledByInput')
      : report.selected?.length
        ? t('context.recall.noQuotes')
        : historyAvailable !== undefined && historyAvailable <= recentTurns
          ? t('context.recall.noOlderTurns', recentTurns)
          : t('context.recall.noMatches')
    return <div className="receipt-caption">{t('context.recall.historySummary', status)}</div>
  }
  const omitted = matches - included.length
  const recentMatches = report.recentMatches ?? included.filter((item) => item.recentFallback).length
  const olderMatches = matches - recentMatches
  const matchLabel = report.selected?.length ? t('context.recall.candidates') : t('context.recall.matches')
  const choices = new Map(
    report.selected?.filter((s) => s.outcome === 'included').map((s) => [s.turn, s.mode]),
  )
  const once = included.filter((item) => (choices.get(item.turn) ?? item.source) === 'once').length
  const pinned = included.filter((item) => (choices.get(item.turn) ?? item.source) === 'pin').length
  const complete = included.filter((item) => item.source === 'chunk')
  const search = included.filter((item) => item.source !== 'chunk')
  const semanticCount = search.filter((item) => item.source === 'semantic' || item.semantic).length
  const searchCost = search.reduce((sum, item) => sum + item.tokens, 0)
  const tokens = included.reduce((sum, item) => sum + item.tokens, 0)
  return (
    <details className="lore-report">
      <summary>
        <span className="lore-report-label">
          <strong>{chunked ? t('context.recall.memoryChunks') : t('context.recall.historySearch')}</strong>
          <span className="lore-report-meta">
            <span className="lore-report-linked">
              {chunked
                ? t(
                    'context.recall.previousTurnSummary',
                    complete.length,
                    report.chunkAvailable ?? 0,
                    enabled ? t('context.recall.search') : t('context.recall.manualSelection'),
                    search.length,
                  )
                : t(
                    'context.recall.turnStatus',
                    included.length,
                    preview ? t('context.recall.planned') : t('context.recall.included'),
                  )}
            </span>
            {chunked && method && <span className="recall-method">{method}</span>}
            {semanticCount > 0 && <span>{t('context.recall.semanticTurns', number(semanticCount))}</span>}
            {once > 0 && <span>{t('context.recall.oneTimeTurns', once)}</span>}
            {pinned > 0 && <span>{t('context.recall.pinnedTurns', pinned)}</span>}
            {omitted > 0 && <span>{t('context.recall.overLimitCount', number(omitted))}</span>}
            <span>
              {t('context.recall.estimatedCount', number(tokens))}
              {!chunked && ' / ' + number(budget)}
              {t('common.tokens')}
            </span>
          </span>
        </span>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className="lore-report-list">
        <div className="lore-report-caption">
          {chunked && (
            <>
              {enabled && report.sensitivity !== undefined && (
                <span>{t('context.recall.sensitivity', report.sensitivity)}</span>
              )}
              <span>
                {enabled ? t('context.recall.search') : t('context.recall.manualSelection')}
                {t('context.recall.tokenUsage', number(searchCost), number(budget))}
              </span>
              {!!report.rejected && <span>{t('context.recall.rejectedTurns', number(report.rejected))}</span>}
              {!!report.filtered && (
                <span>{t('context.recall.lowSensitivityTurns', number(report.filtered))}</span>
              )}
              {!!report.uncovered && (
                <span>{t('context.recall.unusedKeywords', number(report.uncovered))}</span>
              )}
            </>
          )}
          {!chunked && olderMatches > 0 && (
            <span>{t('context.recall.olderTurnSummary', recentTurns, number(olderMatches), matchLabel)}</span>
          )}
          {recentMatches > 0 && (
            <span>{t('context.recall.missingRecentSummary', number(recentMatches), matchLabel)}</span>
          )}
          <span>
            {chunked && (enabled ? t('context.recall.searchPrefix') : t('context.recall.selectionPrefix'))}
            {t('context.budget.maximum')}
            {enabled ? limit : Math.min(limit, maxOnceTurns)}
            {t('context.recall.turnUnit')}
          </span>
          {omitted > 0 && <span>{t('context.recall.inclusionLimits')}</span>}
        </div>
        {!!included.length && (
          <ul aria-label={t('context.recall.retrievedHistory')}>
            {included.map(({ turn, source, hits, tokens, excerpt, recentFallback, score, semantic }) => {
              const mode = choices.get(turn)
              const manual = source === 'pin' || source === 'once' || !!mode
              const keywords =
                !manual && hits > 0 && preview && terms?.find((entry) => entry.turn === turn)?.keywords
              return (
                <li key={turn} className="recall-entry">
                  <b>
                    {t('context.recall.turnPrefix', number(turn))}
                    {excerpt ? t('context.recall.excerpt') : t('context.recall.fullMessage')}
                  </b>
                  <span className="lore-report-meta">
                    {recentFallback && (
                      <span className="lore-report-linked">{t('context.recall.recentFallback')}</span>
                    )}
                    <span className={manual || source === 'semantic' ? 'lore-report-linked' : undefined}>
                      {sources()[mode ?? source]}
                      {source !== 'chunk' &&
                        hits > 0 &&
                        !manual &&
                        t('context.recall.matchedKeywords', number(hits))}
                    </span>
                    {semantic && source !== 'semantic' && !manual && (
                      <span className="lore-report-linked">{t('context.recall.semanticSimilarity')}</span>
                    )}
                    {source !== 'semantic' && score !== undefined && (
                      <span>{t('context.recall.relevanceScore', number(score))}</span>
                    )}
                    <span>{t('context.lore.approximateTokens', number(tokens))}</span>
                  </span>
                  {keywords && keywords.length > 0 && <bdi>{keywords.join(' · ')}</bdi>}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </details>
  )
}
