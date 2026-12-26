import { t } from '../i18n/index.ts'
import { Cable, FlaskConical, MonitorCog, ShieldCheck, SlidersHorizontal, TextQuote } from 'lucide-react'

export const tabs = {
  get models() {
    return [t('settings.navigation.models'), SlidersHorizontal] as const
  },
  get connections() {
    return [t('settings.navigation.connections'), Cable] as const
  },
  get prompts() {
    return [t('settings.navigation.prompts'), TextQuote] as const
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
} as const
const sections = () =>
  [
    [t('settings.navigation.aiGroup'), ['models', 'connections', 'prompts']],
    [t('settings.navigation.appGroup'), ['program', 'security', 'labs']],
  ] as const

export type SettingsTab = keyof typeof tabs

export function isSettingsTab(id: string): id is SettingsTab {
  return Object.hasOwn(tabs, id)
}

export function SettingsNavigation({
  tab,
  go,
  busy,
  demo,
  remote,
}: {
  tab: SettingsTab
  go: (tab: SettingsTab) => void
  busy: boolean
  demo: boolean
  remote?: boolean
}) {
  const unavailable = (id: SettingsTab) => demo && id === 'security'
  const visible = (id: SettingsTab) => !remote || id !== 'security'
  return (
    <nav className="ai-rail" aria-label={t('navigation.settings')}>
      {sections().map(([group, items]) => (
        <div key={group} role="group" aria-label={group}>
          <small>{group}</small>
          {items.filter(visible).map((id) => {
            const [label, Icon] = tabs[id]
            return (
              <button
                key={id}
                type="button"
                disabled={busy || unavailable(id)}
                aria-current={id === tab ? 'page' : undefined}
                onClick={() => go(id)}
              >
                <Icon size={17} />
                {label}
              </button>
            )
          })}
        </div>
      ))}
      <select
        aria-label={t('settings.navigation.sections')}
        value={tab}
        disabled={busy}
        onChange={(event) => {
          const id = event.currentTarget.value
          if (isSettingsTab(id) && visible(id)) go(id)
        }}
      >
        {sections().map(([group, items]) => (
          <optgroup label={group} key={group}>
            {items.filter(visible).map((id) => (
              <option key={id} value={id} disabled={unavailable(id)}>
                {tabs[id][0]}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </nav>
  )
}
