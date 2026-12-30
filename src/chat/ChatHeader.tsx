import { t } from '../i18n/index.ts'
import type { Ref } from 'react'
import {
  Info,
  Maximize,
  Minimize,
  Pencil,
  ReceiptText,
  Search,
  Network,
  Users,
  SlidersHorizontal,
  ArrowLeft,
  Menu,
  PanelRight,
} from 'lucide-react'
import type { SessionDrawer } from './session/useSessionDrawer.ts'
import type { Panel } from './session/sessionTypes.ts'
import { RouterBalance } from '../app/RouterBalance.tsx'
import { RouteLink } from '../shared/ui/RouteLink.tsx'

type Props = {
  turns?: number
  pendingJobs?: number
  title: string
  renameButton: Ref<HTMLButtonElement>
  rename: () => void
  drawer: SessionDrawer
  cast: { onCount: number; total: number; open: () => void }
  locked: boolean
  searching: boolean
  toggleSearch: () => void
  open: (target: Panel) => void
  showReceipt: () => void
}

export function ChatHeader({
  turns,
  pendingJobs,
  title,
  renameButton,
  rename,
  drawer,
  cast,
  locked,
  searching,
  toggleSearch,
  open,
  showReceipt,
}: Props) {
  const { tab, panel, panelState, full, toggleFocus, savingCast, hasDraft, closeDrawer } = drawer
  const { onCount, total } = cast
  const settingsOpen = !!tab && tab !== 'scene' && tab !== 'receipts' && tab !== 'variables'
  return (
    <div className="chat-head row">
      <button
        className="icon echo-toggle"
        popoverTarget="echo-navigation"
        title={t('navigation.mainMenu')}
        aria-label={t('navigation.mainMenu')}
      >
        <Menu size={19} />
        {!!pendingJobs && <span className="update-dot" aria-label={t('app.activeTaskCount', pendingJobs)} />}
      </button>
      <RouteLink
        to="home"
        className="brand chat-home"
        title={t('navigation.chatList')}
        aria-label={t('navigation.chatList')}
        activate={() => open('rooms')}
      >
        <ArrowLeft size={18} />
        <img src="/echo.svg" alt="" />
        <span>
          echo<span>.ai</span>
        </span>
      </RouteLink>
      <button
        className="room-title"
        title={t('chat.openRoomSettings')}
        disabled={panelState === 'busy'}
        onClick={() => panel(settingsOpen ? 'quick' : 'resume')}
      >
        {title}
      </button>
      <button
        ref={renameButton}
        className="icon rename-room"
        title={t('chat.renameSession')}
        aria-label={t('chat.renameSession')}
        disabled={locked}
        onClick={rename}
      >
        <Pencil size={15} />
      </button>
      {!!turns && <small className="head-turn">{t('chat.turn', turns)}</small>}
      <div className="spacer" />
      <button
        className="icon focus-toggle"
        title={t('chat.focusMode')}
        aria-pressed={full}
        disabled={hasDraft || savingCast}
        onClick={toggleFocus}
      >
        {full ? <Minimize size={16} /> : <Maximize size={16} />}
      </button>
      <button
        className="icon"
        title={t('chat.search')}
        aria-label={t('chat.search')}
        aria-expanded={searching}
        onClick={toggleSearch}
      >
        <Search size={17} />
      </button>
      <button
        className="token-btn relations"
        disabled={locked}
        title={t('relationship.map')}
        onClick={() => open('relations')}
      >
        <Network size={16} />
        <span>{t('relationship.map')}</span>
      </button>
      <button
        className="token-btn"
        disabled={savingCast || hasDraft}
        title={t('chat.previewOutgoingContext')}
        onClick={() => open('context')}
      >
        <Info size={16} />
        <span>{t('common.context')}</span>
      </button>
      <button
        className="token-btn"
        title={t('chat.tokenReceipts')}
        aria-label={t('chat.tokenReceipts')}
        disabled={hasDraft || savingCast}
        onClick={showReceipt}
      >
        <ReceiptText size={16} />
        <span>{t('usage.receipts')}</span>
      </button>
      <button
        className="cast-shortcut"
        title={t('chat.managePeople')}
        aria-label={t('chat.participantCount', onCount, total)}
        aria-haspopup="dialog"
        disabled={locked || hasDraft || savingCast}
        onClick={cast.open}
      >
        <Users size={16} />
        <span>
          {onCount}/{total}
        </span>
      </button>
      <button
        className="icon scene-open"
        title={t('chat.currentScene')}
        aria-label={t('chat.openCurrentScene')}
        aria-expanded={tab === 'scene'}
        disabled={hasDraft || savingCast}
        onClick={() => (tab === 'scene' ? closeDrawer() : panel('scene'))}
      >
        <PanelRight size={17} />
        <span>{t('common.scene')}</span>
      </button>
      <RouterBalance />
      <button
        className="icon"
        title={t('chat.roomSettings')}
        aria-label={t('chat.roomSettings')}
        aria-expanded={settingsOpen}
        aria-controls={tab ? 'session-settings' : undefined}
        disabled={panelState === 'busy'}
        onClick={() => (settingsOpen ? closeDrawer() : panel('resume'))}
      >
        <SlidersHorizontal size={18} />
      </button>
    </div>
  )
}
