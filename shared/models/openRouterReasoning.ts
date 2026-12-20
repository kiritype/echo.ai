import type { Settings } from '../types.ts'

const efforts = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export const routerSettings = ['provider', ...efforts, 'off'] as const
export type RouterReasoning = (typeof routerSettings)[number]

export function routerBudgetIssue(settings: Pick<Settings, 'chat' | 'memory' | 'separate'>) {
  for (const role of ['chat', 'memory'] as const) {
    if (role === 'memory' && !settings.separate) continue
    const { provider, routerReasoning: budget, maxTokens } = settings[role]
    if (provider !== 'openrouter' || typeof budget !== 'number') continue
    if (Number.isSafeInteger(budget) && budget > 0 && budget < maxTokens) continue
    const label = role === 'chat' ? '대화' : '기억·관계'
    return {
      role,
      message: `세부 설정에서 ${label} 모델의 추론 예산을 1토큰 이상, 총 출력 한도 미만으로 지정하세요.`,
    }
  }
}

// Existing rooms and quick switches can run without fetching a catalog. Restrict
// the overrides to the exact free routes whose defaults consume the reply budget.
export function defaultRouterReasoning(model: string): RouterReasoning {
  switch (model.trim()) {
    case 'meta/muse-ember-1.1:free':
      return 'minimal'
    case 'z-ai/glm-5.3:free':
      return 'low'
    case 'nvidia/nemotron-3.5-super-vl:free':
      return 'off'
    default:
      return 'provider'
  }
}

type Capabilities = {
  mandatory?: boolean
  supported_efforts?: string[] | null
  supports_max_tokens?: boolean
}

export function routerOptions(model: string, capabilities?: Capabilities): RouterReasoning[] {
  const options: RouterReasoning[] = ['provider']
  if (capabilities) {
    const supported = capabilities.supported_efforts
    for (const level of efforts) {
      if (supported === null || (Array.isArray(supported) && supported.includes(level))) options.push(level)
    }
    if (capabilities.mandatory === false) options.push('off')
  } else if (model.trim() === 'google/gemini-4-carbon') {
    // Use the published levels until we have this connection's model listing.
    options.push('low', 'medium', 'high')
  } else {
    const fallback = defaultRouterReasoning(model)
    if (fallback !== 'provider') options.push(fallback)
    if (fallback === 'minimal') options.push('low')
  }
  return options
}

export function routerParameters(
  model: string,
  setting: RouterReasoning | number = defaultRouterReasoning(model),
) {
  if (typeof setting === 'number') return { reasoning: { max_tokens: setting } }
  if (setting === 'provider') return {}
  if (setting === 'off') return { reasoning: { enabled: false } }
  return { reasoning: { effort: setting } }
}
