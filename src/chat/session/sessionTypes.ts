import { t } from '../../i18n/index.ts'
import type { ReactNode } from 'react'
import type { Prefs, Room, Settings } from '../../../shared/types.ts'

export const roomTabs = {
  get reading() {
    return t('session.tabs.reading')
  },
  get output() {
    return t('session.tabs.inputOutput')
  },
  get cast() {
    return t('chat.managePeople')
  },
  get persona() {
    return t('common.persona')
  },
  get memory() {
    return t('common.memoryAndRelationships')
  },
  get notes() {
    return t('session.tabs.notes')
  },
  get general() {
    return t('session.tabs.manage')
  },
} as const
export type RoomTab = keyof typeof roomTabs
export type SettingsTab = RoomTab | 'quick'
export type SessionTab =
  SettingsTab | 'scene' | 'variables' | 'receipts' | 'tier' | 'searchChat' | 'memoryOutput'

export function roomSection(tab: SessionTab) {
  return tab === 'tier' || tab === 'searchChat' || tab === 'memoryOutput' ? 'output' : tab
}

// The memory tool edits this room's records. Its schedule is a global setting.
const settingsRoutes = {
  settings: 'models',
  connections: 'connections',
  costs: 'costs',
  prompts: 'prompts',
  schedule: 'memory',
  labs: 'labs',
} as const
export type Panel =
  keyof typeof settingsRoutes | 'memory' | 'rooms' | 'context' | 'relations' | 'pdf' | 'epub'

export function settingsTarget(panel: Panel) {
  if (panel in settingsRoutes) return settingsRoutes[panel as keyof typeof settingsRoutes]
}

export type SessionEditor = {
  prefs: Prefs
  edit: (patch: Partial<Prefs>, nextTitle?: string) => void
}

export type RoomSettingsEditor = SessionEditor & {
  manageFavorites?: () => void
  room: Room
  settings: Settings
  link: (panel: Panel, label: string, icon: ReactNode, hint?: string) => ReactNode
}
