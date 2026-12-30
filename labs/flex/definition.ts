import type { LabDefinition } from '../types.ts'

export const flex = {
  id: 'flex',
  name: 'settings.labs.flex',
  category: 'settings.labs.modelFeatures',
  description: 'settings.labs.flexHint',
  defaultEnabled: false,
  scope: 'global',
} as const satisfies LabDefinition
