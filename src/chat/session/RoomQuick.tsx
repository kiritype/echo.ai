import { Globe, SlidersHorizontal } from 'lucide-react'
import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import { runsLocally } from '../../../shared/models/modelRoutes.ts'
import { supportsSearchChat } from '../../../shared/models/searchChat.ts'
import { flexUnavailable, roomTier } from '../../../shared/models/serviceTier.ts'
import type { Room, Settings } from '../../../shared/types.ts'
import type { SessionTab } from './sessionTypes.ts'
import './RoomQuick.css'

type Props = {
  room: Room
  settings: Settings
  show: (tab: SessionTab) => void
}

export function RoomShortcuts({ room, settings, show }: Props) {
  const { chat } = settings
  const { prefs } = room
  const flex = modelInfo(settings, chat).flex
  const unavailable = flexUnavailable(chat, prefs.flex?.chat, flex)
  const tier = unavailable ? '확인 필요' : roomTier(chat, prefs.flex?.chat, flex) === 'flex' ? 'Flex' : '일반'
  const supported = supportsSearchChat(chat)
  const web = supported && !!prefs.searchChat
  const search = web ? '서치챗 허용' : '서치챗 꺼짐'
  const showTier = unavailable || (!!chat.model && !runsLocally(chat))
  const showSearch = supported || !!prefs.searchChat
  if (!showTier && !showSearch) return null
  return (
    <div className="room-shortcuts" role="group" aria-label="이 방의 설정">
      <span className="shortcut-scope">이 방</span>
      {showTier && (
        <button
          type="button"
          data-target="tier"
          onClick={() => show('tier')}
          title={'이 방의 처리 등급 · ' + tier}
          aria-label={'이 방의 처리 등급 · ' + tier}
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          {tier}
        </button>
      )}
      {showSearch && (
        <button
          type="button"
          data-target="searchChat"
          onClick={() => show('searchChat')}
          title={'이 방의 ' + search}
          data-enabled={web}
        >
          <Globe size={14} aria-hidden="true" />
          {search}
        </button>
      )}
    </div>
  )
}
