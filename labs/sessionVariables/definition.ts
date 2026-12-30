import type { LabDefinition } from '../types.ts'

export const sessionVariables = {
  id: 'sessionVariables',
  name: 'settings.labs.sessionVariables',
  description: 'settings.labs.sessionVariablesHint',
  category: 'settings.labs.sessionGroup',
  defaultEnabled: false,
  scope: 'room',
} as const satisfies LabDefinition
