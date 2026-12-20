import { Cable, FlaskConical, MonitorCog, ShieldCheck, SlidersHorizontal, TextQuote } from 'lucide-react'

export const tabs = {
  models: ['모델 배정', SlidersHorizontal],
  connections: ['연결 관리', Cable],
  prompts: ['기본 프롬프트', TextQuote],
  program: ['프로그램 설정', MonitorCog],
  security: ['보안 및 개인정보', ShieldCheck],
  labs: ['실험실', FlaskConical],
} as const
const sections = [
  ['AI 설정', ['models', 'connections', 'prompts']],
  ['앱 설정', ['program', 'security', 'labs']],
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
    <nav className="ai-rail" aria-label="전체 설정">
      {sections.map(([group, items]) => (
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
        aria-label="설정 항목"
        value={tab}
        disabled={busy}
        onChange={(event) => {
          const id = event.currentTarget.value
          if (isSettingsTab(id) && visible(id)) go(id)
        }}
      >
        {sections.map(([group, items]) => (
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
