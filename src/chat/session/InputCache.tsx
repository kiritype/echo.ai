import { cacheOption, googlePaidWritesFrom, roomCacheMode } from '../../../shared/models/promptCache.ts'
import type { RoomSettingsEditor } from './sessionTypes.ts'

export function InputCache({
  prefs,
  settings,
  edit,
}: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const { chat } = settings
  const option = cacheOption(chat)
  if (!option) {
    if (!chat.model || !['google', 'vertex', 'openai', 'openrouter'].includes(chat.provider)) return null
    return (
      <div className="sp-stack sp-cache">
        <strong>입력 캐싱</strong>
        <small>
          현재 연결에서는 제공자가 지원할 때 같은 입력 앞부분을 자동으로 재사용합니다. 영수증에서 사용량을
          확인하세요.
        </small>
      </div>
    )
  }
  const active = !!roomCacheMode(chat, prefs.promptCache)
  const google = option.mode === 'no-write'
  return (
    <div className="sp-stack sp-cache">
      <strong>입력 캐싱</strong>
      <div className="sp-options" role="group" aria-label="입력 캐싱">
        <button
          type="button"
          aria-pressed={!active}
          onClick={() => active && edit({ promptCache: undefined })}
        >
          {google ? '자동' : '사용 안 함'}
        </button>
        <button type="button" aria-pressed={active} onClick={() => !active && edit({ promptCache: option })}>
          {google ? '새 캐시 쓰기 끄기' : '고정 입력 캐싱'}
        </button>
      </div>
      <small>
        {google
          ? 'Gemini 4는 반복되는 입력 앞부분을 자동으로 캐싱합니다. 쓰기를 꺼도 기존 캐시를 읽을 수 있습니다.'
          : '작품 지침, 방 노트, 페르소나 등 고정된 앞부분을 제공자에 잠시 저장하도록 요청합니다. 쓰기 요금이 추가될 수 있습니다.'}
      </small>
      <small>
        {google &&
          (Date.now() < googlePaidWritesFrom
            ? '쓰기 제한과 추가 요금은 2027년 1월 12일부터 적용될 예정입니다. '
            : '새 캐시 쓰기에 추가 요금이 발생할 수 있습니다. ')}
        이 방의 현재 모델로 대화하거나 다시 생성할 때만 적용됩니다.
        {prefs.promptCache && !active && ' 새로 지정하면 이전 모델의 캐시 설정을 대체합니다.'}
      </small>
    </div>
  )
}
