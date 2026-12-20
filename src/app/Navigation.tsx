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
  actors: ['캐릭터', UsersRound],
  gallery: ['이미지', Images],
  personas: ['페르소나', UserRound],
  notes: ['유저노트', NotebookPen],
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
    <nav className="resource-nav" aria-label="주요 메뉴">
      <button
        aria-current={!active ? 'page' : undefined}
        onClick={conversation}
        title={returning ? '채팅으로 돌아가기' : '대화 목록'}
      >
        <MessagesSquare size={16} />
        대화
      </button>
      {Object.entries(resources).map(([route, [name, Icon]]) => (
        <button
          key={route}
          className="resource-link"
          aria-current={page === route ? 'page' : undefined}
          onClick={() => navigate(route)}
        >
          <Icon size={16} />
          {name}
        </button>
      ))}
      <label className={'resource-picker' + (active ? ' current' : '')}>
        <FolderOpen size={16} />
        {active ? resources[page][0] : '보관함'}
        <ChevronDown size={14} />
        <select
          aria-label="보관함"
          value={active ? page : ''}
          onChange={(event) => navigate(event.currentTarget.value)}
        >
          <option disabled value="">
            보관함
          </option>
          {Object.entries(resources).map(([route, [name]]) => (
            <option key={route} value={route}>
              {name}
            </option>
          ))}
        </select>
      </label>
    </nav>
  )
}
