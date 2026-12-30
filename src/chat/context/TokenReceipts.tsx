import { t, locale, providerName } from '../../i18n/index.ts'
import { useEffect, useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { summarizeCache } from '../../../shared/chat/cacheUsage.ts'
import { searchCostUsd } from '../../../shared/chat/usage.ts'
import { memoryOutputMessages } from '../../../shared/chat/memoryOutput.ts'
import {
  inputLabels,
  summarizeReceipts,
  type InputParts,
  type RoomReceipt,
  type TokenReceipt,
} from '../../../shared/chat/tokenReceipt.ts'
import type { AnswerSelection, MemoryChanges, Rates, Room } from '../../../shared/types.ts'
import { costUsd } from '../../../shared/models/modelCatalog.ts'
import { request, errorText } from '../../shared/api/api.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'
import { Modal } from '../../shared/ui/Modal.tsx'
import { LoreReportPanel } from './LoreReport.tsx'
import { HistoryLimitNote, RecallReportPanel } from './RecallReport.tsx'
import { routerEngineLabel } from '../session/routerEngineLabel.ts'

const number = (value: number) => value.toLocaleString(locale())
const kinds = () => ({
  chat: t('common.reply'),
  retry: t('usage.regeneration'),
  memory: t('common.memoryAndRelationships'),
})
const fields = () => ({
  input: t('common.input'),
  visible: t('context.receipt.replyBody'),
  reasoning: t('context.receipt.reasoning'),
  output: t('usage.totalOutput'),
})
const tierNames = () => ({
  standard: t('common.standard'),
  flex: 'Flex',
  priority: t('common.priority'),
  other: t('common.other'),
})

function tierLabel({ requestedTier, serviceTier }: TokenReceipt) {
  if (!serviceTier)
    return requestedTier ? t('context.receipt.unconfirmedTier', tierNames()[requestedTier]) : ''
  const applied = t('context.receipt.appliedTier', tierNames()[serviceTier])
  return requestedTier && requestedTier !== serviceTier
    ? t('context.receipt.tierChange', tierNames()[requestedTier], applied)
    : applied
}

// Compare the two price sheets for identical measured input, cache and output.
// The provider's actual charge remains the source of truth for receipt totals.
function tierCost(rates: Rates | undefined, usage: TokenReceipt['usage']) {
  if (!rates || rates.variable) return
  for (const key of ['cacheRead', 'cacheWrite', 'reasoning'] as const) {
    const base = key === 'reasoning' ? rates.output : rates.input
    if (usage[key] === undefined && rates[key] !== undefined && rates[key] !== base) return
    if (key !== 'reasoning' && usage[key] && rates[key] === undefined) return
  }
  return costUsd(rates, { ...usage, costUsd: undefined })
}

function FlexSavings({ entries, compact = false }: { entries: TokenReceipt[]; compact?: boolean }) {
  const { detail, money } = useCostDisplay()
  let delta = 0
  let measured = 0
  let confirmed = 0
  for (const entry of entries) {
    if (entry.serviceTier !== 'flex') continue
    confirmed++
    const standard = tierCost(entry.standardRates, entry.usage)
    const flex = tierCost(entry.rates, entry.usage)
    if (standard === undefined || flex === undefined || !Number.isFinite(standard - flex)) continue
    measured++
    delta += standard - flex
  }
  if (!confirmed) return null
  const amount = compact ? money : detail
  return (
    <div className="receipt-savings">
      {t('context.receipt.flexComparison')}
      {delta < 0 ? t('context.receipt.estimatedExtra') : t('context.receipt.estimatedSavings')}{' '}
      <b>{measured ? amount(Math.abs(delta)) : t('common.unknown')}</b>
      {measured > 0 &&
        measured < confirmed &&
        t('context.receipt.sampleRatio', number(measured), number(confirmed))}
      {!compact && measured > 0 && <div>{t('context.receipt.comparisonBasis')}</div>}
    </div>
  )
}

const period = () =>
  new Intl.DateTimeFormat(locale(), {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

export function AnswerReceiptButton({
  latest,
  lore,
  open,
}: {
  latest: boolean
  lore: Room['lastAnswerLore']
  open: () => void
}) {
  const label = !latest
    ? ''
    : !lore
      ? t('context.receipt.noLore')
      : t(
          'context.receipt.loreCount',
          number(lore.count),
          lore.linked ? t('context.receipt.linkedLore', number(lore.linked)) : '',
        )
  const title = t(
    'context.receipt.replyLabel',
    label ? ' · ' + label : '',
    latest && lore?.excluded ? t('context.receipt.excludedLore', number(lore.excluded)) : '',
  )
  return (
    <button
      type="button"
      className={latest ? 'turn-receipt' : 'icon'}
      title={title}
      aria-label={title}
      onClick={open}
    >
      <ReceiptText size={15} aria-hidden="true" />
      {label}
    </button>
  )
}

export function InputBreakdown({ parts }: { parts: InputParts }) {
  const total = Object.values(parts).reduce((sum, n) => sum + n, 0)
  return (
    <section className="receipt-parts">
      <h3>
        {t('context.receipt.inputBreakdown')}
        <small>{t('context.receipt.estimatedTokens', number(total))}</small>
      </h3>
      {(Object.keys(inputLabels) as (keyof InputParts)[]).map((key) => {
        const count = parts[key]
        if (!count && !['system', 'work', 'characters', 'lore'].includes(key)) return null
        const percent = total ? (count / total) * 100 : 0
        return (
          <div key={key} className="receipt-row">
            <span>{t(inputLabels[key])}</span>
            <span className="receipt-meter" aria-hidden="true">
              <i style={{ width: percent + '%' }} />
            </span>
            <b>{number(count)}</b>
            <small>{percent > 0 && percent < 1 ? '<1' : Math.round(percent)}%</small>
          </div>
        )
      })}
    </section>
  )
}

export function MemoryUsageLine({ usage }: { usage: NonNullable<TokenReceipt['memoryUsage']> }) {
  return (
    <span>
      {usage.summary && t('context.memory.sharedMemoIncluded')}
      {t('context.memory.factsAndRelations', number(usage.facts), number(usage.relations))}
    </span>
  )
}

type MemoryUpdate = NonNullable<TokenReceipt['memoryUpdate']>

// A completed request can cover only the oldest pending turns. Do not infer a
// turn number from the message position on older receipts (the opening is optional).
function memoryProgress({ throughTurn, pendingTurns, consumed, remaining }: MemoryUpdate) {
  if (throughTurn === undefined || pendingTurns === undefined)
    return t(
      'context.memory.processedMessages',
      number(consumed),
      remaining ? t('context.memory.pendingCount', number(remaining)) : '',
    )
  const progress =
    throughTurn === 0 ? t('context.memory.openingOnly') : t('context.memory.throughTurn', number(throughTurn))
  if (!pendingTurns) return progress
  const end = pendingTurns > 1 ? '~' + number(throughTurn + pendingTurns) : ''
  return t('context.memory.pendingTurns', progress, number(throughTurn + 1), end)
}

export function MemoryChangeList({ changes }: { changes: MemoryChanges }) {
  return (
    <>
      {changes.invalidated && <div className="hint">{t('context.memory.supersededRecord')}</div>}
      {changes.summaryChanged && (
        <>
          <h4>{t('context.memory.sharedMemoChange')}</h4>
          <div>{changes.summary || t('context.memory.emptyRecord')}</div>
        </>
      )}
      <h4>{t('context.memory.addedFacts', changes.facts.length)}</h4>
      {changes.facts.map((fact, i) => (
        <div key={i}>{fact}</div>
      ))}
      {!!changes.endedFacts?.length && (
        <>
          <h4>{t('context.memory.expiredFacts', changes.endedFacts.length)}</h4>
          {changes.endedFacts.map((fact, i) => (
            <div key={i}>{fact}</div>
          ))}
        </>
      )}
      {!!changes.pendingFacts?.length && (
        <>
          <h4>{t('context.memory.awaitingReview', changes.pendingFacts.length)}</h4>
          <div className="hint">{t('context.memory.unappliedSuggestion')}</div>
          {changes.pendingFacts.map((fact, i) => (
            <div key={i}>{fact}</div>
          ))}
        </>
      )}
      <h4>{t('context.memory.changedRelations', changes.relations.length)}</h4>
      {changes.relations.map((r, i) => (
        <div key={i}>
          <b>
            {r.from} → {r.to} · {r.label}
          </b>
          {r.detail && ' — ' + r.detail}
        </div>
      ))}
    </>
  )
}

function RecordedChanges({ roomId, update }: { roomId: string; update: MemoryUpdate }) {
  const [changes, setChanges] = useState<MemoryChanges>()
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    if (!expanded) return
    let live = true
    setError('')
    request<MemoryChanges>('rooms/' + roomId + '/receipts/memory/' + update.revision)
      .then((value) => {
        if (live) setChanges(value)
      })
      .catch((e) => {
        if (live) setError(errorText(e))
      })
    return () => {
      live = false
    }
  }, [expanded, roomId, update.revision])
  return (
    <details className="receipt-memory" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary>
        <b>{t('context.memory.updates')}</b> ·{' '}
        {update.interval === undefined
          ? t('common.manual')
          : update.interval === 1
            ? t('memory.everyTurn')
            : t('memory.turnInterval', update.interval)}
        {update.throughTurn !== undefined &&
          update.pendingTurns !== undefined &&
          t('context.memory.processedCount', number(update.consumed))}
        <span className="receipt-progress">{t('context.memory.snapshot', memoryProgress(update))}</span>
        {update.chunkCount !== undefined && (
          <span className="receipt-progress">
            {t('context.memory.turnSummaries', number(update.chunkCount))}
            {!!update.localCount && t('context.memory.localExcerpts', number(update.localCount))}
          </span>
        )}
      </summary>
      {error ? (
        <div role="alert" className="error">
          {error}
        </div>
      ) : !changes ? (
        <div>{t('common.loading')}</div>
      ) : (
        <MemoryChangeList changes={changes} />
      )}
    </details>
  )
}

function receiptCost(entries: TokenReceipt[], { detail, settings }: ReturnType<typeof useCostDisplay>) {
  const hasSearch = entries.some((entry) => entry.searchChat)
  const costs = entries
    .map((e) => costUsd(e.rates, { ...e.usage, input: e.usage.input ?? e.estimatedInput }))
    .filter((v) => v !== undefined)
  const reported = entries.filter((e) => e.usage.costUsd !== undefined).length
  if (!costs.length) return hasSearch ? t('context.cost.unknownTokenCost') : undefined
  const label =
    reported < costs.length
      ? hasSearch
        ? t('context.cost.estimatedTokenCost')
        : t('context.cost.estimatedTotal')
      : settings.currency === 'KRW'
        ? t('context.cost.estimateFromProvider')
        : t('context.cost.providerTotal')
  return (
    label +
    detail(costs.reduce((a, b) => a + b, 0)) +
    (costs.length < entries.length ? t('context.cost.partialRequests', costs.length, entries.length) : '')
  )
}

function SearchUsage({ entries, compact = false }: { entries: TokenReceipt[]; compact?: boolean }) {
  const router = entries.flatMap((e) => (e.searchChat?.routerEngine ? [e.searchChat] : []))
  if (!router.length) return <GoogleSearchUsage entries={entries} compact={compact} />
  const known = router.flatMap((s) => (s.queries === undefined ? [] : [s.queries]))
  const engines = [...new Set(router.map((s) => routerEngineLabel(s.routerEngine!)))]
  return (
    <>
      <div className={compact ? 'receipt-search compact' : 'receipt-search'}>
        <div>
          <b>{t('context.search.routerMethod', engines.join(', '))}</b>
          {' · '}
          {known.length
            ? t('context.search.routerQueries', number(known.reduce((a, b) => a + b, 0)))
            : t('context.search.unknownQueryCount')}
          {known.length > 0 &&
            known.length < router.length &&
            t('context.receipt.sampleRatio', number(known.length), number(router.length))}
        </div>
        {!compact && <div>{t('context.search.routerCost')}</div>}
      </div>
      <GoogleSearchUsage entries={entries.filter((e) => !e.searchChat?.routerEngine)} compact={compact} />
    </>
  )
}

function GoogleSearchUsage({ entries, compact }: { entries: TokenReceipt[]; compact: boolean }) {
  const { detail, money } = useCostDisplay()
  const searches = entries.flatMap((entry) => (entry.searchChat ? [entry.searchChat] : []))
  if (!searches.length) return null
  // Gemini 3+ exposes only queries linked to citations. This estimate can
  // be higher or lower than the bill, and stays out of the token total.
  let queries = 0
  let counted = 0
  let priced = 0
  let unknown = 0
  let requests = 0
  let usd = 0
  for (const search of searches) {
    if (search.queries !== undefined) {
      counted++
      queries += search.queries
    }
    if (search.queries === 0) continue
    // Older models bill once per grounded response, including when the
    // response contains evidence of grounding without a query count.
    if (search.billing === 'request') requests++
    const amount = searchCostUsd(search)
    if (amount === undefined) {
      unknown++
      continue
    }
    priced++
    usd += amount
  }
  const first = searches[0]
  const sameRate = searches.every((s) => s.billing === first.billing && s.unitUsd === first.unitUsd)
  const amount = compact ? money : detail
  return (
    <div className={compact ? 'receipt-search compact' : 'receipt-search'}>
      <div>
        <b>
          {t('context.search.webSearch')}
          {entries.length === 1
            ? t('context.search.enabled')
            : t('context.search.allowedRequests', number(searches.length))}
        </b>
        {' · '}
        {counted
          ? t('context.search.visibleQueries', number(queries))
          : t('context.search.unknownQueryCount')}
        {counted > 0 &&
          counted < searches.length &&
          t('context.receipt.sampleRatio', number(counted), number(searches.length))}
        {requests > 0 && t('context.search.answerBasedCount', number(requests))}
      </div>
      {priced > 0 && (
        <div>
          {!compact &&
            sameRate &&
            (first.billing === 'request' ? t('context.search.perAnswer') : t('context.search.perQuery')) +
              detail(first.unitUsd) +
              ' · '}
          {unknown ? t('context.search.pricedEntries') : t('context.search.visibleEntries')}
          {t('context.search.allPaid')}
          <b>{amount(usd)}</b>
        </div>
      )}
      {unknown > 0 && (
        <div>
          {t('context.search.unknownCost')}
          {searches.length > 1 && t('context.search.requestCount', number(unknown))}
        </div>
      )}
      {!compact && (
        <div>
          {t('context.search.separateFees')}
          {searches.some((s) => s.billing !== 'request')
            ? t('context.search.queryBillingNote')
            : t('context.search.allowanceNote')}
        </div>
      )}
    </div>
  )
}

function tokenCount(sum: ReturnType<typeof summarizeReceipts>['input'], total: number) {
  if (sum.missing === total) return t('context.cache.notReported')
  return (sum.estimated ? t('context.cache.approximate') : '') + number(sum.value)
}

const percent = () => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 1 })

function hitRate(ratio?: number) {
  if (ratio === undefined) return t('common.unknown')
  if (ratio > 0 && ratio < 0.001) return t('context.cache.tinyHitRate')
  if (ratio > 0.999 && ratio < 1) return t('context.cache.nearFullHitRate')
  return percent().format(ratio)
}

function CacheUsage({ entries, compact = false }: { entries: TokenReceipt[]; compact?: boolean }) {
  const { detail, money } = useCostDisplay()
  const { read, write, hit, excluded, saved } = summarizeCache(entries)
  const reasons = [
    excluded.missing && t('context.cache.missingCounts', number(excluded.missing)),
    excluded.empty && t('context.cache.emptyInput', number(excluded.empty)),
    excluded.invalid && t('context.cache.invalidCounts', number(excluded.invalid)),
  ].filter(Boolean)
  const omissions = reasons.length ? t('context.cache.excluded', reasons.join(' · ')) : undefined
  if (!read.count && !write.count) {
    return (
      <div className="receipt-caption">
        {excluded.missing === entries.length
          ? t('context.cache.missingUsage')
          : t('context.cache.hitRate', hitRate())}
        {omissions && <div>{omissions}</div>}
      </div>
    )
  }

  const coverage = (n: number) =>
    n < entries.length ? t('context.receipt.sampleRatio', number(n), number(entries.length)) : ''
  const tokens = ({ count, tokens }: typeof read) =>
    count ? t('context.cache.tokenCount', number(tokens), coverage(count)) : t('context.cache.notReported')
  const ratio = hit.input ? hit.tokens / hit.input : undefined
  const amount = compact ? money : detail
  return (
    <div className={compact ? 'receipt-cache compact' : 'receipt-cache'}>
      <div className="receipt-cache-rate">
        <b>{t('context.cache.hitRate', hitRate(ratio))}</b>
        {!compact && ratio !== undefined && (
          <span className="receipt-meter" aria-hidden="true">
            <i style={{ width: ratio * 100 + '%' }} />
          </span>
        )}
      </div>
      {hit.count > 0 && (
        <div className="receipt-cache-counts">
          <span>{t('context.cache.hitTokens', number(hit.tokens), number(hit.input))}</span>
          <span>{t('context.cache.hitRequests', number(hit.requestsWithRead), number(hit.count))}</span>
        </div>
      )}
      {omissions && <div>{omissions}</div>}
      <div>
        {hit.count && hit.count === read.count
          ? t('context.cache.write', tokens(write))
          : t('context.cache.readAndWrite', tokens(read), tokens(write))}
      </div>
      <div>
        {saved.count ? (
          <>
            {t('context.cache.rateBasis')}
            {saved.usd < 0 ? t('context.receipt.estimatedExtra') : t('context.receipt.estimatedSavings')}{' '}
            <b>{amount(Math.abs(saved.usd))}</b>
            {coverage(saved.count)}
          </>
        ) : (
          t('context.cache.unknownSavings')
        )}
      </div>
    </div>
  )
}

function ModelTotals({ entries }: { entries: TokenReceipt[] }) {
  const display = useCostDisplay()
  const models = new Map<string, TokenReceipt[]>()
  for (const entry of entries) {
    const key = JSON.stringify([
      entry.kind === 'memory',
      entry.provider,
      entry.connectionId,
      entry.model,
      entry.requestedTier,
      entry.serviceTier,
      entry.cacheOptimization,
    ])
    const group = models.get(key)
    if (group) group.push(entry)
    else models.set(key, [entry])
  }
  return (
    <section className="receipt-parts">
      <h3>{t('context.receipt.usageByModel')}</h3>
      {Array.from(models, ([key, group]) => {
        const first = group[0]
        const sums = summarizeReceipts(group)
        const memory = first.kind === 'memory'
        const count = (field: keyof ReturnType<typeof fields>) => {
          const sum = sums[field]
          const available = group.length - sum.missing
          return (
            tokenCount(sum, group.length) +
            (sum.missing && available ? t('context.receipt.sampleRatio', available, group.length) : '')
          )
        }
        return (
          <div className="receipt-model" key={key}>
            <div>
              <strong>{memory ? t('common.memoryAndRelationships') : t('common.chat')}</strong> ·{' '}
              {providerName(first.provider)} · <bdi>{first.model}</bdi>
              {t('context.receipt.requestCount', number(group.length))}
              {(first.requestedTier || first.serviceTier) && (
                <span className="receipt-tier">{tierLabel(first)}</span>
              )}
              {first.cacheOptimization === 'interactions' && (
                <span className="receipt-tier">{t('context.cache.interactions')}</span>
              )}
            </div>
            <div>
              {t('context.receipt.inputTokens', count('input'))}
              {memory ? t('context.receipt.memoryOutput') : t('context.receipt.replyBody')}
              {t('context.receipt.outputBreakdown', count('visible'), count('reasoning'), count('output'))}
            </div>
            <div>{receiptCost(group, display) ?? t('usage.unknownCost')}</div>
            <FlexSavings entries={group} compact />
            <SearchUsage entries={group} compact />
            <CacheUsage entries={group} compact />
          </div>
        )
      })}
    </section>
  )
}

function receiptVersion(version: NonNullable<RoomReceipt['replyVersion']>) {
  const label = t('context.receipt.replyVersion', version.ordinal, version.total)
  if (!version.status) return label
  const status =
    version.status === 'confirmed' ? t('context.receipt.confirmedVersion') : t('context.receipt.savedVersion')
  return label + ' · ' + status
}

export function ReceiptDetails({
  entries,
  aggregate = entries.length > 1,
  expandLore = false,
  roomId,
  linkedMemory,
  openLinked,
}: {
  entries: RoomReceipt[]
  aggregate?: boolean
  expandLore?: boolean
  roomId?: string
  linkedMemory?: TokenReceipt
  openLinked?: () => void
}) {
  const display = useCostDisplay()
  const { money, basis } = display
  const cost = receiptCost(entries, display)
  const sums = summarizeReceipts(entries)
  const chat = entries.filter((entry) => entry.kind !== 'memory')
  const memory = entries.length - chat.length
  const single = aggregate ? undefined : entries[0]
  const failed = entries.filter((entry) => entry.failed).length
  const mixed = !!memory && !!chat.length
  const visible = mixed ? summarizeReceipts(chat).visible : sums.visible
  const update = linkedMemory?.failed ? undefined : linkedMemory?.memoryUpdate
  return (
    <div className="receipt-details">
      <div className="receipt-caption">
        {single ? (
          <>
            {kinds()[single.kind]} · {providerName(single.provider)} · <b>{single.model}</b>
            {t('context.receipt.outputLimit', number(single.maxTokens))}
            {single.replyVersion && (
              <span className="receipt-tier">{receiptVersion(single.replyVersion)}</span>
            )}
            {(single.requestedTier || single.serviceTier) && (
              <span className="receipt-tier">{tierLabel(single)}</span>
            )}
            {single.cacheOptimization === 'interactions' && (
              <span className="receipt-tier">{t('context.cache.interactions')}</span>
            )}
          </>
        ) : (
          <>{t('context.receipt.requestsByRole', number(entries.length - memory), number(memory))}</>
        )}
        {!!failed && <span>{t('context.receipt.failedRequests', failed)}</span>}
        {single?.memoryFinish && <span>{t('context.receipt.memoryFinish', single.memoryFinish)}</span>}
      </div>
      {single?.memoryFailure && (
        <div className="error">
          {t(memoryOutputMessages[single.memoryFailure])}{' '}
          {roomId && <a href={'#chat/' + roomId + '/memory-output'}>{t('chat.memoryModelSettings')}</a>}
        </div>
      )}
      {single && single.kind !== 'memory' && (
        <LoreReportPanel report={single.loreReport} expanded={expandLore} failed={single.failed} />
      )}
      {single && single.kind !== 'memory' && single.recallReport && (
        <RecallReportPanel report={single.recallReport} historyAvailable={single.historyAvailable} />
      )}
      {single?.memoryUsage && (
        <div className="receipt-caption">
          <MemoryUsageLine usage={single.memoryUsage} />
        </div>
      )}
      {single?.memoryUpdate && roomId && <RecordedChanges roomId={roomId} update={single.memoryUpdate} />}
      {linkedMemory && (
        <button type="button" className="secondary receipt-linked" onClick={openLinked}>
          <span>
            {linkedMemory.failed ? t('app.memoryUpdateFailed') : t('context.memory.updates')} ·{' '}
            <bdi>{linkedMemory.model}</bdi>
            {(linkedMemory.requestedTier || linkedMemory.serviceTier) && ' · ' + tierLabel(linkedMemory)} →
          </span>
          {update && (
            <span className="receipt-progress">
              {t('context.receipt.atUpdate')}
              {update.remaining > 0 && <strong>{t('context.receipt.replyPending')}</strong>}
              {memoryProgress(update)}
            </span>
          )}
        </button>
      )}
      <dl className="receipt-totals">
        {(Object.keys(fields()) as (keyof ReturnType<typeof fields>)[]).map((key) => {
          const sum = key === 'visible' ? visible : sums[key]
          const total = key === 'visible' && mixed ? chat.length : entries.length
          const { missing } = sum
          const unknown = missing === total
          return (
            <div key={key}>
              <dt>
                {key === 'visible' && memory
                  ? mixed
                    ? t('context.receipt.chatText')
                    : t('context.receipt.memoryOutput')
                  : fields()[key]}
              </dt>
              <dd className={unknown ? 'unreported' : ''}>{tokenCount(sum, total)}</dd>
              {!!missing && !unknown && (
                <small>{t('context.receipt.totalRequests', total - missing, total)}</small>
              )}
            </div>
          )
        })}
      </dl>
      <div className="receipt-caption">
        <b>{cost ?? t('usage.unknownCost')}</b>
        {(cost || entries.some((entry) => entry.rates)) && <div>{basis}</div>}
        {entries.some(
          (e) => e.requestedTier && !e.serviceTier && e.usage.costUsd === undefined && e.rates,
        ) && <div>{t('context.receipt.assumedTier')}</div>}
        <FlexSavings entries={entries} />
        {entries.some(
          ({ rates, usage }) =>
            usage.costUsd === undefined &&
            usage.cacheWrite === undefined &&
            rates?.cacheWrite !== undefined &&
            rates.input !== undefined &&
            rates.cacheWrite > rates.input,
        ) && <div>{t('context.receipt.missingCacheWrites')}</div>}
        {single?.rates && (
          <div>
            {t('context.receipt.ratesPerMillion', money(single.rates.input), money(single.rates.output))}
            {single.rates.cacheRead !== undefined &&
              t('context.receipt.cacheReadRate', money(single.rates.cacheRead))}
            {single.rates.cacheWrite !== undefined &&
              t('context.receipt.cacheWriteRate', money(single.rates.cacheWrite))}
            {single.rates.reasoning !== undefined &&
              t('context.receipt.reasoningRate', money(single.rates.reasoning))}
            {single.rates.request !== undefined &&
              t('context.receipt.perRequestRate', money(single.rates.request))}
            {single.rates.variable && t('usage.conditionalRatesSuffix')}
            {single.pricedAt && ' · ' + single.pricedAt}
          </div>
        )}
        {single?.turnNumber !== undefined && (
          <div>
            {t(
              'context.receipt.includedHistory',
              single.turnNumber,
              single.historyIncluded ?? '–',
              single.historyAvailable ?? '–',
            )}
            <HistoryLimitNote record={single} />
          </div>
        )}
        {single?.inputLimit !== undefined && (
          <div>{t('context.receipt.inputLimit', number(single.inputLimit))}</div>
        )}
      </div>
      <SearchUsage entries={entries} />
      <CacheUsage entries={entries} />
      <p className="hint">
        {mixed
          ? t('context.receipt.totalOutputHint')
          : memory
            ? t('context.receipt.memoryOutputHint')
            : t('context.receipt.chatOutputHint')}{' '}
        {sums.visible.estimated || sums.input.estimated
          ? t('context.receipt.estimateLegend')
          : t('context.receipt.reportedTokens')}
      </p>
      {aggregate && <ModelTotals entries={entries} />}
      {entries.some((entry) => entry.inputParts) && (
        <>
          <InputBreakdown parts={sums.parts} />
          <p className="hint">
            {t('context.receipt.inputEstimateHint')}
            {!!memory && t('context.receipt.excludesMemory')}
          </p>
        </>
      )}
    </div>
  )
}

export function ReceiptList({
  entries,
  roomId,
  position,
  messageId,
  answerVersion,
}: {
  entries: RoomReceipt[]
  roomId: string
  position?: number
  messageId?: string
  answerVersion?: AnswerSelection
}) {
  const original =
    position === undefined
      ? -1
      : entries.findIndex(
          (entry) =>
            !entry.failed &&
            !entry.detached &&
            entry.kind !== 'memory' &&
            !!messageId &&
            entry.messageId === messageId &&
            (!answerVersion || entry.answerVersionId === answerVersion.id),
        )
  const [selection, select] = useState(original)
  if (!entries.length)
    return (
      <p className="hint">
        {position !== undefined && t('context.receipt.noReplyLore')}
        {t('context.receipt.recordingScope')}
      </p>
    )
  const selected = entries[selection]
  const dates = period()
  const labels = kinds()
  const linkedIndex =
    selected?.batchId && selected.kind !== 'memory'
      ? entries.findIndex((entry) => entry.kind === 'memory' && entry.batchId === selected.batchId)
      : -1
  return (
    <div className="receipt-list">
      <select
        aria-label={t('context.receipt.select')}
        value={selection}
        onChange={(e) => select(Number(e.target.value))}
      >
        <option value={-1}>{t('context.receipt.chatTotal', number(entries.length))}</option>
        {entries.map((entry, i) => (
          <option key={i} value={i}>
            {labels[entry.kind]}
            {entry.failed
              ? t('context.receipt.failureSuffix')
              : entry.detached
                ? t('context.receipt.detachedReply')
                : entry.turnNumber !== undefined
                  ? t('context.preview.turnSuffix', entry.turnNumber)
                  : t(
                      'context.receipt.messagePosition',
                      entry.position + 1,
                      entry.kind === 'memory' ? t('context.receipt.throughMessage') : '',
                    )}
            {entry.replyVersion && ' · ' + receiptVersion(entry.replyVersion)}
            {(entry.requestedTier || entry.serviceTier) && ' · ' + tierLabel(entry)}
            {entry.searchChat && t('context.receipt.searchSuffix')}
            {entry.cacheOptimization === 'interactions' && ' · ' + t('session.cache.optimization')}
            {' · ' + dates.format(entry.at) + ' · ' + providerName(entry.provider) + ' · ' + entry.model}
          </option>
        ))}
      </select>
      {position !== undefined && !selected && original < 0 && (
        <p className="hint">{t('context.receipt.missingReceiptFallback')}</p>
      )}
      {selected && selection === original && (answerVersion?.edited || answerVersion?.priorInput) && (
        <p className="hint">{t('context.receipt.beforeEdit')}</p>
      )}
      <ReceiptDetails
        key={selection}
        roomId={roomId}
        linkedMemory={entries[linkedIndex]}
        openLinked={() => select(linkedIndex)}
        entries={selected ? [selected] : entries}
        aggregate={!selected}
        expandLore={selection === original}
      />
      <p className="hint receipt-note">{t('context.receipt.billingDisclaimer')}</p>
    </div>
  )
}

export function ReceiptContent({
  roomId,
  botId,
  position,
  messageId,
  answerVersion,
}: {
  roomId: string
  botId?: string
  position?: number
  messageId?: string
  answerVersion?: AnswerSelection
}) {
  const [entries, setEntries] = useState<RoomReceipt[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    request<RoomReceipt[]>('rooms/' + roomId + '/receipts?view=versions')
      .then((data) => {
        if (active) setEntries(data)
      })
      .catch((err) => {
        if (active) setError(errorText(err))
      })
    return () => {
      active = false
    }
  }, [roomId])
  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    )
  if (!entries) return <p className="hint">{t('common.loading')}</p>
  return (
    <>
      {botId && (
        <a className="usage-link" href={'#usage/' + botId}>
          {t('context.receipt.storyUsage')}
        </a>
      )}
      <ReceiptList
        entries={entries}
        roomId={roomId}
        position={position}
        messageId={messageId}
        answerVersion={answerVersion}
      />
    </>
  )
}

export function TokenReceipts({
  close,
  ...props
}: Parameters<typeof ReceiptContent>[0] & { close: () => void }) {
  return (
    <Modal title={t('context.receipt.title')} width={580} close={close}>
      <ReceiptContent {...props} />
    </Modal>
  )
}
