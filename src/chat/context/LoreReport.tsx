import { ChevronDown } from 'lucide-react'
import {
  loreCounts,
  type LoreExclusion,
  type LoreReport,
  type LoreTrigger,
} from '../../../shared/chat/tokenReceipt.ts'

const number = (n: number) => n.toLocaleString('ko-KR')
const triggers: Record<LoreTrigger, [string, string]> = {
  always: ['항상 포함', '키와 관계없이 항상 포함하도록 설정한 항목입니다.'],
  input: ['이번 입력', '이번 사용자 입력에서 활성화 키를 찾았습니다.'],
  history: ['이전 대화', '검색 범위에 들어온 이전 대화에서 활성화 키를 찾았습니다.'],
  opening: ['첫 장면', '첫 장면에서 활성화 키를 찾았습니다.'],
  state: ['상태창', '상태창에서 활성화 키를 찾았습니다.'],
  inverse: ['키 불일치', '검색 범위에 일치하는 키가 없을 때 활성화되는 항목입니다.'],
}
const exclusions: Record<LoreExclusion, [string, string]> = {
  loreBudget: ['로어북 한도', '남은 로어북 글자 수 한도를 초과합니다.'],
  context: ['입력 한도', '남은 모델 입력 공간이 부족합니다.'],
  group: ['그룹 우선순위', '같은 그룹에서 다른 항목이 먼저 선택됐습니다.'],
  dependency: ['의존성 미충족', '필요한 로어북 항목이 모두 포함되지 않았습니다.'],
  duplicate: ['중복 내용', '같은 인물에 이미 포함한 내용입니다.'],
  empty: ['빈 내용', '모델에 전달할 내용이 비어 있습니다.'],
  condition: ['조건식 확인', '조건부 로어의 문법이나 지원하지 않는 명령을 확인하세요. 원문은 보내지 않았습니다.'],
  variable: ['조건 변수 확인', '입출력 설정의 변수 값과 상태창의 날짜 및 필드 연결을 확인하세요.'],
  position: ['삽입 위치 확인', '조건부 로어는 기본 위치와 시스템 지침 끝(@@depth 0)을 지원합니다.'],
  bothBudgets: ['로어북 및 입력 한도', '남은 로어북 글자 수와 모델 입력 토큰 한도를 모두 초과합니다.'],
}

type Entry = LoreReport['included'][number] | LoreReport['excluded'][number]

function ReportRow({ entry, order }: { entry: Entry; order?: number }) {
  const [trigger, detail] = triggers[entry.trigger]
  const excluded = 'reason' in entry ? exclusions[entry.reason] : undefined
  return (
    <li>
      <details className="lore-report-entry">
        <summary>
          {order !== undefined && (
            <span className="lore-report-order" aria-hidden="true">
              {number(order)}
            </span>
          )}
          <span className="lore-report-label">
            <bdi>{entry.title || '이름 없음'}</bdi>
            <span className="lore-report-meta">
              {entry.linked && <span className="lore-report-linked">인물 연결</span>}
              <span>{excluded ? excluded[0] : trigger}</span>
              {'tokens' in entry && <span>약 {number(entry.tokens)}토큰</span>}
            </span>
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <div className="lore-report-info">
          {excluded && (
            <p>
              <b>제외 사유</b> · {excluded[1]}
            </p>
          )}
          <p>{detail}</p>
          <div className="lore-report-meta">
            {entry.chars !== undefined && <span>본문 {number(entry.chars)}자</span>}
            {entry.group && (
              <span>
                그룹 · <bdi>{entry.group}</bdi>
              </span>
            )}
            {entry.dependencies !== undefined && <span>의존 항목 {number(entry.dependencies)}개</span>}
          </div>
        </div>
      </details>
    </li>
  )
}

export function LoreReportPanel({
  report,
  preview = false,
  expanded = false,
  failed = false,
}: {
  report?: LoreReport
  preview?: boolean
  expanded?: boolean
  failed?: boolean
}) {
  if (!report) return <p className="hint">로어북 목록 · 기록 없음</p>
  const { count, linked, excluded } = loreCounts(report)
  const tokens = report.included.reduce((sum, item) => sum + item.tokens, 0)
  const chars = report.included.every((item) => item.chars !== undefined)
    ? report.included.reduce((sum, item) => sum + (item.chars ?? 0), 0)
    : undefined
  return (
    <details className="lore-report" open={expanded}>
      <summary>
        <span className="lore-report-label">
          <strong>
            {preview
              ? '포함 예정 로어북'
              : failed
                ? '실패한 요청에 포함된 로어북'
                : '이번 답변에 포함된 로어북'}
          </strong>
          <span className="lore-report-meta">
            <span>일반 {number(count)}개</span>
            {linked > 0 && <span className="lore-report-linked">인물 연결 {number(linked)}개</span>}
            <span>약 {number(tokens)}토큰</span>
          </span>
        </span>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className="lore-report-list">
        <div className="lore-report-caption">
          {report.included.length
            ? '모델 입력 순서'
            : preview
              ? '포함 예정인 항목이 없습니다.'
              : '포함된 항목이 없습니다.'}
          {report.budget !== undefined && (
            <span>
              {chars !== undefined ? '본문 ' + number(chars) + ' / ' : '한도 '}
              {number(report.budget)}자
            </span>
          )}
        </div>
        {!!report.included.length && (
          <ol aria-label="로어북 삽입 순서">
            {report.included.map((entry, i) => (
              <ReportRow key={entry.id} entry={entry} order={i + 1} />
            ))}
          </ol>
        )}
        {excluded > 0 && (
          <details className="lore-report-excluded">
            <summary>
              <span>
                {preview ? '제외 예정 항목' : '제외된 항목'} {number(excluded)}개
              </span>
              <ChevronDown size={15} aria-hidden="true" />
            </summary>
            <ul>
              {report.excluded.map((entry) => (
                <ReportRow key={entry.id} entry={entry} />
              ))}
            </ul>
          </details>
        )}
      </div>
    </details>
  )
}
