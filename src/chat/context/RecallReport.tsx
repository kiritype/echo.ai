import { ChevronDown } from 'lucide-react'
import { maxOnceTurns, type Context } from '../../../shared/types.ts'
import type { RecallReport, TokenReceipt } from '../../../shared/chat/tokenReceipt.ts'

const number = (value: number) => value.toLocaleString('ko-KR')
const sources = {
  chunk: '이전 청크',
  semantic: '의미로 찾음',
  past: '과거 상태',
  current: '현재 상태',
  input: '이번 입력',
  recent: '최근 대화',
  both: '이번 입력과 최근 대화',
  pin: '고정',
  once: '이번 응답만',
}
const methods = {
  hybrid: '키워드+의미',
  keyword: '키워드',
  fallback: '의미 검색 불가 · 키워드로 대체',
}
const selectionStatus = {
  history: '최근 원문으로 포함',
  budget: '미포함 · 입력 한도 부족',
  limit: '미포함 · 불러올 턴 수 초과',
  disabled: '미포함 · 검색 꺼짐',
  empty: '미포함 · 인용할 본문 없음',
  unavailable: '미포함 · 이번 요청에서 사용할 수 없는 턴',
}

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
      입력 한도로 최근 {requested}턴 중 {omitted}턴의 원문 제외
      {recovered > 0 && ' · 이 중 ' + number(recovered) + '턴은 검색으로 보완'}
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
    omittedCharacters && '조건부 인물 ' + number(omittedCharacters) + '명',
    omittedPinned && '고정 기억 ' + number(omittedPinned) + '개',
    omittedSummary && (props.report.chunkTurns === undefined ? '누적 요약' : '공통 메모'),
  ].filter(Boolean)
  return (
    <>
      {missing.length > 0 && <div className="retry-note">입력 한도로 제외 · {missing.join(' · ')}</div>}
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
      const label = outcome === 'included' ? '원문 전체 포함' : selectionStatus[outcome]
      const key = '고정 · ' + label + ' · 약 ' + number(originalTokens) + '토큰'
      const turns = groups.get(key) ?? []
      turns.push(number(turn) + '턴')
      groups.set(key, turns)
      continue
    }
    if (outcome === 'included') continue
    if (mode === 'once' && outcome !== 'history') blocked = true
    const label = sources[mode] + ' · ' + selectionStatus[outcome]
    const turns = groups.get(label) ?? []
    turns.push(number(turn) + '턴')
    groups.set(label, turns)
  }
  if (!groups.size && !excludedCount) return null
  return (
    <div className="receipt-caption recall-selection">
      {preview && blocked && (
        <div role="alert" className="retry-note">
          ‘이번 응답만’으로 선택한 턴이 빠져 전송할 수 없습니다. 설정을 조정하거나 해당 선택을 해제하세요.
        </div>
      )}
      {Array.from(groups, ([label, turns]) => (
        <div key={label}>
          <b>{turns.join(', ')}</b> · {turns.length > 1 ? label.replace(' · 약 ', ' · 턴당 약 ') : label}
        </div>
      ))}
      {excludedCount > 0 && (
        <div>
          검색 제외 {number(excludedCount)}턴 · 최근 원문과 공통 메모, 현재 사실에는 남을 수 있습니다.
        </div>
      )}
    </div>
  )
}

function RecallMatches({ report, historyAvailable, preview, terms }: Props) {
  const { enabled, recentTurns, budget, limit, matches, included } = report
  const chunked = report.chunkTurns !== undefined
  const method = !recentTurns
    ? '원문 0턴으로 중지'
    : !enabled
      ? '자동 검색 꺼짐'
      : report.method && methods[report.method]
  if (chunked && !matches && !report.filtered && !report.uncovered) {
    const why = !recentTurns
      ? null
      : historyAvailable !== undefined && historyAvailable <= recentTurns
        ? '이전 턴이 모두 최근 원문 범위에 있습니다.'
        : enabled && report.rejected
          ? `선별 기준 미달 ${number(report.rejected)}턴 · 검색 결과 없음`
          : enabled
            ? '추가로 포함할 기억 없음'
            : null
    return (
      <div className="receipt-caption">
        장기기억 청크
        {method && <span className="recall-method"> · {method}</span>}
        {why && ' · ' + why}
      </div>
    )
  }
  if (!chunked && (!enabled || !matches)) {
    const status = !enabled
      ? recentTurns
        ? '꺼짐'
        : '입력 채팅 0턴으로 꺼짐'
      : report.selected?.length
        ? '추가 인용 없음'
        : historyAvailable !== undefined && historyAvailable <= recentTurns
          ? '최근 ' + recentTurns + '턴보다 오래된 대화 없음'
          : '일치하는 대화 없음'
    return <div className="receipt-caption">과거 대화 검색 · {status}</div>
  }
  const omitted = matches - included.length
  const recentMatches = report.recentMatches ?? included.filter((item) => item.recentFallback).length
  const olderMatches = matches - recentMatches
  const matchLabel = report.selected?.length ? '후보' : '일치'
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
          <strong>{chunked ? '장기기억 청크' : '과거 대화 검색'}</strong>
          <span className="lore-report-meta">
            <span className="lore-report-linked">
              {chunked
                ? `이전 ${complete.length}/${report.chunkAvailable ?? 0}턴 · ${enabled ? '검색' : '직접 선택'} ${search.length}턴`
                : `${included.length}턴 ${preview ? '포함 예정' : '포함'}`}
            </span>
            {chunked && method && <span className="recall-method">{method}</span>}
            {semanticCount > 0 && <span>의미 일치 {number(semanticCount)}턴</span>}
            {once > 0 && <span>이번 응답만 {once}턴</span>}
            {pinned > 0 && <span>고정 {pinned}턴</span>}
            {omitted > 0 && <span>한도 초과로 {number(omitted)}턴 제외</span>}
            <span>
              약 {number(tokens)}
              {!chunked && ' / ' + number(budget)}토큰
            </span>
          </span>
        </span>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className="lore-report-list">
        <div className="lore-report-caption">
          {chunked && (
            <>
              {enabled && report.sensitivity !== undefined && <span>검색 감도 {report.sensitivity}%</span>}
              <span>
                {enabled ? '검색' : '직접 선택'} 한도 {number(searchCost)} / {number(budget)}토큰
              </span>
              {!!report.rejected && <span>선별 기준 미달 {number(report.rejected)}턴</span>}
              {!!report.filtered && <span>감도 기준 미달 {number(report.filtered)}턴</span>}
              {!!report.uncovered && <span>미반영 키워드 {number(report.uncovered)}개</span>}
            </>
          )}
          {!chunked && olderMatches > 0 && (
            <span>
              최근 {recentTurns}턴 이전 · {number(olderMatches)}턴 {matchLabel}
            </span>
          )}
          {recentMatches > 0 && (
            <span>
              최근 대화 누락분 · {number(recentMatches)}턴 {matchLabel}
            </span>
          )}
          <span>
            {chunked && (enabled ? '검색 ' : '직접 선택 ')}최대 {enabled ? limit : Math.min(limit, maxOnceTurns)}턴
          </span>
          {omitted > 0 && <span>턴 수와 남은 입력 한도 안에서만 포함합니다.</span>}
        </div>
        {!!included.length && (
          <ul aria-label="불러온 과거 대화">
            {included.map(({ turn, source, hits, tokens, excerpt, recentFallback, score, semantic }) => {
              const mode = choices.get(turn)
              const manual = source === 'pin' || source === 'once' || !!mode
              const keywords =
                !manual && hits > 0 && preview && terms?.find((entry) => entry.turn === turn)?.keywords
              return (
                <li key={turn} className="recall-entry">
                  <b>
                    {number(turn)}턴 · {excerpt ? '발췌' : '전문'}
                  </b>
                  <span className="lore-report-meta">
                    {recentFallback && <span className="lore-report-linked">최근 대화 보완</span>}
                    <span className={manual || source === 'semantic' ? 'lore-report-linked' : undefined}>
                      {sources[mode ?? source]}
                      {source !== 'chunk' && hits > 0 && !manual && ' · 키워드 ' + number(hits) + '개 일치'}
                    </span>
                    {semantic && source !== 'semantic' && !manual && (
                      <span className="lore-report-linked">의미 일치</span>
                    )}
                    {source !== 'semantic' && score !== undefined && (
                      <span>상대 관련도 {number(score)}점</span>
                    )}
                    <span>약 {number(tokens)}토큰</span>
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
