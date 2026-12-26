import { t, locale } from '../../i18n/index.ts'
import type { Catalog, ModelConnection, ModelOption, Settings } from '../../../shared/types.ts'
import type { SecurityStatus } from '../../../shared/securityTypes.ts'
import { costDisplay } from '../../../shared/models/costDisplay.ts'
import { cacheModels, costUsd, modelInfo, usd } from '../../../shared/models/modelCatalog.ts'
import { switchAssignment } from '../../../shared/models/modelChoices.ts'
import {
  assign,
  consentScope,
  type ConnectedSettings,
  type Role,
} from '../../../shared/models/modelRoutes.ts'

export type Service = 'google' | 'openrouter'
export type Selection = Record<Role, string>
export const exampleTokens = {
  chat: { input: 20_000, output: 5_000 },
  memory: { input: 6_617, output: 941 },
}

export function offerTutorial(
  { settings, defaults, rooms }: Catalog,
  security: Pick<SecurityStatus, 'state' | 'remote' | 'demo'>,
  dismissed: boolean,
) {
  return (
    security.state === 'ready' &&
    !security.remote &&
    !security.demo &&
    !dismissed &&
    !rooms.length &&
    !settings.connections?.length &&
    [settings.chat, settings.memory].every(
      (m) => !m.model && !m.apiKey && m.provider === 'lmstudio' && m.baseUrl === defaults.lmstudio,
    )
  )
}

// Only rank models returned by this connection. A featured name is never a source of prices or availability.
const featured = new Map([
  ['gemini-3.8-flash', 'Gemini 3.8 Flash'],
  ['gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite'],
  ['gemini-4-hydrogen', 'Gemini 4 Hydrogen'],
  ['gemini-4-neon', 'Gemini 4 Neon'],
  ['gemini-4-carbon', 'Gemini 4 Carbon'],
  ['openai/gpt-6.3-astra', 'OpenAI · GPT-6.3 Astra'],
  ['openai/gpt-6.2-sol', 'OpenAI · GPT-6.2 Sol'],
  ['openai/gpt-6-luna', 'OpenAI · GPT-6 Luna'],
  ['anthropic/claude-opus-5.6', 'Anthropic · Claude Opus 5.6'],
  ['anthropic/claude-sonnet-5.6', 'Anthropic · Claude Sonnet 5.6'],
  ['anthropic/claude-haiku-5.5', 'Anthropic · Claude Haiku 5.5'],
  ['google/gemini-4-carbon', 'Google · Gemini 4 Carbon'],
  ['google/gemini-4-neon', 'Google · Gemini 4 Neon'],
  ['google/gemini-3.8-flash', 'Google · Gemini 3.8 Flash'],
  ['google/gemini-3.7-flash', 'Google · Gemini 3.7 Flash'],
])
const order = Array.from(featured.keys())

export function tutorialOptions(options: ModelOption[]) {
  const available = options.filter(
    ({ id }) =>
      id.length <= 200 &&
      id.trim() &&
      id === id.trim() &&
      !id.endsWith(':batch') &&
      id !== 'gemini-3.7-flash',
  )
  const rank = (id: string) => (featured.has(id) ? order.indexOf(id) : order.length)
  return available.sort((a, b) => rank(a.id) - rank(b.id))
}

export function initialModels(provider: Service, options: ModelOption[]): Selection {
  const ids = new Set(options.map((o) => o.id))
  const first = (...choices: string[]) => choices.find((id) => ids.has(id)) ?? ''
  return provider === 'google'
    ? {
        chat: first('gemini-4-carbon', 'gemini-4-neon', 'gemini-3.8-flash'),
        memory: first('gemini-3.8-flash', 'gemini-3.5-flash-lite'),
      }
    : {
        chat: first('anthropic/claude-sonnet-5.6', 'google/gemini-4-carbon', 'openai/gpt-6.3-astra'),
        memory: first('anthropic/claude-haiku-5.5', 'google/gemini-3.8-flash', 'openai/gpt-6-luna'),
      }
}

export function tutorialDraft(saved: ConnectedSettings, connection: ModelConnection, selection: Selection) {
  const existing = saved.connections.find((c) => c.id === connection.id)
  const connections = existing
    ? saved.connections.map((c) => (c.id === connection.id ? connection : c))
    : [...saved.connections, connection]
  const slot = (role: Role) => ({ ...assign(saved[role], connection), apiKey: '', model: selection[role] })
  return {
    ...saved,
    connections,
    chat: slot('chat'),
    memory: slot('memory'),
    separate: true,
    externalConsent: undefined,
  }
}

export function tutorialPayload(
  saved: ConnectedSettings,
  draft: ConnectedSettings,
  options: ModelOption[],
  approval: string,
): ConnectedSettings {
  const { chat, memory } = draft
  const id = chat.connectionId
  if (
    !id ||
    memory.connectionId !== id ||
    ![chat, memory].every((m) => options.some((o) => o.id === m.model))
  )
    throw Error(t('setup.validation.selectBothModels'))
  if (!approval || approval !== consentScope(draft)) throw Error(t('setup.validation.consentRequired'))
  const modelCatalog = cacheModels(draft, { [id]: { options } })
  const assigned = switchAssignment(
    { ...saved, connections: draft.connections, modelCatalog },
    { chat, memory, separate: true },
  )
  return { ...assigned, externalConsent: approval }
}

export function tutorialQuote(draft: Settings, option: ModelOption) {
  const info = modelInfo(draft, { ...draft.chat, model: option.id }, option)
  return {
    id: option.id,
    label: featured.get(option.id) ?? (option.name || option.id),
    rates: info.rates,
    structured: option.structured,
    chat: costUsd(info.rates, exampleTokens.chat),
    memory: costUsd(info.rates, exampleTokens.memory),
    fetched: !info.flex?.standard && !!option.info?.rates,
    checkedAt: info.flex?.standard ? info.flex.checkedAt : info.checkedAt,
  }
}

export function tutorialPrices(display: Settings['costDisplay'], dollars: boolean) {
  const won = new Intl.NumberFormat(locale(), { maximumFractionDigits: 2, minimumFractionDigits: 2 })
  const token = new Intl.NumberFormat(locale(), { maximumFractionDigits: 10 })
  const { settings, basis } = costDisplay(
    { ...costDisplay(display, t, locale()).settings, currency: 'KRW' },
    t,
    locale(),
  )
  const rate = settings.exchangeRate * (1 + settings.extraPercent / 100)
  function format(value?: number, perToken = false) {
    if (value === undefined || !Number.isFinite(value)) return t('common.unknown')
    if (dollars) return usd(value, t)
    const amount = (value * rate) / (perToken ? 1_000_000 : 1)
    if (amount === 0) return t('usage.zeroWon')
    if (perToken)
      return amount < 1e-10
        ? t('setup.pricing.belowTokenPrecision')
        : t('setup.pricing.wonAmount', token.format(amount))
    return amount < 0.01
      ? t('setup.pricing.belowDisplayPrecision')
      : t('setup.pricing.wonAmount', won.format(amount))
  }
  return { format, basis: dollars ? t('usage.usdBase') : basis }
}
