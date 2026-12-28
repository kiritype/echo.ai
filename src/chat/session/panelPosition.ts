import { readDevicePreference, saveDevicePreference } from '../../shared/devicePreferences.ts'
import { roomTabs, type SettingsTab } from './sessionTypes.ts'

const positionKey = 'echo-room-settings-position'

type Position = { tab: SettingsTab; top: number; expanded: boolean[] }

export function readPanelPosition(raw = readDevicePreference(positionKey)): Position | undefined {
  if (!raw) return
  try {
    const { tab, top, expanded } = JSON.parse(raw)
    if (typeof tab !== 'string' || (tab !== 'quick' && !Object.hasOwn(roomTabs, tab))) return
    if (!Number.isFinite(top) || top < 0 || top > 1_000_000) return
    if (!Array.isArray(expanded) || expanded.length > 50 || expanded.some((v) => typeof v !== 'boolean'))
      return
    return { tab: tab as SettingsTab, top, expanded }
  } catch {
    return
  }
}

// Only the last editor's position belongs to this device. Never store room
// identifiers, field values, or any labels taken from the conversation.
export function trackPanelPosition(body: HTMLElement, tab: SettingsTab, restore: boolean) {
  const saved = restore && readPanelPosition()
  // External transfer approval must always open based on current consent.
  const disclosures = () =>
    Array.from(body.querySelectorAll<HTMLDetailsElement>('details.sp-section')).filter(
      (section) => !section.querySelector('.pick-review'),
    )
  if (saved && saved.tab === tab) {
    const sections = disclosures()
    if (sections.length === saved.expanded.length) {
      sections.forEach((section, i) => {
        section.open = saved.expanded[i]
      })
    }
    body.scrollTop = saved.top
  }
  const save = () => {
    const expanded = disclosures()
      .slice(0, 50)
      .map((section) => section.open)
    saveDevicePreference(positionKey, JSON.stringify({ tab, top: Math.max(0, body.scrollTop), expanded }))
  }
  save()
  body.addEventListener('scrollend', save)
  body.addEventListener('toggle', save, true)
  return () => {
    body.removeEventListener('scrollend', save)
    body.removeEventListener('toggle', save, true)
    save()
  }
}
