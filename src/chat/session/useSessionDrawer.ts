import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { SessionState, SessionTab } from './SessionPanel.tsx'

const pinKey = 'echo-pin-room-settings'
const tabKey = 'echo-room-panel-tab'
const pinWidth = '(min-width: 1050px)'

function initialTab(): SessionTab {
  const saved = localStorage.getItem(tabKey)
  return saved === 'quick' || saved === 'receipts' ? saved : 'scene'
}

export function useSessionDrawer(savingCast: boolean) {
  const [full, focus] = useState(false)
  const [wide, setWide] = useState(() => matchMedia(pinWidth).matches)
  const [pinned, setPinned] = useState(() => localStorage.getItem(pinKey) !== 'false')
  const [tab, setTab] = useState<SessionTab | undefined>(() => (wide && pinned ? initialTab() : undefined))
  const [lastTab, remember] = useState<SessionTab>(() => tab ?? 'scene')
  const returnTo = useRef<HTMLElement | null>(null)
  const [panelState, setPanelState] = useState<SessionState>('clean')
  const hasDraft = panelState !== 'clean'
  const canPin = wide && !full
  const docked = canPin && pinned
  function panel(next?: SessionTab) {
    if (panelState === 'busy') return
    if (next && hasDraft && (next === 'scene' || next === 'receipts')) return
    if (next) {
      if (!tab && !docked && document.activeElement instanceof HTMLElement)
        returnTo.current = document.activeElement
      remember(next)
      if (wide && !full)
        localStorage.setItem(tabKey, next === 'scene' || next === 'receipts' ? next : 'quick')
    }
    setTab(next)
  }
  useLayoutEffect(() => {
    if (tab || !returnTo.current) return
    const target = returnTo.current
    returnTo.current = null
    if (target.isConnected) target.focus({ preventScroll: true })
  }, [tab])
  useEffect(() => {
    const screen = matchMedia(pinWidth)
    const resize = () => {
      setWide(screen.matches)
      // An open character editor owns unsaved changes outside the room settings draft.
      if (document.querySelector('dialog[open]')) return
      if (pinned && !full && !hasDraft && !savingCast) setTab(screen.matches ? lastTab : undefined)
    }
    screen.addEventListener('change', resize)
    return () => screen.removeEventListener('change', resize)
  }, [full, pinned, hasDraft, savingCast, lastTab])
  function pin(value: boolean) {
    setPinned(value)
    localStorage.setItem(pinKey, String(value))
  }
  function closeDrawer() {
    if (panelState === 'busy' || savingCast) return
    if (hasDraft && !confirm('채팅방 설정에서 저장하지 않은 변경을 버리고 닫을까요?')) return
    if (docked) pin(false)
    setPanelState('clean')
    setTab(undefined)
  }
  function toggleFocus() {
    if (hasDraft || savingCast) return
    setTab(full && wide && pinned ? lastTab : undefined)
    focus(!full)
  }
  return {
    full,
    wide,
    pinned,
    tab,
    panel,
    panelState,
    setPanelState,
    hasDraft,
    canPin,
    docked,
    pin,
    closeDrawer,
    toggleFocus,
    savingCast,
  }
}

export type SessionDrawer = ReturnType<typeof useSessionDrawer>
