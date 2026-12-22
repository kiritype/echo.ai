import type { ReactNode } from 'react'
import type { Prefs, Room, Settings } from '../../../shared/types.ts'

export const roomTabs = {
  reading: '읽기·표시',
  output: '입출력',
  cast: '인물 관리',
  persona: '페르소나',
  memory: '기억·관계',
  notes: '노트',
  general: '방 관리',
} as const
export type RoomTab = keyof typeof roomTabs
export type SessionTab = RoomTab | 'scene' | 'receipts' | 'tier' | 'searchChat'

export function roomSection(tab: SessionTab) {
  return tab === 'tier' || tab === 'searchChat' ? 'output' : tab
}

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
