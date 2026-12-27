import type { LabDefinition } from '../types.ts'

export const namesakes = {
  id: 'namesakes',
  name: 'program.distinguishNamesakes',
  category: 'common.character',
  description: 'program.namesakesHint',
  defaultEnabled: false,
  scope: 'global',
} as const satisfies LabDefinition
