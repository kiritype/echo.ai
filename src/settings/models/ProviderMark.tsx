import { t } from '../../i18n/index.ts'
import { Cable, Cpu, Layers, Split, Triangle, Orbit, Sparkles, Asterisk } from 'lucide-react'
import { providers, type Provider } from '../../../shared/types.ts'

export function isProvider(id: string): id is Provider {
  return Object.hasOwn(providers, id)
}

export const quickProviders = [
  {
    id: 'lmstudio',
    name: 'LM Studio',
    get hint() {
      return t('connection.quick.lmStudioPort')
    },
  },
  {
    id: 'strata',
    name: providers.strata,
    get hint() {
      return t('connection.quick.strataPort')
    },
  },
  {
    id: 'openrouter',
    name: providers.openrouter,
    get hint() {
      return t('connection.quick.openRouterAuth')
    },
  },
  {
    id: 'google',
    name: providers.google,
    get hint() {
      return t('setup.service.geminiKey')
    },
  },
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
