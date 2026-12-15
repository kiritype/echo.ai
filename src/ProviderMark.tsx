import { Cable, Cpu, Layers, Split, Triangle, Orbit, Sparkles, Asterisk } from 'lucide-react'
import type { Provider } from '../shared.ts'
import './model-picker.css'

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
