// Local receipt evidence is read-only. It never grants access to a feature.
export type LabEvidence = {
  feature: 'flex' | 'cacheOptimization'
  connectionId: string
  provider: 'google' | 'openai' | 'openrouter' | 'vertex'
  model: string
  firstAt: number
  lastAt: number
}
