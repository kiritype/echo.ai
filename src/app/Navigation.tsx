import { t } from '../i18n/index.ts'
import {
  ChevronDown,
  FolderOpen,
  Images,
  MessagesSquare,
  NotebookPen,
  UserRound,
  UsersRound,
} from 'lucide-react'
import { isSettingsTab } from '../settings/SettingsNavigation.tsx'

const resources = {
  actors: ['common.character', UsersRound],
  gallery: ['common.image', Images],
  personas: ['common.persona', UserRound],
  notes: ['common.userNotes', NotebookPen],
} as const

export function isResource(page: string): page is keyof typeof resources {
  return Object.hasOwn(resources, page)
}

// Old settings bookmarks still reach their destination. Dialogs have no page of their own.
export function resolveHash(hash: string) {
  const path = hash.slice(1) || 'home'
  const [page, tab] = path.split('/')
  if (page !== 'settings') return { path }
  if (isResource(tab)) return { path: tab }
  if (tab === 'jobs' || tab === 'preview') return { path: 'home', dialog: tab }
  return { path: isSettingsTab(tab) ? path : 'settings/models' }
}

type Props = {
  page: string
  navigate: (page: string) => void
  conversation: () => void
  returning: boolean
}

export function Navigation({ page, navigate, conversation, returning }: Props) {
  const active = isResource(page)
  return (
    <nav className="resource-nav" aria-label={t('navigation.mainNavigation')}>
      <button
        aria-current={!active ? 'page' : undefined}
        onClick={conversation}
        title={returning ? t('navigation.backToChat') : t('navigation.chatList')}
      >
        <MessagesSquare size={16} />
        {t('common.chat')}
      </button>
      {Object.entries(resources).map(([route, [name, Icon]]) => (
        <button
          key={route}
          className="resource-link"
          aria-current={page === route ? 'page' : undefined}
          onClick={() => navigate(route)}
        >
          <Icon size={16} />
          {t(name)}
        </button>
      ))}
      <label className={'resource-picker' + (active ? ' current' : '')}>
        <FolderOpen size={16} />
        {active ? t(resources[page][0]) : t('navigation.vault')}
        <ChevronDown size={14} />
        <select
          aria-label={t('navigation.vault')}
          value={active ? page : ''}
          onChange={(event) => navigate(event.currentTarget.value)}
        >
          <option disabled value="">
            {t('navigation.vault')}
          </option>
          {Object.entries(resources).map(([route, [name]]) => (
            <option key={route} value={route}>
              {t(name)}
            </option>
          ))}
        </select>
      </label>
    </nav>
  )
}
