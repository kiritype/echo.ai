import { t } from '../../i18n/index.ts'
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
  const tier = unavailable
    ? t('session.shortcuts.checkRequired')
    : roomTier(chat, prefs.flex?.chat, flex) === 'flex'
      ? 'Flex'
      : t('common.standard')
  const supported = supportsSearchChat(chat)
  const web = supported && !!prefs.searchChat
  const search = web ? t('chat.webSearchEnabled') : t('session.shortcuts.searchOff')
  const showTier = unavailable || (!!chat.model && !runsLocally(chat))
  const showSearch = supported || !!prefs.searchChat
  if (!showTier && !showSearch) return null
  return (
    <div className="room-shortcuts" role="group" aria-label={t('session.shortcuts.roomSettings')}>
      <span className="shortcut-scope">{t('session.shortcuts.thisChat')}</span>
      {showTier && (
        <button
          type="button"
          data-target="tier"
          onClick={() => show('tier')}
          title={t('session.shortcuts.currentTier', tier)}
          aria-label={t('session.shortcuts.currentTier', tier)}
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
          title={t('session.shortcuts.roomOption', search)}
          data-enabled={web}
        >
          <Globe size={14} aria-hidden="true" />
          {search}
        </button>
      )}
    </div>
  )
}
