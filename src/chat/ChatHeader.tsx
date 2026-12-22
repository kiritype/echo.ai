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
  Image as ImageIcon,
  ImageOff,
} from 'lucide-react'
import type { SessionDrawer } from './session/useSessionDrawer.ts'
import type { Panel } from './session/sessionTypes.ts'
import { RouterBalance } from '../app/RouterBalance.tsx'

type Props = {
  illustrations?: { enabled: boolean; toggle: () => void }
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
  illustrations,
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
  return (
    <div className="chat-head row">
      <button
        className="icon echo-toggle"
        popoverTarget="echo-navigation"
        title="전체 메뉴"
        aria-label="전체 메뉴"
      >
        <Menu size={19} />
        {!!pendingJobs && <span className="update-dot" aria-label={'진행 중 ' + pendingJobs + '건'} />}
      </button>
      <button
        className="brand chat-home"
        title="대화 목록"
        aria-label="대화 목록"
        onClick={() => open('rooms')}
      >
        <ArrowLeft size={18} />
        <img src="/echo.svg" alt="" />
        <span>
          echo<span>.ai</span>
        </span>
      </button>
      <button
        className="room-title"
        title="이 방의 설정 열기"
        disabled={panelState === 'busy'}
        onClick={() => panel('reading')}
      >
        {title}
      </button>
      <button
        ref={renameButton}
        className="icon rename-room"
        title="세션 이름 변경"
        aria-label="세션 이름 변경"
        disabled={locked}
        onClick={rename}
      >
        <Pencil size={15} />
      </button>
      {!!turns && <small className="head-turn">{turns}턴</small>}
      <div className="spacer" />
      {illustrations && (
        <button
          className="scene-switch"
          title={'장면 일러스트 ' + (illustrations.enabled ? '끄기' : '켜기')}
          aria-label="장면 일러스트"
          role="switch"
          aria-checked={illustrations.enabled}
          disabled={locked || hasDraft || savingCast}
          onClick={illustrations.toggle}
        >
          {illustrations.enabled ? <ImageIcon size={16} /> : <ImageOff size={16} />}
          <span>장면 일러스트</span>
          <i aria-hidden="true" />
        </button>
      )}
      <button
        className="icon focus-toggle"
        title="집중 모드"
        aria-pressed={full}
        disabled={hasDraft || savingCast}
        onClick={toggleFocus}
      >
        {full ? <Minimize size={16} /> : <Maximize size={16} />}
      </button>
      <button
        className="icon"
        title="대화 검색"
        aria-label="대화 검색"
        aria-expanded={searching}
        onClick={toggleSearch}
      >
        <Search size={17} />
      </button>
      <button
        className="token-btn relations"
        disabled={locked}
        title="관계도"
        onClick={() => open('relations')}
      >
        <Network size={16} />
        <span>관계도</span>
      </button>
      <button
        className="token-btn"
        disabled={savingCast || hasDraft}
        title="전송할 컨텍스트 미리보기"
        onClick={() => open('context')}
      >
        <Info size={16} />
        <span>컨텍스트</span>
      </button>
      <button
        className="token-btn"
        title="채팅방 토큰 영수증"
        aria-label="채팅방 토큰 영수증"
        disabled={hasDraft || savingCast}
        onClick={showReceipt}
      >
        <ReceiptText size={16} />
        <span>영수증</span>
      </button>
      <button
        className="cast-shortcut"
        title="인물 관리"
        aria-label={`인물 관리 · ${onCount}명 참여 / 전체 ${total}명`}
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
        title="현재 장면"
        aria-label="현재 장면 열기"
        aria-expanded={tab === 'scene'}
        disabled={hasDraft || savingCast}
        onClick={() => (tab === 'scene' ? closeDrawer() : panel('scene'))}
      >
        <PanelRight size={17} />
        <span>장면</span>
      </button>
      <RouterBalance />
      <button
        className="icon"
        title="채팅방 설정"
        aria-label="채팅방 설정"
        aria-expanded={tab === 'reading'}
        aria-controls={tab ? 'session-settings' : undefined}
        disabled={panelState === 'busy'}
        onClick={() => (tab === 'reading' ? closeDrawer() : panel('reading'))}
      >
        <SlidersHorizontal size={18} />
      </button>
    </div>
  )
}
