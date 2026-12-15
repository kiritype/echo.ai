export const routerSettings = ['provider', 'minimal', 'low', 'off'] as const
export type RouterReasoning = (typeof routerSettings)[number]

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

type Capabilities = { mandatory?: boolean; supported_efforts?: string[] | null }

export function routerOptions(model: string, capabilities?: Capabilities): RouterReasoning[] {
  const options: RouterReasoning[] = ['provider']
  if (capabilities) {
    const efforts = capabilities.supported_efforts
    for (const level of ['minimal', 'low'] as const) {
      if (efforts === null || (Array.isArray(efforts) && efforts.includes(level))) options.push(level)
    }
    if (capabilities.mandatory === false) options.push('off')
  } else {
    const fallback = defaultRouterReasoning(model)
    if (fallback !== 'provider') options.push(fallback)
    if (fallback === 'minimal') options.push('low')
  }
  return options
}

export function routerParameters(model: string, setting = defaultRouterReasoning(model)) {
  if (setting === 'provider') return {}
  if (setting === 'off') return { reasoning: { enabled: false } }
  return { reasoning: { effort: setting } }
}
