import { cacheOptimization } from './cacheOptimization/definition.ts'
import { flex } from './flex/definition.ts'
import { namesakes } from './namesakes/definition.ts'
import { sessionVariables } from './sessionVariables/definition.ts'
import type { LabDefinition } from './types.ts'

// The order here is also the order on the settings screen. Keep IDs stable across releases.
const registered = [
  namesakes,
  cacheOptimization,
  flex,
  sessionVariables,
] as const satisfies readonly LabDefinition[]
export type LabId = (typeof registered)[number]['id']
export const labDefinitions: readonly (LabDefinition & { id: LabId })[] = registered
export type LabValues = Record<LabId, boolean>
export const labIds = labDefinitions.map(({ id }) => id)
export const roomLabs = labDefinitions.filter((item) => item.scope === 'room')
export const roomLabIds = roomLabs.map(({ id }) => id)
export type RoomLabChoices = Partial<Record<LabId, boolean | null>>
type RoomSource = { labs?: RoomLabChoices }

// Only the compatibility boundary understands pre-registry setting names.
export type LegacyLabSettings = { distinguishNamesakes?: boolean }
type Source = LegacyLabSettings & { labs?: Partial<LabValues> }

const defaults = Object.fromEntries(labDefinitions.map((item) => [item.id, item.defaultEnabled])) as LabValues

function choice(source: Source, id: LabId): boolean | undefined {
  const value = source.labs?.[id] ?? (id === namesakes.id ? source.distinguishNamesakes : undefined)
  return typeof value === 'boolean' ? value : undefined
}

export function labEnabled(source: Source, id: LabId, room?: RoomSource): boolean {
  const override = room?.labs?.[id]
  if (typeof override === 'boolean' && roomLabIds.includes(id)) return override
  return choice(source, id) ?? defaults[id]
}

export function labValues(source: Source = {}, room?: RoomSource): LabValues {
  const values = { ...defaults }
  for (const id of labIds) values[id] = labEnabled(source, id, room)
  return values
}

// Missing keys preserve earlier choices. An explicit false always wins over an older true.
export function mergeLabs(source: Source, previous: Source): LabValues {
  const values = labValues(previous)
  for (const id of labIds) values[id] = choice(source, id) ?? values[id]
  return values
}

// A room sends null to resume following the global setting. Store only explicit overrides.
export function roomOverrides(source?: RoomLabChoices, previous?: RoomLabChoices) {
  const result: Partial<LabValues> = {}
  for (const id of roomLabIds) {
    const value = source?.[id] === undefined ? previous?.[id] : source[id]
    if (typeof value === 'boolean') result[id] = value
  }
  return Object.keys(result).length ? result : undefined
}
