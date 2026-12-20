import { useState } from 'react'
import { activeModel, runsLocally } from '../../../shared/models/modelRoutes.ts'
import { labEnabled } from '../../../labs/registry.ts'
import {
  providers,
  type Bot,
  type Context,
  type MemoryContext,
  type PromptSource,
  type Room,
  type Settings,
} from '../../../shared/types.ts'
import { useContextEstimate } from '../../shared/hooks/useContextEstimate.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'
import { InputBreakdown, MemoryUsageLine } from './TokenReceipts.tsx'
import { LoreReportPanel } from './LoreReport.tsx'
import { HistoryLimitNote, RecallReportPanel } from './RecallReport.tsx'
import { displayNames } from '../../shared/ui/CharacterLabel.tsx'

type Props = { room: Room; bot: Bot; settings: Settings; input: string; guidance?: string }
const sourceNames: Record<PromptSource, string> = {
  global: '전체 설정',
  room: '이 채팅방',
  omitted: '생략',
}

export function ContextPreview(props: Props) {
  const [memory, setMemory] = useState(false)
  return (
    <div className="stack">
      <nav className="tabs" aria-label="컨텍스트 선택">
        <button className={memory ? '' : 'active'} aria-pressed={!memory} onClick={() => setMemory(false)}>
          {props.guidance === undefined ? '대화 생성' : '답변 다시 생성'}
        </button>
        <button className={memory ? 'active' : ''} aria-pressed={memory} onClick={() => setMemory(true)}>
          기억·관계 저장
        </button>
      </nav>
      <Preview key={memory ? 'memory' : 'chat'} {...props} memory={memory} />
    </div>
  )
}

const number = (n: number) => n.toLocaleString('ko-KR')
function requestedTier(spec: Context | MemoryContext) {
  const tier = spec.route?.requestedTier
  return tier ? (tier === 'flex' ? 'Flex 요청' : '일반 요청') + ' · ' : ''
}

function CostEstimate({ spec }: { spec: Context | MemoryContext }) {
  const { detail, basis } = useCostDisplay()
  return (
    <div>
      {requestedTier(spec)}
      {spec.route?.searchChat && '토큰 '}예상 비용 · 입력 {detail(spec.estimatedInputCostUsd)} · 출력 한도까지
      사용 시 합계 {detail(spec.estimatedCostUsd)}
      {spec.route?.searchChat && <div>서치챗 켜짐 · Google 검색료는 별도입니다.</div>}
      {(spec.estimatedInputCostUsd !== undefined || spec.estimatedCostUsd !== undefined) && (
        <div>{basis}</div>
      )}
    </div>
  )
}

export function ContextStats({ spec, room, settings }: Pick<Props, 'room' | 'settings'> & { spec: Context }) {
  const shortfall = spec.historyShortfall ?? 0
  return (
    <div className="hint">
      {spec.historyAvailable !== undefined && spec.historyIncluded !== undefined && (
        <div>
          직전 대화 {number(spec.historyIncluded)}/{number(spec.historyAvailable)}쌍 포함
          {room.prefs.historyTurns === 0 && ' · 최근 대화 0턴 설정으로 제외'}
        </div>
      )}
      <div>
        입력 약 {number(spec.estimatedTokens)} / {number(spec.inputLimit ?? settings.contextSize)}토큰
        {' · '}출력 한도 {number(spec.route?.maxTokens ?? room.prefs.maxTokens)}토큰
      </div>
      {!(spec.route?.local ?? runsLocally(settings.chat)) && <CostEstimate spec={spec} />}
      {spec.pinShortfall ? (
        <strong className="retry-note" role="alert">
          고정한 대화 원문을 모두 담으려면 약 {number(spec.pinShortfall)}토큰이 더 필요합니다. 전송하려면
          고정을 해제하거나 입력 한도를 늘려 주세요.
        </strong>
      ) : shortfall > 0 ? (
        <strong className="retry-note">
          직전 한 쌍을 포함하려면 입력 한도가 약 {number(shortfall)}토큰 더 필요합니다.
        </strong>
      ) : (
        <HistoryLimitNote record={spec} />
      )}
    </div>
  )
}

function Preview({ room, bot, settings, input, guidance, memory }: Props & { memory: boolean }) {
  const labels = displayNames(
    bot.characters,
    labEnabled(settings, 'namesakes', room.prefs),
    room.prefs.userName,
  )
  const { spec, error, reload } = useContextEstimate({ room, settings, input, guidance, memory })
  if (error)
    return (
      <div role="alert" className="error">
        {error}
        <button type="button" className="secondary" onClick={reload}>
          다시 불러오기
        </button>
      </div>
    )
  if (!spec) return <p className="hint">불러오는 중…</p>
  const config = activeModel(settings, memory ? 'memory' : 'chat')
  const model = spec.route ?? config
  // Older pinned pairs precede the contiguous recent messages in the chat payload.
  const pinnedPairs =
    'recallReport' in spec
      ? spec.recallReport?.selected?.filter(
          (entry) =>
            entry.mode === 'pin' && entry.outcome === 'included' && entry.originalTokens !== undefined,
        )
      : undefined
  return (
    <>
      <div className="hint">
        <b>
          {providers[model.provider]} · {model.model || '모델 미선택'}
        </b>{' '}
        ·{' '}
        {'consumed' in spec ? (
          spec.consumed ? (
            '미처리 메시지 ' + (room.count - room.processed) + '개 중 ' + spec.consumed + '개를 요약합니다.'
          ) : (
            requestedTier(spec) + '새로 요약할 메시지가 없습니다.'
          )
        ) : (
          <>
            {guidance !== undefined ? '다시 생성' : input.trim() ? '현재 입력 기준' : '다음 입력 예상'}
            {spec.turnNumber !== undefined && ' · ' + number(spec.turnNumber) + '턴'}
            <ContextStats spec={spec} room={room} settings={settings} />
            <div>
              {!spec.loreReport && '로어북 ' + spec.activatedLore.length + '개 · '}
              {spec.memoryUsage ? (
                <MemoryUsageLine usage={spec.memoryUsage} />
              ) : (
                '장기 기억 ' + spec.activatedFacts.length + '개'
              )}
            </div>
            <div>
              포함된 등장인물 {spec.activatedCharacters?.length ?? 0}명
              {!!spec.activatedCharacters?.length &&
                ' · ' +
                  bot.characters
                    .filter((c) => spec.activatedCharacters.includes(c.id))
                    .map((c) => labels.get(c.id))
                    .join(' · ')}
            </div>
          </>
        )}
        {'sources' in spec && (
          <>
            {!!spec.consumed && (
              <>
                <div>
                  입력 약 {number(spec.estimatedTokens)} / {number(spec.inputLimit ?? settings.memorySize)}
                  토큰 · 출력 한도 {number(model.maxTokens)}토큰
                </div>
                {!(spec.route?.local ?? runsLocally(config)) && <CostEstimate spec={spec} />}
                {spec.consumed < room.count - room.processed && (
                  <strong className="retry-note">
                    모델 한도로 {room.count - room.processed - spec.consumed}개 메시지가 다음 갱신으로
                    넘어갑니다.
                  </strong>
                )}
              </>
            )}
            <div>
              기억 지침 · <b>{sourceNames[spec.sources.memory]}</b> ／ 관계 지침 ·{' '}
              <b>{sourceNames[spec.sources.relation]}</b>
              {spec.sources.summaryGuide && ' ／ 추가 요약 지침 포함'}
            </div>
            <div>저장된 대화 기준입니다. 미리보기에서는 모델을 호출하지 않습니다.</div>
          </>
        )}
      </div>
      {'inputParts' in spec && (
        <>
          {spec.loreReport && <LoreReportPanel report={spec.loreReport} preview />}
          {spec.recallReport && (
            <RecallReportPanel
              report={spec.recallReport}
              historyAvailable={spec.historyAvailable}
              terms={spec.recallTerms}
              preview
            />
          )}
          <InputBreakdown parts={spec.inputParts} />
        </>
      )}
      <div>
        <b>시스템 프롬프트</b>
        <pre className="panel">{spec.system}</pre>
      </div>
      {spec.messages.map((m, i) => (
        <div key={i}>
          <b>
            {pinnedPairs?.[Math.floor(i / 2)] &&
              '고정 원문 · ' + pinnedPairs[Math.floor(i / 2)].turn + '턴 · '}
            {memory ? '요약 대상 및 이전 기록' : m.role === 'user' ? room.prefs.userName : bot.title}
          </b>
          <pre className="panel">{memory ? JSON.stringify(JSON.parse(m.content), null, 2) : m.content}</pre>
        </div>
      ))}
    </>
  )
}
