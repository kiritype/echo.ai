import { useEffect, useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { summarizeCache } from '../../../shared/chat/cacheUsage.ts'
import { searchCostUsd } from '../../../shared/chat/usage.ts'
import {
  inputLabels,
  summarizeReceipts,
  type InputParts,
  type TokenReceipt,
} from '../../../shared/chat/tokenReceipt.ts'
import { providers, type MemoryChanges, type Rates, type Room } from '../../../shared/types.ts'
import { costUsd } from '../../../shared/models/modelCatalog.ts'
import { request, errorText } from '../../shared/api/api.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'
import { Modal } from '../../shared/ui/Modal.tsx'
import { LoreReportPanel } from './LoreReport.tsx'
import { HistoryLimitNote, RecallReportPanel } from './RecallReport.tsx'

const number = (value: number) => value.toLocaleString('ko-KR')
const kinds = { chat: '답변', retry: '재생성', memory: '기억·관계' }
const fields = { input: '입력', visible: '본문', reasoning: '추론', output: '총 출력' }
const tierNames = { standard: '일반', flex: 'Flex', priority: '우선', other: '기타' }

function tierLabel({ requestedTier, serviceTier }: TokenReceipt) {
  if (!serviceTier) return requestedTier ? tierNames[requestedTier] + ' 요청 · 적용 미확인' : ''
  const applied = tierNames[serviceTier] + ' 적용'
  return requestedTier && requestedTier !== serviceTier
    ? tierNames[requestedTier] + ' 요청 → ' + applied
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
      일반 대비 Flex {delta < 0 ? '예상 추가 비용' : '예상 절감액'}{' '}
      <b>{measured ? amount(Math.abs(delta)) : '미확인'}</b>
      {measured > 0 && measured < confirmed && ' (' + number(measured) + '/' + number(confirmed) + '건)'}
      {!compact && measured > 0 && <div>같은 토큰 수와 캐시 사용량으로 두 등급의 단가를 비교했습니다.</div>}
    </div>
  )
}

const period = new Intl.DateTimeFormat('ko-KR', {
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
      ? '로어북 기록 없음'
      : '로어북 ' +
        number(lore.count) +
        '개' +
        (lore.linked ? ' · 인물 연결 ' + number(lore.linked) + '개' : '')
  const title =
    '이 답변의 토큰 영수증' +
    (label ? ' · ' + label : '') +
    (latest && lore?.excluded ? ' · 제외 ' + number(lore.excluded) + '개' : '')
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
        대화 입력 구성 <small>추정 합계 {number(total)}토큰</small>
      </h3>
      {(Object.keys(inputLabels) as (keyof InputParts)[]).map((key) => {
        const count = parts[key]
        if (!count && !['system', 'work', 'characters', 'lore'].includes(key)) return null
        const percent = total ? (count / total) * 100 : 0
        return (
          <div key={key} className="receipt-row">
            <span>{inputLabels[key]}</span>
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
      {usage.summary && '공통 메모 포함 · '}장기 사실 {number(usage.facts)}개 · 관계 {number(usage.relations)}
      건
    </span>
  )
}

type MemoryUpdate = NonNullable<TokenReceipt['memoryUpdate']>

// A completed request can cover only the oldest pending turns. Do not infer a
// turn number from the message position on older receipts (the opening is optional).
function memoryProgress({ throughTurn, pendingTurns, consumed, remaining }: MemoryUpdate) {
  if (throughTurn === undefined || pendingTurns === undefined)
    return (
      '메시지 ' + number(consumed) + '개 반영' + (remaining ? ' · 미반영 ' + number(remaining) + '개' : '')
    )
  const progress = throughTurn === 0 ? '첫 장면만 반영' : number(throughTurn) + '턴까지 반영'
  if (!pendingTurns) return progress
  const end = pendingTurns > 1 ? '~' + number(throughTurn + pendingTurns) : ''
  return progress + ' · ' + number(throughTurn + 1) + end + '턴 대기'
}

export function MemoryChangeList({ changes }: { changes: MemoryChanges }) {
  return (
    <>
      {changes.invalidated && (
        <div className="hint">대화를 변경하기 전 기록입니다. 현재 기억에는 적용되지 않습니다.</div>
      )}
      {changes.summaryChanged && (
        <>
          <h4>공통 메모 변경</h4>
          <div>{changes.summary || '저장된 내용이 없습니다.'}</div>
        </>
      )}
      <h4>추가된 장기 기억 {changes.facts.length}개</h4>
      {changes.facts.map((fact, i) => (
        <div key={i}>{fact}</div>
      ))}
      {!!changes.endedFacts?.length && (
        <>
          <h4>효력이 끝난 기억 {changes.endedFacts.length}개</h4>
          {changes.endedFacts.map((fact, i) => (
            <div key={i}>{fact}</div>
          ))}
        </>
      )}
      {!!changes.pendingFacts?.length && (
        <>
          <h4>확인 대기 {changes.pendingFacts.length}개</h4>
          <div className="hint">갱신 당시 장기 기억에 반영하지 않은 제안입니다.</div>
          {changes.pendingFacts.map((fact, i) => (
            <div key={i}>{fact}</div>
          ))}
        </>
      )}
      <h4>추가·변경된 관계 {changes.relations.length}건</h4>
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
        <b>기억 갱신 내역</b> ·{' '}
        {update.interval === undefined
          ? '수동'
          : update.interval === 1
            ? '매 턴'
            : update.interval + '턴마다'}
        {update.throughTurn !== undefined &&
          update.pendingTurns !== undefined &&
          ' · 메시지 ' + number(update.consumed) + '개 처리'}
        <span className="receipt-progress">갱신 당시 {memoryProgress(update)}</span>
        {update.chunkCount !== undefined && (
          <span className="receipt-progress">
            턴별 요약 {number(update.chunkCount)}건
            {!!update.localCount && ' · 로컬 발췌 ' + number(update.localCount) + '건'}
          </span>
        )}
      </summary>
      {error ? (
        <div role="alert" className="error">
          {error}
        </div>
      ) : !changes ? (
        <div>불러오는 중…</div>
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
  if (!costs.length) return hasSearch ? '토큰 비용 미확인' : undefined
  const label =
    reported < costs.length
      ? hasSearch
        ? '토큰 예상 비용 '
        : '예상 비용 '
      : settings.currency === 'KRW'
        ? '제공사 보고액 기준 예상 비용 '
        : '제공사 보고액 '
  return (
    label +
    detail(costs.reduce((a, b) => a + b, 0)) +
    (costs.length < entries.length ? ' · ' + costs.length + '/' + entries.length + '건만 합산' : '')
  )
}

function SearchUsage({ entries, compact = false }: { entries: TokenReceipt[]; compact?: boolean }) {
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
        <b>서치챗 {entries.length === 1 ? '켜짐' : '허용 ' + number(searches.length) + '건'}</b>
        {' · '}
        {counted ? '표시된 검색어 ' + number(queries) + '개' : '검색어 수 미확인'}
        {counted > 0 &&
          counted < searches.length &&
          ' (' + number(counted) + '/' + number(searches.length) + '건)'}
        {requests > 0 && ' · 응답 단위 검색 ' + number(requests) + '건'}
      </div>
      {priced > 0 && (
        <div>
          {!compact &&
            sameRate &&
            (first.billing === 'request' ? '검색 응답당 ' : '검색어당 ') + detail(first.unitUsd) + ' · '}
          {unknown ? '계산 가능한 내역' : '표시된 내역'}이 모두 유료일 때 <b>{amount(usd)}</b>
        </div>
      )}
      {unknown > 0 && <div>검색료 미확인{searches.length > 1 && ' ' + number(unknown) + '건'}</div>}
      {!compact && (
        <div>
          Google 검색료는 토큰 비용과 별도입니다.{' '}
          {searches.some((s) => s.billing !== 'request')
            ? '무료 한도와 응답에 표시되지 않은 검색어에 따라 실제 청구액이 달라질 수 있습니다.'
            : '프로젝트의 남은 무료 한도에 따라 실제 청구액이 달라질 수 있습니다.'}
        </div>
      )}
    </div>
  )
}

function tokenCount(sum: ReturnType<typeof summarizeReceipts>['input'], total: number) {
  if (sum.missing === total) return '미제공'
  return (sum.estimated ? '약 ' : '') + number(sum.value)
}

const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 1 })

function hitRate(ratio?: number) {
  if (ratio === undefined) return '미확인'
  if (ratio > 0 && ratio < 0.001) return '0.1% 미만'
  if (ratio > 0.999 && ratio < 1) return '99.9% 초과'
  return percent.format(ratio)
}

function CacheUsage({ entries, compact = false }: { entries: TokenReceipt[]; compact?: boolean }) {
  const { detail, money } = useCostDisplay()
  const { read, write, hit, saved } = summarizeCache(entries)
  if (!read.count && !write.count)
    return compact ? null : <div className="receipt-caption">입력 캐시 사용량 미제공</div>

  const coverage = (n: number) =>
    n < entries.length ? ' (' + number(n) + '/' + number(entries.length) + '건)' : ''
  const tokens = ({ count, tokens }: typeof read) =>
    count ? number(tokens) + '토큰' + coverage(count) : '미제공'
  const ratio = hit.input ? hit.tokens / hit.input : undefined
  const amount = compact ? money : detail
  return (
    <div className={compact ? 'receipt-cache compact' : 'receipt-cache'}>
      <div className="receipt-cache-rate">
        <b>
          캐시 적중률 {hitRate(ratio)}
          {hit.count ? coverage(hit.count) : ''}
        </b>
        {!compact && ratio !== undefined && (
          <span className="receipt-meter" aria-hidden="true">
            <i style={{ width: ratio * 100 + '%' }} />
          </span>
        )}
      </div>
      <div>
        읽기 {tokens(read)} · 쓰기 {tokens(write)}
      </div>
      <div>
        {saved.count ? (
          <>
            단가 기준 {saved.usd < 0 ? '예상 추가 비용' : '예상 절감액'} <b>{amount(Math.abs(saved.usd))}</b>
            {coverage(saved.count)}
          </>
        ) : (
          '예상 절감액 미확인'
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
    ])
    const group = models.get(key)
    if (group) group.push(entry)
    else models.set(key, [entry])
  }
  return (
    <section className="receipt-parts">
      <h3>모델별 사용량</h3>
      {Array.from(models, ([key, group]) => {
        const first = group[0]
        const sums = summarizeReceipts(group)
        const memory = first.kind === 'memory'
        const count = (field: keyof typeof fields) => {
          const sum = sums[field]
          const available = group.length - sum.missing
          return (
            tokenCount(sum, group.length) +
            (sum.missing && available ? ' (' + available + '/' + group.length + '건)' : '')
          )
        }
        return (
          <div className="receipt-model" key={key}>
            <div>
              <strong>{memory ? '기억·관계' : '대화'}</strong> · {providers[first.provider]} ·{' '}
              <bdi>{first.model}</bdi> · {number(group.length)}건
              {(first.requestedTier || first.serviceTier) && (
                <span className="receipt-tier">{tierLabel(first)}</span>
              )}
            </div>
            <div>
              입력 {count('input')} · {memory ? '기억 출력' : '본문'} {count('visible')} · 추론{' '}
              {count('reasoning')} · 총 출력 {count('output')}
            </div>
            <div>{receiptCost(group, display) ?? '비용 미확인'}</div>
            <FlexSavings entries={group} compact />
            <SearchUsage entries={group} compact />
            <CacheUsage entries={group} compact />
          </div>
        )
      })}
    </section>
  )
}

export function ReceiptDetails({
  entries,
  aggregate = entries.length > 1,
  expandLore = false,
  roomId,
  linkedMemory,
  openLinked,
}: {
  entries: TokenReceipt[]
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
            {kinds[single.kind]} · {providers[single.provider]} · <b>{single.model}</b> · 총 출력 한도{' '}
            {number(single.maxTokens)}토큰
            {(single.requestedTier || single.serviceTier) && (
              <span className="receipt-tier">{tierLabel(single)}</span>
            )}
          </>
        ) : (
          <>
            대화 {number(entries.length - memory)}건 · 기억·관계 {number(memory)}건
          </>
        )}
        {!!failed && <span> · 실패 {failed}건 포함</span>}
      </div>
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
            {linkedMemory.failed ? '기억 갱신 실패' : '기억 갱신 내역'} · <bdi>{linkedMemory.model}</bdi>
            {(linkedMemory.requestedTier || linkedMemory.serviceTier) && ' · ' + tierLabel(linkedMemory)} →
          </span>
          {update && (
            <span className="receipt-progress">
              갱신 당시 {update.remaining > 0 && <strong>이 답변 미반영 · </strong>}
              {memoryProgress(update)}
            </span>
          )}
        </button>
      )}
      <dl className="receipt-totals">
        {(Object.keys(fields) as (keyof typeof fields)[]).map((key) => {
          const sum = key === 'visible' ? visible : sums[key]
          const total = key === 'visible' && mixed ? chat.length : entries.length
          const { missing } = sum
          const unknown = missing === total
          return (
            <div key={key}>
              <dt>{key === 'visible' && memory ? (mixed ? '대화 본문' : '기억 출력') : fields[key]}</dt>
              <dd className={unknown ? 'unreported' : ''}>{tokenCount(sum, total)}</dd>
              {!!missing && !unknown && (
                <small>
                  {total - missing}/{total}건 합계
                </small>
              )}
            </div>
          )
        })}
      </dl>
      <div className="receipt-caption">
        <b>{cost ?? '비용 미확인'}</b>
        {(cost || entries.some((entry) => entry.rates)) && <div>{basis}</div>}
        {entries.some(
          (e) => e.requestedTier && !e.serviceTier && e.usage.costUsd === undefined && e.rates,
        ) && <div>적용 등급이 확인되지 않은 요청은 요청한 등급의 단가로 추정했습니다.</div>}
        <FlexSavings entries={entries} />
        {entries.some(
          ({ rates, usage }) =>
            usage.costUsd === undefined &&
            usage.cacheWrite === undefined &&
            rates?.cacheWrite !== undefined &&
            rates.input !== undefined &&
            rates.cacheWrite > rates.input,
        ) && <div>쓰기 수가 제공되지 않은 요청은 예상 비용에 캐시 쓰기 할증을 포함하지 않습니다.</div>}
        {single?.rates && (
          <div>
            100만 토큰당 입력 {money(single.rates.input)} · 출력 {money(single.rates.output)}
            {single.rates.cacheRead !== undefined && ' · 캐시 읽기 ' + money(single.rates.cacheRead)}
            {single.rates.cacheWrite !== undefined && ' · 캐시 쓰기 ' + money(single.rates.cacheWrite)}
            {single.rates.reasoning !== undefined && ' · 추론 ' + money(single.rates.reasoning)}
            {single.rates.request !== undefined && ' · 요청당 ' + money(single.rates.request)}
            {single.rates.variable && ' · 조건별 요율'}
            {single.pricedAt && ' · ' + single.pricedAt}
          </div>
        )}
        {single?.turnNumber !== undefined && (
          <div>
            {single.turnNumber}턴 · 직전 대화 {single.historyIncluded}/{single.historyAvailable}쌍 포함
            <HistoryLimitNote record={single} />
          </div>
        )}
        {single?.inputLimit !== undefined && <div>요청 당시 입력 한도 {number(single.inputLimit)}토큰</div>}
      </div>
      <SearchUsage entries={entries} />
      <CacheUsage entries={entries} />
      <p className="hint">
        {mixed
          ? '총 출력에는 대화 본문, 기억·관계 저장용 출력과 추론이 포함됩니다.'
          : memory
            ? '기억 출력은 추론을 제외한 기억·관계 저장용 응답입니다.'
            : '총 출력에는 추론과 본문이 포함됩니다.'}{' '}
        {sums.visible.estimated || sums.input.estimated
          ? '‘약’은 모델이 수치를 제공하지 않아 글의 크기로 추정한 값입니다.'
          : '모델이 보고한 토큰 수를 기준으로 표시합니다.'}
      </p>
      {aggregate && <ModelTotals entries={entries} />}
      {entries.some((entry) => entry.inputParts) && (
        <>
          <InputBreakdown parts={sums.parts} />
          <p className="hint">
            전송 당시의 입력을 항목별로 추정합니다. 모델이 보고한 입력과 차이가 있을 수 있습니다.
            {!!memory && ' 기억·관계 요청은 대화 입력 구성에서 제외됩니다.'}
          </p>
        </>
      )}
    </div>
  )
}

function ReceiptList({
  entries,
  roomId,
  position,
  messageId,
}: {
  entries: TokenReceipt[]
  roomId: string
  position?: number
  messageId?: string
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
            entry.messageId === messageId,
        )
  const [selection, select] = useState(original)
  if (!entries.length)
    return (
      <p className="hint">
        {position !== undefined && '이 답변의 로어북 목록 · 기록 없음. '}이 방에서 새로 생성한 답변과
        기억·관계 요청부터 사용량이 기록됩니다. 이전 기록과 분기 전에 사용한 토큰은 포함되지 않습니다.
      </p>
    )
  const selected = entries[selection]
  const linkedIndex =
    selected?.batchId && selected.kind !== 'memory'
      ? entries.findIndex((entry) => entry.kind === 'memory' && entry.batchId === selected.batchId)
      : -1
  return (
    <div className="receipt-list">
      <select aria-label="영수증 선택" value={selection} onChange={(e) => select(Number(e.target.value))}>
        <option value={-1}>이 채팅방 누적 · {number(entries.length)}건</option>
        {entries.map((entry, i) => (
          <option key={i} value={i}>
            {kinds[entry.kind]}
            {entry.failed
              ? ' 실패'
              : entry.detached
                ? ' · 삭제되거나 연결이 끊긴 답변'
                : entry.turnNumber !== undefined
                  ? ' · ' + entry.turnNumber + '턴'
                  : ' · 당시 메시지 ' + (entry.position + 1) + (entry.kind === 'memory' ? '까지' : '')}
            {(entry.requestedTier || entry.serviceTier) && ' · ' + tierLabel(entry)}
            {entry.searchChat && ' · 서치챗'}
            {' · ' + period.format(entry.at) + ' · ' + providers[entry.provider] + ' · ' + entry.model}
          </option>
        ))}
      </select>
      {position !== undefined && !selected && original < 0 && (
        <p className="hint">
          이 답변의 로어북 목록 · 기록 없음. 영수증이 없어 채팅방 누적 사용량을 표시합니다.
        </p>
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
      <p className="hint receipt-note">
        이 방에서 기록한 요청 기준입니다. 재생성 전 사용량도 남으며, 실제 청구 내역과 다를 수 있습니다.
      </p>
    </div>
  )
}

export function ReceiptContent({
  roomId,
  botId,
  position,
  messageId,
}: {
  roomId: string
  botId?: string
  position?: number
  messageId?: string
}) {
  const [entries, setEntries] = useState<TokenReceipt[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    request<TokenReceipt[]>('rooms/' + roomId + '/receipts')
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
  if (!entries) return <p className="hint">불러오는 중…</p>
  return (
    <>
      {botId && (
        <a className="usage-link" href={'#usage/' + botId}>
          이 작품의 사용 통계 보기 →
        </a>
      )}
      <ReceiptList entries={entries} roomId={roomId} position={position} messageId={messageId} />
    </>
  )
}

export function TokenReceipts({
  close,
  ...props
}: Parameters<typeof ReceiptContent>[0] & { close: () => void }) {
  return (
    <Modal title="토큰 영수증" width={580} close={close}>
      <ReceiptContent {...props} />
    </Modal>
  )
}
