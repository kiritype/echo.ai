import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import { supportsSearchChat } from '../../../shared/models/searchChat.ts'
import { roomTier } from '../../../shared/models/serviceTier.ts'
import { Toggle } from './SessionControls.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

export function RoomSearchChat({
  prefs,
  settings,
  edit,
}: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const { chat } = settings
  const supported = supportsSearchChat(chat)
  const enabled = supported && !!prefs.searchChat
  const flex =
    enabled && prefs.flex?.chat && roomTier(chat, prefs.flex.chat, modelInfo(settings, chat).flex) === 'flex'
  const hint = supported
    ? '답변 작성·재생성 때만 필요에 따라 웹을 검색합니다. 검색어를 Google에 보내며 추가 비용이 들 수 있습니다.'
    : prefs.searchChat
      ? '현재 모델에서는 웹 검색이 꺼져 있습니다. 지원하는 Google AI Studio 모델로 바꾸면 저장한 설정대로 다시 켜집니다.'
      : '웹 검색을 지원하는 Google AI Studio 대화 모델을 선택하세요.'
  return (
    <div
      className="sp-card sp-search-chat"
      data-option="searchChat"
      tabIndex={-1}
      role="group"
      aria-label="이 방의 서치챗"
    >
      <Toggle
        label="서치챗"
        hint={hint}
        checked={enabled}
        disabled={!supported}
        change={(searchChat) => edit({ searchChat })}
      />
      {enabled && (
        <small role="status">
          Google은 검색 시 프롬프트·대화 맥락·답변을 30일간 보관합니다. 실제 검색 요금은 영수증 추정액과 다를
          수 있습니다. 앱을 종료하면 출처와 검색 제안 링크는 사라집니다. Echo에 저장된 답변은 자동 삭제되지 않으며
          이후 대화와 기억 정리에 쓰일 수 있습니다.{' '}
          <a
            href="https://aistudio.google.com/docs/terms#grounding-with-google-search"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google의 검색 답변 보관·재사용 조건
          </a>
          을 지키기 어렵다면 꺼 두세요.
        </small>
      )}
      {flex && (
        <small className="sp-search-flex">
          Flex와 함께 사용할 수 없으면 자동 재시도 없이 오류를 표시합니다.
        </small>
      )}
    </div>
  )
}
