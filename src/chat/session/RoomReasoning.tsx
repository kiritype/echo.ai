import { defaultRouterReasoning } from '../../../shared/models/openRouterReasoning.ts'
import { roomLevels, roomReasoning, type RoomLevel } from '../../../shared/models/reasoning.ts'
import { reasoningLabels } from '../../shared/ui/reasoningLabels.ts'
import type { RoomSettingsEditor } from './sessionTypes.ts'

export function RoomReasoning({
  prefs,
  settings,
  edit,
}: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const { chat } = settings
  const levels = roomLevels(settings)
  if (!levels.length) {
    return (
      <small>
        추론 모델은 이 한도에서 추론과 본문에 토큰을 나눠 쓸 수 있습니다.
        {chat.provider === 'openrouter' &&
          chat.model &&
          ' 전체 설정에서 모델 목록을 새로고침하고 저장하면 지원하는 추론 강도가 표시됩니다.'}
      </small>
    )
  }
  const inherited =
    chat.provider === 'openrouter'
      ? (chat.routerReasoning ?? defaultRouterReasoning(chat.model))
      : (chat.reasoningEffort ?? 'provider')
  const selected = roomReasoning(settings, prefs.reasoning) ? prefs.reasoning?.level : undefined
  function setLevel(level?: RoomLevel) {
    if (level === selected && (selected !== undefined || !prefs.reasoning)) return
    edit({
      reasoning: level
        ? {
            connectionId: chat.connectionId ?? 'legacy-chat',
            provider: chat.provider,
            model: chat.model,
            level,
          }
        : undefined,
    })
  }
  return (
    <div className="sp-stack sp-reasoning">
      <div className="sp-row">
        <strong>추론 강도</strong>
        <small>
          전체 설정 ·{' '}
          {typeof inherited === 'number'
            ? inherited.toLocaleString('ko-KR') + '토큰'
            : reasoningLabels[inherited]}
        </small>
      </div>
      <div className="sp-options" role="group" aria-label="추론 강도">
        <button type="button" aria-pressed={!selected} onClick={() => setLevel()}>
          전체 설정
        </button>
        {levels.map((level) => (
          <button key={level} type="button" aria-pressed={selected === level} onClick={() => setLevel(level)}>
            {reasoningLabels[level]}
          </button>
        ))}
      </div>
      <small>
        이 방의 현재 대화 모델에만 적용됩니다. 추론에 토큰을 많이 쓰면 본문이 짧아질 수 있습니다.
        {prefs.reasoning && !selected && ' 이전에 지정한 강도는 현재 모델에 적용되지 않습니다.'}
      </small>
    </div>
  )
}
