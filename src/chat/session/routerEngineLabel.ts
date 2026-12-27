import type { RouterSearchEngine } from '../../../shared/models/searchChat.ts'
import { t } from '../../i18n/index.ts'

const names = {
  exa: 'Exa',
  firecrawl: 'Firecrawl',
  parallel: 'Parallel',
  perplexity: 'Perplexity',
}

export function routerEngineLabel(engine: RouterSearchEngine): string {
  if (engine === 'auto') return t('session.search.routerAuto')
  if (engine === 'native') return t('session.search.routerNative')
  return names[engine]
}
