import { useEffect, useRef } from 'react'
import { Info, RefreshCw } from 'lucide-react'
import { runsLocally } from '../../../shared/models/modelRoutes.ts'
import { providers, type ContextRoute, type Room, type Settings } from '../../../shared/types.ts'
import { ContextStats } from '../context/ContextPreview.tsx'
import { useContextEstimate } from '../../shared/hooks/useContextEstimate.ts'
import { Modal } from '../../shared/ui/Modal.tsx'

type Props = {
  room: Room
  settings: Settings
  guidance: string
  edit: (text?: string) => void
  disabled: boolean
  openSettings: () => void
  preview: () => void
  send: () => void
}

function ModelName({ settings, route }: { settings: Settings; route?: ContextRoute }) {
  const model = route ?? settings.chat
  return <small>{model.model ? providers[model.provider] + ' · ' + model.model : '대화 모델 미선택'}</small>
}

export function RetryPanel({ room, settings, guidance, edit, disabled, openSettings, preview, send }: Props) {
  const { spec, error, reload } = useContextEstimate({ room, settings, input: '', guidance, delay: 200 })
  const estimate = spec && 'inputParts' in spec ? spec : undefined
  const turn = estimate?.turnNumber ?? room.messages.filter((m) => m.role === 'user').length
  const field = useRef<HTMLTextAreaElement>(null)
  const missing = estimate?.recallReport?.selected?.some(
    (s) => s.mode === 'once' && s.outcome !== 'included' && s.outcome !== 'history',
  )
  const blocked = disabled || !!error || !!missing || !!estimate?.pinShortfall
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
    field.current?.closest('section')?.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <section
      className="retry-panel"
      aria-label="답변 다시 생성"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.key !== 'Escape') return
        event.stopPropagation()
        event.preventDefault()
        if (!disabled) edit()
      }}
    >
      <div className="retry-title">
        <h3>{turn}턴 답변 다시 생성</h3>
        <button type="button" className="retry-link" onClick={preview} disabled={disabled}>
          <Info size={14} />
          컨텍스트 미리보기
        </button>
      </div>
      <ModelName settings={settings} route={estimate?.route} />
      <div className="retry-estimate">
        {error ? (
          <div role="alert" className="error">
            {error}{' '}
            <button type="button" className="retry-link" onClick={reload}>
              다시 확인
            </button>
          </div>
        ) : estimate ? (
          <ContextStats settings={settings} room={room} spec={estimate} />
        ) : (
          <small role="status">이전 대화와 입력량을 확인하는 중…</small>
        )}
        {missing && (
          <div className="retry-note" role="alert">
            ‘이번 응답만’에 선택한 턴을 모두 담을 수 없습니다. 미리보기에서 사유를 확인하거나 선택을 줄여
            주세요.
          </div>
        )}
        {(error || !!estimate?.historyShortfall || !!estimate?.pinShortfall || !settings.chat.model) && (
          <button type="button" className="retry-link" onClick={openSettings} disabled={disabled}>
            {settings.chat.model ? '입력 한도 조정' : '대화 모델 선택'}
          </button>
        )}
      </div>
      <div className="retry-title">
        <label htmlFor="retry-guidance">추가 지침 (선택)</label>
        <small>{guidance.length.toLocaleString('ko-KR')} / 1,000</small>
      </div>
      <textarea
        id="retry-guidance"
        ref={field}
        rows={3}
        maxLength={1000}
        readOnly={disabled}
        autoComplete="off"
        value={guidance}
        placeholder="결말은 밝히지 말고, 망설이는 모습을 행동으로 보여 줘."
        aria-describedby="retry-hint"
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return
          e.preventDefault()
          if (!e.repeat && !blocked) send()
        }}
      />
      <small id="retry-hint">
        이번 답변에만 적용됩니다. 비우면 같은 입력으로 다시 생성합니다.
        {settings.chat.model &&
          !(estimate?.route?.local ?? runsLocally(settings.chat)) &&
          ' 추가 지침도 외부 모델에 전송됩니다.'}
      </small>
      <div className="retry-actions">
        <small>Ctrl / ⌘ + Enter로 실행</small>
        <button type="button" className="secondary" disabled={disabled} onClick={() => edit()}>
          취소
        </button>
        <button type="button" className="primary" disabled={blocked} onClick={send}>
          <RefreshCw size={15} />
          {guidance.trim() ? '지침 적용 후 다시 생성' : '그대로 다시 생성'}
        </button>
      </div>
    </section>
  )
}

export function HistoryWarning({
  tokens,
  settings,
  close,
  openSettings,
  proceed,
}: {
  tokens: number
  settings: Settings
  close: () => void
  openSettings: () => void
  proceed: () => void
}) {
  return (
    <Modal title="직전 대화를 포함할 수 없습니다" width={530} close={close}>
      <div className="stack">
        <ModelName settings={settings} />
        <p>
          직전 입력과 답변을 포함하려면 약 <b>{tokens.toLocaleString('ko-KR')}토큰</b>이 더 필요합니다. 현재
          요청은 아직 모델에 보내지 않았습니다.
        </p>
        <p className="hint">
          이전 대화 없이 진행하면 이번 답변에서 앞선 내용이 이어지지 않을 수 있습니다. 저장된 대화와 설정은
          유지됩니다.
        </p>
        <p className="hint">
          채팅방 설정의 입출력 탭에서 모델 한도를 확인하고 이 방의 입력량을 조정할 수 있습니다.
          {!runsLocally(settings.chat) && ' 외부 API로 보내는 입력량이 늘면 비용도 늘어날 수 있습니다.'}
        </p>
        <div className="retry-actions">
          <button type="button" className="secondary" onClick={close}>
            취소
          </button>
          <button type="button" className="secondary" onClick={openSettings}>
            입력 한도 조정
          </button>
          <button type="button" className="primary" onClick={proceed}>
            이번만 이전 대화 없이 진행
          </button>
        </div>
      </div>
    </Modal>
  )
}
