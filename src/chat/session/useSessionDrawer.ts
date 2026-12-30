import { readDevicePreference, saveDevicePreference } from '../../shared/devicePreferences.ts'
import { t } from '../../i18n/index.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Bot } from '../../../shared/types.ts'
import type { SessionState } from './SessionPanel.tsx'
import { roomSection, roomTabs, type RoomTab, type SessionTab } from './sessionTypes.ts'
import { readPanelPosition } from './panelPosition.ts'
import { focusScopeTarget } from './scopeTargets.ts'

const pinKey = 'echo-pin-room-settings'
const tabKey = 'echo-room-panel-tab'
const pinWidth = '(min-width: 1050px)'

export function initialTab(bot: Bot, saved: string | null, variables = false): SessionTab {
  if (saved === 'variables' && variables) return saved
  if (saved === 'scene' || saved === 'receipts') return saved
  if (saved === 'quick') return 'quick'
  if (saved && Object.hasOwn(roomTabs, saved)) return saved as RoomTab
  const name = bot.stateWidget?.name ?? 'Status'
  return bot.components.some((component) => component.name === name) ? 'scene' : 'quick'
}

export function useSessionDrawer(savingCast: boolean, bot: Bot, memoryOutput = false, variables = false) {
  const [full, focus] = useState(false)
  const [wide, setWide] = useState(() => matchMedia(pinWidth).matches)
  const [pinned, setPinned] = useState(() => readDevicePreference(pinKey) !== 'false')
  const [lastTab, remember] = useState<SessionTab>(() =>
    initialTab(bot, readDevicePreference(tabKey), variables),
  )
  const [tab, setTab] = useState<SessionTab | undefined>(() =>
    memoryOutput ? 'memoryOutput' : wide && pinned ? lastTab : undefined,
  )
  const returnTo = useRef<HTMLElement | null>(null)
  const [panelState, setPanelState] = useState<SessionState>('clean')
  const hasDraft = panelState !== 'clean'
  const canPin = wide && !full
  const docked = canPin && pinned
  function panel(requested?: SessionTab | 'resume') {
    if (panelState === 'busy') return
    const next = requested === 'resume' ? (readPanelPosition()?.tab ?? 'quick') : requested
    if (next && hasDraft && (next === 'scene' || next === 'receipts')) return
    if (next) {
      if (!tab && !docked && document.activeElement instanceof HTMLElement) {
        const origin = document.activeElement
        // Choosing a tool unmounts its menu item. Return to the button that opened the menu.
        const composer = origin.closest('.popover.plus')?.closest('.composer')
        returnTo.current =
          composer?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]') ?? origin
      }
      remember(next)
      if (wide && !full) saveDevicePreference(tabKey, roomSection(next))
      if (next === tab && (next === 'searchChat' || next === 'tier' || next === 'memoryOutput')) {
        // Repeating a shortcut doesn't re-run the panel's tab-change effect.
        const container = document.getElementById('session-settings')
        if (container) focusScopeTarget(container, next)
      }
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
    saveDevicePreference(pinKey, String(value))
  }
  function closeDrawer() {
    if (panelState === 'busy' || savingCast) return
    if (hasDraft && !confirm(t('session.panel.confirmDiscard'))) return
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
