export type Appearance = { name: string; tags: string }

export type SavedAppearance = Appearance & {
  revision: string
  kind: 'persona' | 'cast' | 'npc'
  manual: boolean
  active: boolean
}

export type AppearancePerson = Pick<SavedAppearance, 'name' | 'kind' | 'active'> & {
  subject: string
  avatar?: string
  role?: string
  tags?: string
  revision?: string
  manual?: boolean
  turn?: number
  inScene?: boolean
}

export type AppearanceChange =
  | ({ op: 'add'; subject?: string } & Appearance)
  | { op: 'edit'; revision: string; tags: string }
  | { op: 'delete'; revision: string }

export const appearanceTagLimit = 240
