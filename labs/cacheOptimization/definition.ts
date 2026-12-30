import type { LabDefinition } from '../types.ts'

export const cacheOptimization = {
  id: 'cacheOptimization',
  name: 'settings.labs.cacheOptimization',
  category: 'settings.labs.modelFeatures',
  description: 'settings.labs.cacheOptimizationHint',
  defaultEnabled: false,
  scope: 'global',
} as const satisfies LabDefinition
