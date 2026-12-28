import { t } from '../i18n/index.ts'
import { RouteLink } from '../shared/ui/RouteLink.tsx'
import { readDevicePreference, saveDevicePreference } from '../shared/devicePreferences.ts'
import {
  ArrowLeftRight,
  BookOpen,
  Cable,
  Coins,
  FlaskConical,
  MonitorCog,
  ShieldCheck,
  SlidersHorizontal,
  TextQuote,
} from 'lucide-react'

export const tabs = {
  get models() {
    return [t('settings.navigation.models'), SlidersHorizontal] as const
  },
  get connections() {
    return [t('globalSettings.connections'), Cable] as const
  },
  get costs() {
    return [t('settings.cost.title'), Coins] as const
  },
  get prompts() {
    return [t('settings.navigation.prompts'), TextQuote] as const
  },
  get memory() {
    return [t('globalSettings.memory'), BookOpen] as const
  },
  get program() {
    return [t('program.title'), MonitorCog] as const
  },
  get security() {
    return [t('settings.navigation.security'), ShieldCheck] as const
  },
  get labs() {
    return [t('session.general.labs'), FlaskConical] as const
  },
  get transfer() {
    return [t('globalSettings.transfer'), ArrowLeftRight] as const
  },
} as const
const sections = () =>
  [
    [t('globalSettings.defaults'), ['models']],
    [t('globalSettings.shared'), ['connections', 'costs', 'prompts', 'memory']],
    [t('settings.navigation.appGroup'), ['program', 'security', 'labs', 'transfer']],
  ] as const

export type SettingsTab = keyof typeof tabs
export type SettingsLocation = SettingsTab | 'list'

export function isSettingsTab(id: string): id is SettingsTab {
  return Object.hasOwn(tabs, id)
}

// Remember only section IDs and scroll offsets. Provider shortcuts and field targets stay in explicit links.
const preference = 'echo-global-settings-section'

export function settingsLanding(): SettingsLocation {
  const recent = readDevicePreference(preference)
  if (recent && isSettingsTab(recent)) return recent
  return typeof window !== 'undefined' && window.matchMedia?.('(max-width: 880px)').matches
    ? 'list'
    : 'models'
}

export function rememberSettingsTab(tab: SettingsTab) {
  saveDevicePreference(preference, tab)
}

export function settingsScroll(tab: SettingsTab) {
  const offset = Number(readDevicePreference(preference + '-scroll-' + tab))
  return Number.isFinite(offset) && offset > 0 ? offset : 0
}

export function rememberSettingsScroll(tab: SettingsTab, offset: number) {
  saveDevicePreference(preference + '-scroll-' + tab, String(Math.round(offset)))
}

export function SettingsNavigation({
  tab,
  go,
  busy,
  demo,
  remote,
}: {
  tab: SettingsLocation
  go: (tab: SettingsTab) => void
  busy: boolean
  demo: boolean
  remote?: boolean
}) {
  const unavailable = (id: SettingsTab) => demo && id === 'security'
  const visible = (id: SettingsTab) => !remote || id !== 'security'
  return (
    <nav className="ai-rail" aria-label={t('globalSettings.list')}>
      {sections().map(([group, items]) => (
        <div key={group} role="group" aria-label={group}>
          <small>{group}</small>
          {items.filter(visible).map((id) => {
            const [label, Icon] = tabs[id]
            const current = id === tab ? 'page' : undefined
            const content = (
              <>
                <Icon size={17} />
                {label}
              </>
            )
            return busy || unavailable(id) ? (
              <button key={id} type="button" disabled aria-current={current}>
                {content}
              </button>
            ) : (
              <RouteLink key={id} to={'settings/' + id} aria-current={current} activate={() => go(id)}>
                {content}
              </RouteLink>
            )
          })}
        </div>
      ))}
    </nav>
  )
}
