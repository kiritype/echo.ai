import { Cable, Cpu, Layers, Split, Triangle, Orbit, Sparkles, Asterisk } from 'lucide-react'
import { providers, type Provider } from '../../../shared/types.ts'

export const quickProviders = [
  { id: 'lmstudio', name: 'LM Studio', hint: '로컬 · 1234' },
  { id: 'strata', name: providers.strata, hint: '로컬 · 8080' },
  { id: 'openrouter', name: providers.openrouter, hint: '브라우저 승인 · 키' },
  { id: 'google', name: providers.google, hint: 'Gemini API 키' },
  { id: 'vertex', name: providers.vertex, hint: 'Google Cloud' },
] as const
export type QuickProvider = (typeof quickProviders)[number]['id']

const icons = {
  lmstudio: Cpu,
  strata: Layers,
  openrouter: Split,
  vertex: Triangle,
  openai: Orbit,
  google: Sparkles,
  anthropic: Asterisk,
  custom: Cable,
}
export function ProviderMark({ provider }: { provider: Provider }) {
  const Icon = icons[provider]
  return <Icon size={17} className={'pick-mark ' + provider} aria-hidden="true" />
}
