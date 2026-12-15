import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronUp, Cloud, ExternalLink, Monitor, Star } from 'lucide-react'
import type { Settings, ModelRef } from '../shared.ts'
import {
  activeModel,
  connectedSettings,
  consentScope,
  runsLocally,
  type ConnectedSettings,
} from '../modelRoutes.ts'
import { modelRef, needKey, sameModel, selectModel, uniqueChoices } from '../modelChoices.ts'
import { ProviderMark } from './ProviderMark.tsx'
import { Modal } from './Modal.tsx'
import { errorText } from './api.ts'

export function RouteReview({ settings: s }: { settings: ConnectedSettings }) {
  return (
    <section className="pick-review">
      <h3>외부 전송 범위 확인</h3>
      {(['chat', 'memory'] as const).map((role) => {
        const m = activeModel(s, role)
        const c = s.connections.find((v) => v.id === m.connectionId)!
        const local = runsLocally(c)
        return (
          <div key={role}>
            <strong>
              {role === 'chat' ? '대화' : '기억·관계'} → {c.name} · {local ? '로컬' : '외부 API'}
            </strong>
            <small>
              {m.model} · {c.baseUrl}
            </small>
            {!local && (
              <p>
                {role === 'chat'
                  ? '입력과 최근 대화, 작품 설정, 페르소나, 활성 노트와 선택된 로어북·기억·관계를 보냅니다.'
                  : (s.interval ? s.interval + '턴마다 또는 직접 갱신할 때' : '직접 갱신할 때') +
                    ' 기록 지침과 인물 이름, 미처리 대화, 이전 요약과 관련 사실·관계를 보냅니다.'}
              </p>
            )}
          </div>
        )
      })}
      <p>
        외부 API와 실제 모델 제공사에 내용이 전달됩니다. 서비스 정책에 따라 기록될 수 있고 대화와 기억 갱신에
        각각 요금이 발생할 수 있어요.
      </p>
    </section>
  )
}

type Props = { settings: Settings; open: () => void; save: (s: Settings) => Promise<void> }
export function QuickModels({ settings, open, save }: Props) {
  const [selected, choose] = useState<ModelRef>()
  const [review, confirm] = useState(false)
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const s = connectedSettings(settings)
  const options = uniqueChoices(
    s.connections,
    modelRef(s.chat),
    s.modelFavorites ?? [],
    s.recentModels ?? [],
    modelRef(activeModel(s, 'memory')),
  )
  const current = s.connections.find((c) => c.id === s.chat.connectionId)!
  const draft = selected && options.some((o) => sameModel(o, selected)) ? selectModel(s, 'chat', selected) : s
  const external = consentScope(draft)
  const key = needKey(draft)
  const close = () => {
    if (!busy) {
      choose(undefined)
      confirm(false)
      warn('')
    }
  }
  const show = () => {
    close()
    open()
  }
  const Icon = runsLocally(s.chat) ? Monitor : Cloud
  async function apply() {
    if (external && external !== s.externalConsent && !review) {
      confirm(true)
      return
    }
    setBusy(true)
    try {
      await save({ ...draft, externalConsent: external || undefined })
      choose(undefined)
      confirm(false)
    } catch (e) {
      warn(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="model"
        aria-label="대화 모델 빠른 전환"
        title={current.name + ' · ' + (s.chat.model || '모델 선택')}
        onClick={() => (options.length ? choose(modelRef(s.chat)[0] ?? options[0]) : open())}
      >
        <Icon size={14} />
        <span>{s.chat.model ? current.name + ' · ' + s.chat.model : '모델 선택'}</span>
        <ChevronUp size={13} />
      </button>
      {selected &&
        createPortal(
          <Modal title="대화 모델 전환" width={500} close={close}>
            <div className="stack pick-quick">
              {review ? (
                <RouteReview settings={draft} />
              ) : (
                <>
                  <div className="row">
                    <strong>즐겨찾기 · 최근 모델</strong>
                    <span className="spacer" />
                    <button type="button" className="secondary" onClick={show}>
                      전체 모델
                      <ExternalLink size={14} />
                    </button>
                  </div>
                  <div className="pick-shortlist">
                    {options.map((ref) => {
                      const c = s.connections.find((v) => v.id === ref.connectionId)!
                      const active = sameModel(draft.chat, ref)
                      return (
                        <button
                          type="button"
                          key={JSON.stringify(ref)}
                          aria-pressed={active}
                          onClick={() => {
                            choose(ref)
                            warn('')
                          }}
                          disabled={busy}
                        >
                          <ProviderMark provider={c.provider} />
                          <span>
                            <b>{ref.model}</b>
                            <small>
                              {c.name} · {runsLocally(c) ? '로컬' : '외부 API'}
                            </small>
                          </span>
                          {s.modelFavorites?.some((m) => sameModel(m, ref)) && <Star size={14} />}
                          {active && <Check size={18} />}
                        </button>
                      )
                    })}
                  </div>
                  <div className="hint">
                    {draft.separate
                      ? '기억·관계 모델 유지 · ' + (draft.memory.model || '미지정')
                      : '기억·관계도 함께 변경됩니다.'}
                  </div>
                </>
              )}
              {key && (
                <div role="alert" className="error">
                  {key.name} · 전체 설정에서 다시 인증하세요.
                </div>
              )}
              {error && (
                <div className="error" role="alert">
                  {error}
                </div>
              )}
              <div className="actions">
                <small className="spacer">모든 채팅방의 다음 요청부터 적용</small>
                {review && (
                  <button type="button" className="secondary" disabled={busy} onClick={() => confirm(false)}>
                    뒤로
                  </button>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={busy || !!key || sameModel(s.chat, draft.chat)}
                  onClick={apply}
                >
                  {busy
                    ? '저장 중…'
                    : review
                      ? '동의하고 적용'
                      : external && external !== s.externalConsent
                        ? '전송 범위 확인'
                        : '변경 적용'}
                </button>
              </div>
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}
