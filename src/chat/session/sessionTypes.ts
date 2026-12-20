import type { ReactNode } from 'react'
import type { Prefs, Room, Settings } from '../../../shared/types.ts'

export type Panel = 'settings' | 'memory' | 'rooms' | 'context' | 'relations' | 'pdf' | 'epub'
export type SessionEditor = {
  prefs: Prefs
  edit: (patch: Partial<Prefs>, nextTitle?: string) => void
}

export type RoomSettingsEditor = SessionEditor & {
  room: Room
  settings: Settings
  link: (panel: Panel, label: string, icon: ReactNode, hint?: string) => ReactNode
}
