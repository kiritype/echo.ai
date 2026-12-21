import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, ChevronDown, ChevronRight, Pin, PinOff } from 'lucide-react'
import { pairAt } from '../../../shared/chat/conversationPair.ts'
import { runsLocally } from '../../../shared/models/modelRoutes.ts'
import type { Context, Settings } from '../../../shared/types.ts'
import { errorText } from '../../shared/api/api.ts'
import { useContextEstimate } from '../../shared/hooks/useContextEstimate.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
import { useFullTranscript } from './useTranscriptData.ts'
import type { ReadingRoom } from '../../../shared/chat/transcriptPage.ts'

export type PinnedTurnActions = {
  loadAll: (signal: AbortSignal) => Promise<void>
  input: string
  onJump: (inputIndex: number) => void
  onUnpin: (answerId: string) => Promise<void>
}

type Props = PinnedTurnActions & { room: ReadingRoom; settings: Settings; locked?: boolean }
const number = (value: number) => value.toLocaleString('ko-KR')

export function PinnedTurns({ dirty, ...props }: Props & { dirty: boolean }) {
  const [open, show] = useState(false)
  const count = Object.values(props.room.turnRecall ?? {}).filter((mode) => mode === 'pin').length
  const label = '고정한 대화 (' + number(count) + ')'
  return (
    <>
      <button
        type="button"
        id="pinned-turns-trigger"
        className="sp-link sp-pinned-turns"
        aria-haspopup="dialog"
        disabled={dirty || props.locked}
        onClick={() => show(true)}
      >
        <Pin size={16} />
        <span>
          <strong>{label}</strong>
        </span>
        {dirty && <small>설정 저장 후 확인</small>}
        <ChevronRight size={15} />
      </button>
      {open &&
        createPortal(
          <Modal title={label} width={660} close={() => show(false)}>
            {count ? (
              <PinnedPreview
                {...props}
                onJump={(index) => {
                  show(false)
                  props.onJump(index)
                }}
              />
            ) : (
              <p role="status" className="hint">
                고정한 대화가 없습니다. 메시지를 우클릭하거나 메시지 아래 ⋯ 메뉴에서 ‘기억 고정’을 선택하세요.
              </p>
            )}
          </Modal>,
          document.body,
        )}
    </>
  )
}

// Only estimate the current draft while the list is open. Even if the estimate
// fails (e.g. the prompt alone exceeds the limit), unpinning must remain possible.
function PinnedPreview(props: Props) {
  const { error, retry } = useFullTranscript(!!props.room.partial, props.loadAll)
  if (props.room.partial)
    return error ? (
      <p role="alert">
        {error}{' '}
        <button type="button" onClick={retry}>
          다시 시도
        </button>
      </p>
    ) : (
      <p role="status">고정한 대화를 불러오는 중…</p>
    )
  return <LoadedPins {...props} />
}
function LoadedPins(props: Props) {
  const { spec, error, reload } = useContextEstimate(props)
  return (
    <div className="stack">
      {error ? (
        <div className="error pin-error" role="alert">
          {error}
          <button type="button" onClick={reload}>
            다시 확인
          </button>
        </div>
      ) : !spec ? (
        <small role="status">입력 토큰 계산 중…</small>
      ) : null}
      <PinnedTurnList {...props} context={spec && 'inputParts' in spec ? spec : undefined} />
    </div>
  )
}

export function PinnedTurnList({
  room,
  settings,
  input,
  context,
  locked,
  onJump,
  onUnpin,
}: Props & { context?: Context }) {
  const [saving, save] = useState('')
  const [error, warn] = useState('')
  const selected = context?.recallReport?.selected?.filter((entry) => entry.mode === 'pin') ?? []
  const report = new Map(selected.map((entry) => [entry.turn, entry]))
  const pins = []
  let turn = 0
  for (const [index, message] of room.messages.entries()) {
    if (message.role !== 'user') continue
    turn++
    const pair = pairAt(room, index)
    if (!pair || room.turnRecall?.[pair.answerId] !== 'pin') continue
    pins.push({ turn, ...pair, entry: report.get(turn) })
  }
  const total = pins.every((pin) => pin.entry?.originalTokens !== undefined)
    ? pins.reduce((sum, pin) => sum + (pin.entry?.originalTokens ?? 0), 0)
    : undefined
  const shortfall = context?.pinShortfall ?? 0
  const disabled = locked || !!saving
  async function unpin(id: string) {
    save(id)
    warn('')
    try {
      await onUnpin(id)
    } catch (e) {
      warn(errorText(e))
    } finally {
      save('')
    }
  }
  return (
    <div className="pinned-turns stack">
      <div className="pin-estimate" aria-live="polite">
        {total !== undefined && <strong>고정 원문 약 {number(total)}토큰</strong>}
        {context && (
          <small>
            {input.trim() ? '현재 입력 기준' : '다음 입력 예상'} ·{' '}
            {!shortfall && '전체 입력 약 ' + number(context.estimatedTokens) + '토큰 / '}
            입력 한도 {number(context.inputLimit ?? settings.contextSize)}토큰
          </small>
        )}
        <small>
          매번 내 메시지와 답변을 원문으로 보냅니다. 최근 대화와 겹쳐도 한 번만 포함합니다.
          {!runsLocally(settings.chat) && ' 외부 모델에 전송되며 비용이 늘 수 있습니다.'}
        </small>
      </div>
      {shortfall > 0 && (
        <p className="error" role="alert">
          고정한 대화를 모두 담으려면 약 {number(shortfall)}토큰이 더 필요합니다. 전송하려면 고정을 해제하거나
          채팅방 설정의 입출력에서 입력 한도를 늘려 주세요.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {pins.reverse().map(({ turn, pos, answerId, entry }) => (
        <article key={answerId} className="panel pin-pair" aria-label={number(turn) + '턴'}>
          <div className="pin-heading">
            <strong>{number(turn)}턴</strong>
            {entry && (
              <small>
                {entry.outcome === 'history'
                  ? '최근 원문에 포함'
                  : entry.outcome === 'included'
                    ? '원문 포함'
                    : '미포함'}
                {entry.originalTokens !== undefined && ' · 약 ' + number(entry.originalTokens) + '토큰'}
              </small>
            )}
          </div>
          <div className="pin-actions">
            <button type="button" disabled={disabled} onClick={() => onJump(pos)}>
              <ArrowUpRight size={15} />
              원문 이동
            </button>
            <button type="button" disabled={disabled} onClick={() => unpin(answerId)}>
              <PinOff size={14} />
              {saving === answerId ? '해제 중…' : '고정 해제'}
            </button>
          </div>
          <details>
            <summary aria-label={number(turn) + '턴 원문'}>
              <span className="pin-teaser">
                <span>{room.messages[pos].content.slice(0, 120)}</span>
                <span>{room.messages[pos + 1].content.slice(0, 120)}</span>
              </span>
              <span className="pin-collapse">원문 접기</span>
              <ChevronDown size={15} />
            </summary>
            <p>
              <b>나</b>
              {room.messages[pos].content}
            </p>
            <p>
              <b>답변</b>
              {room.messages[pos + 1].content}
            </p>
          </details>
        </article>
      ))}
    </div>
  )
}
