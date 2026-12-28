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
import { isSettingsTab, settingsLanding } from '../settings/SettingsNavigation.tsx'
import { RouteLink } from '../shared/ui/RouteLink.tsx'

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
  if (!tab) return { path: 'settings/' + settingsLanding() }
  if (tab === 'list') return { path: 'settings/list' }
  if (isResource(tab)) return { path: tab }
  if (tab === 'jobs' || tab === 'preview') return { path: 'home', dialog: tab }
  return { path: isSettingsTab(tab) ? path : 'settings/models' }
}

type Props = {
  page: string
  navigate: (page: string) => void
  conversation: string
  returning: boolean
}

export function Navigation({ page, navigate, conversation, returning }: Props) {
  const active = isResource(page)
  return (
    <nav className="resource-nav" aria-label={t('navigation.mainNavigation')}>
      <RouteLink
        to={conversation}
        aria-current={!active ? 'page' : undefined}
        activate={() => navigate(conversation)}
        title={returning ? t('navigation.backToChat') : t('navigation.chatList')}
      >
        <MessagesSquare size={16} />
        {t('common.chat')}
      </RouteLink>
      {Object.entries(resources).map(([route, [name, Icon]]) => (
        <RouteLink
          key={route}
          to={route}
          className="resource-link"
          aria-current={page === route ? 'page' : undefined}
          activate={() => navigate(route)}
        >
          <Icon size={16} />
          {t(name)}
        </RouteLink>
      ))}
      <button
        className={'resource-picker' + (active ? ' current' : '')}
        popoverTarget="echo-resources"
        aria-label={t('navigation.vault')}
      >
        <FolderOpen size={16} />
        {active ? t(resources[page][0]) : t('navigation.vault')}
        <ChevronDown size={14} />
      </button>
      <div popover="auto" id="echo-resources">
        {Object.entries(resources).map(([route, [name, Icon]]) => (
          <RouteLink
            key={route}
            to={route}
            aria-current={page === route ? 'page' : undefined}
            activate={() => {
              document.getElementById('echo-resources')?.hidePopover()
              navigate(route)
            }}
          >
            <Icon size={16} />
            {t(name)}
          </RouteLink>
        ))}
      </div>
    </nav>
  )
}
