import { t, locale } from '../i18n/index.ts'
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { labEnabled } from '../../labs/registry.ts'
import { Portrait } from '../shared/ui/Portrait.tsx'
import { RouteLink } from '../shared/ui/RouteLink.tsx'
import { displayNames } from '../shared/ui/CharacterLabel.tsx'
import {
  Bookmark,
  Check,
  ChevronUp,
  ChevronDown,
  Download,
  MessageCirclePlus,
  Pencil,
  Plus,
  Trash2,
  Upload,
  MessagesSquare,
  Info,
  Search,
  RefreshCw,
  BookOpen,
  GitBranch,
} from 'lucide-react'
import type { Bot, Card, CardSummary, Catalog as State, RoomInfo } from '../../shared/types.ts'
import { running, jobLabel, type Job } from '../../shared/jobs.ts'
import { libraryView, type LibraryTab } from './libraryView.ts'
import type { QuickProvider } from '../settings/models/ProviderMark.tsx'
import { FirstSetup } from '../settings/models/FirstSetup.tsx'
import { blank, visibleCharacters } from '../shared/works.ts'

export function Recent({
  room,
  bot,
  select,
  current,
  job,
}: {
  room: RoomInfo
  bot: CardSummary
  select: () => void
  current?: boolean
  job?: Job
}) {
  return (
    <RouteLink
      className="recent"
      to={'chat/' + room.id}
      title={room.title + ' · ' + bot.title + ' · ' + new Date(room.updated).toLocaleString(locale())}
      activate={select}
      aria-current={current ? 'page' : undefined}
    >
      <Portrait bot={bot} />
      <span>
        <b>{room.title}</b>
        <small className="room-byline">
          <span>{bot.title}</span>
          <time dateTime={new Date(room.updated).toISOString()}>{when(room.updated)}</time>
        </small>
        <small>{room.last || t('library.newConversation')}</small>
        {(current || running(job) || room.unreadVersion) && (
          <span className="room-flags">
            {current && <span className="job-state">{t('nav.current')}</span>}
            {job && running(job) && <span className="job-state">{t(jobLabel(job))}</span>}
            {room.unreadVersion && <span className="unread-answer">{t('nav.unread')}</span>}
          </span>
        )}
      </span>
    </RouteLink>
  )
}
type Props = {
  refresh?: () => void
  library: State
  group: string
  select: (id: string) => void
  stars: boolean
  studio: boolean
  jobs: Job[]
  connect: (provider: QuickProvider) => void
  saveSettings: (settings: State['settings'], baseRevision?: string) => Promise<void>
  example: () => void
  tab: LibraryTab
  switchTab: (tab: LibraryTab) => void
  position: RefObject<Record<LibraryTab, number>>
  toggleStars: () => void
  query: string
  edit: (bot: Bot | CardSummary) => void
  show: (bot: CardSummary) => void
  start: (bot: CardSummary) => void
  chat: (id: string) => void
  favorite: (bot: CardSummary) => void
  remove: (what: 'rooms' | 'bots', id: string) => void
  importWork: () => void
}
function shortDescription(text: string) {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^(.{120}).+$/u, '$1…')
}

function when(time: number) {
  const date = new Date(time)
  if (date.toDateString() === new Date().toDateString())
    return date.toLocaleTimeString(locale(), {
      hour: '2-digit',
      minute: '2-digit',
    })
  return date.toLocaleDateString(locale(), {
    month: 'long',
    day: 'numeric',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  })
}
function branchLabel(room: RoomInfo) {
  const point = room.branchPoint
  if (!point) return t('library.branchMessageNumber', room.parentPosition)
  if (point.turn === 0) return t('library.branchOpening')
  return point.ordinal && point.total
    ? t('library.branchVersion', point.turn, point.ordinal, point.total)
    : t('library.branchTurn', point.turn)
}

function SessionRow({
  room,
  bot,
  job,
  chat,
  remove,
}: Pick<Props, 'chat' | 'remove'> & { room: RoomInfo; bot: CardSummary; job?: Job }) {
  const last = room.last || t('library.newConversation')
  return (
    <div className="conversation">
      <RouteLink
        className="open-room"
        to={'chat/' + room.id}
        activate={() => chat(room.id)}
        title={room.title + ' · ' + bot.title}
      >
        <Portrait bot={bot} />
        <span className="room-content">
          <b>{room.title}</b>
          <span className="room-byline">
            <span>{bot.title}</span>
            <time dateTime={new Date(room.updated).toISOString()}>{when(room.updated)}</time>
          </span>
          <span className="room-last">{last}</span>
          {room.parentPosition != null && (
            <span className="branch-mark">
              <GitBranch size={12} />
              {branchLabel(room)}
            </span>
          )}
          {room.unreadVersion && <span className="unread-answer">{t('nav.unread')}</span>}
          {job &&
            (running(job) || job.issue || (!room.unreadVersion && Date.now() - (job.ended ?? 0) < 60000)) && (
              <span className="job-state">{t(jobLabel(job))}</span>
            )}
        </span>
      </RouteLink>
      <button
        className="icon"
        title={t('library.deleteRoom')}
        aria-label={room.title + t('library.deleteNamedRoomSuffix')}
        disabled={running(job)}
        onClick={() => remove('rooms', room.id)}
      >
        <Trash2 size={15} />
      </button>
    </div>
  )
}

function WorkCard({
  bot,
  count,
  selected,
  choose,
  edit,
  show,
  start,
  favorite,
}: Pick<Props, 'edit' | 'show' | 'start' | 'favorite'> & {
  bot: CardSummary
  count: number
  selected: boolean
  choose: () => void
}) {
  return (
    <article className="work-card" aria-label={bot.title}>
      <button
        className="work-cover"
        title={bot.title + t('library.viewSessionsSuffix')}
        aria-label={bot.title + t('library.viewSessionsLabelSuffix')}
        aria-pressed={selected}
        onClick={choose}
      >
        <Portrait bot={bot} />
        <span className="work-summary">
          <b>{bot.title}</b>
          <small>
            {!!bot.tags.length && <span>{bot.tags.join(' · ')}</span>}
            {t('library.sessionCount', count)}
          </small>
        </span>
      </button>
      <button
        className="icon work-bookmark"
        title={t('common.favorite')}
        aria-label={bot.title + t('library.favoriteSuffix')}
        aria-pressed={bot.favorite}
        onClick={() => favorite(bot)}
      >
        <Bookmark size={16} fill={bot.favorite ? 'currentColor' : 'none'} />
      </button>
      <button
        className="icon work-info"
        title={t('library.storyInfo')}
        aria-label={bot.title + t('library.storyInfoSuffix')}
        onClick={() => show(bot)}
      >
        <Info size={16} />
      </button>
      <div className="work-buttons">
        <button onClick={() => start(bot)}>
          <MessageCirclePlus size={16} />
          {t('chat.newChat')}
        </button>
        <RouteLink to={'edit/' + bot.id} activate={() => edit(bot)} title={t('library.editStory')}>
          <Pencil size={15} />
          {t('common.edit')}
        </RouteLink>
      </div>
    </article>
  )
}

export function Library({
  refresh,
  library,
  query,
  edit,
  show,
  chat,
  favorite,
  remove,
  importWork,
  group,
  select,
  stars,
  toggleStars,
  studio,
  start,
  jobs,
  connect,
  saveSettings,
  example,
  tab,
  switchTab,
  position,
}: Props) {
  const { bots } = library
  const needle = query.trim()
  const { works, sessions, counts, selected, byId } = useMemo(
    () => libraryView(library, { query, group, stars, studio }),
    [library, query, group, stars, studio],
  )
  const status = new Map(jobs.map((j) => [j.roomId, j]))
  const gallery = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const previous = useRef({ query, stars, group })
  useLayoutEffect(() => {
    const before = previous.current
    const searchChanged = before.query !== query || before.stars !== stars
    if (searchChanged) position.current.works = 0
    if (searchChanged || before.group !== group) position.current.rooms = 0
    previous.current = { query, stars, group }
    if (gallery.current) gallery.current.scrollTop = position.current.works
    if (list.current) list.current.scrollTop = position.current.rooms
  }, [query, stars, group, tab, position])

  return (
    <div className="desk" data-tab={tab}>
      <div className="desk-heading row">
        <h2>
          {t('library.myStories')} <small>{works.length}</small>
        </h2>
        <div className="library-tabs" role="group" aria-label={t('library.storiesAndSessions')}>
          <button aria-pressed={tab === 'works'} onClick={() => switchTab('works')}>
            {t('library.story')} <span>{works.length}</span>
          </button>
          <button aria-pressed={tab === 'rooms'} onClick={() => switchTab('rooms')}>
            {t('library.session')} <span>{sessions.length}</span>
          </button>
        </div>
        <div className="spacer" />
        {refresh && (
          <button
            className="icon"
            title={t('library.refreshChatList')}
            aria-label={t('library.refreshChatList')}
            onClick={refresh}
          >
            <RefreshCw size={16} />
          </button>
        )}
        <button
          className="secondary favorite-switch"
          title={t('common.favorite')}
          aria-label={t('common.favorite')}
          aria-pressed={stars}
          onClick={toggleStars}
        >
          <Bookmark size={16} fill={stars ? 'currentColor' : 'none'} />
          <span>{t('common.favorite')}</span>
        </button>
        <button
          className="secondary"
          title={t('library.importStory')}
          aria-label={t('library.importStory')}
          onClick={importWork}
        >
          <Upload size={16} />
          <span>{t('library.importStory')}</span>
        </button>
        <button
          className="primary"
          title={t('library.createStory')}
          aria-label={t('library.createStory')}
          onClick={() => edit(blank())}
        >
          <Plus size={18} />
          <span>{t('library.createStory')}</span>
        </button>
      </div>
      <section className="session-shelf" aria-label={t('library.sessions')}>
        <div className="session-heading row">
          <h2 title={selected?.title}>
            {selected?.title || (needle ? t('library.matchingSessions') : t('library.recentSessions'))}
          </h2>
          <small>{sessions.length}</small>
          {selected && <button onClick={() => select('')}>{t('common.viewAll')}</button>}
        </div>
        <div
          className="conversation-list"
          ref={list}
          onScroll={(e) => {
            position.current.rooms = e.currentTarget.scrollTop
          }}
        >
          {sessions.map((r) => (
            <SessionRow
              key={r.id}
              room={r}
              bot={byId.get(r.botId)!}
              job={status.get(r.id)}
              chat={chat}
              remove={remove}
            />
          ))}
          {!sessions.length && (
            <div className="session-empty stack">
              <MessagesSquare size={24} />
              <span>{needle ? t('library.noMatchingSessions') : t('library.noSessions')}</span>
              {selected ? (
                <button className="secondary" onClick={() => start(selected)}>
                  <MessageCirclePlus size={16} />
                  {t('chat.newChat')}
                </button>
              ) : (
                <button className="secondary return-works" onClick={() => switchTab('works')}>
                  {t('library.viewStory')}
                </button>
              )}
            </div>
          )}
        </div>
      </section>
      <section
        className="work-browser"
        aria-label={t('library.storyList')}
        ref={gallery}
        onScroll={(e) => {
          position.current.works = e.currentTarget.scrollTop
        }}
      >
        {!needle && !stars && typeof window !== 'undefined' && (
          <FirstSetup {...{ library, saveSettings, connect, example }} />
        )}
        {works.length ? (
          <div className="work-grid">
            {works.map((b) => (
              <WorkCard
                key={b.id}
                bot={b}
                count={counts.get(b.id) || 0}
                selected={selected?.id === b.id}
                choose={() => {
                  select(tab === 'rooms' && group === b.id ? '' : b.id)
                  switchTab('rooms')
                }}
                edit={edit}
                show={show}
                start={start}
                favorite={favorite}
              />
            ))}
          </div>
        ) : (
          <div className="desk-empty stack">
            {needle ? <Search size={30} /> : <BookOpen size={30} />}
            <h3>
              {needle
                ? t('library.noMatchingStories')
                : stars
                  ? t('library.noFavorites')
                  : t('library.firstStoryHint')}
            </h3>
            {!bots.length && !needle && !stars && (
              <>
                <div className="row">
                  <button className="primary" onClick={() => edit(blank())}>
                    <Plus size={16} />
                    {t('library.createStory')}
                  </button>
                  <button className="secondary" onClick={importWork}>
                    <Upload size={16} />
                    {t('library.importStory')}
                  </button>
                </div>
                <button className="example-work" onClick={example}>
                  {t('library.addSampleStory')}
                </button>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

export function Details({
  bot,
  library,
  start,
  chat,
  edit,
  favorite,
  remove,
  exportWork,
}: Pick<Props, 'library' | 'start' | 'chat' | 'edit' | 'favorite' | 'remove'> & {
  bot: Card
  exportWork: () => void
}) {
  const rooms = library.rooms.filter((r) => r.botId === bot.id)
  const cast = visibleCharacters(bot)
  const labels = displayNames(bot.characters, labEnabled(library.settings, 'namesakes'))
  const previewCount = 4
  const [showCast, setShowCast] = useState(false)
  const [showIntro, setShowIntro] = useState(false)
  const intro = shortDescription(bot.description)
  return (
    <div className="stack detail">
      <Portrait bot={bot} />
      <div className="stack detail-body">
        <div className="row">
          <button className="primary" onClick={() => start(bot)}>
            <MessageCirclePlus size={17} />
            {t('chat.newChat')}
          </button>
          <RouteLink className="secondary" to={'edit/' + bot.id} activate={() => edit(bot)}>
            <Pencil size={16} />
            {t('common.edit')}
          </RouteLink>
          <button
            className="secondary"
            title={t('common.favorite')}
            aria-pressed={bot.favorite}
            onClick={() => favorite(bot)}
          >
            {bot.favorite ? <Check size={16} /> : <Bookmark size={16} />}
          </button>
        </div>
        {intro && (
          <div className="detail-intro">
            {intro !== bot.description.trim() && (
              <div className="row">
                <b>{t('library.description')}</b>
                <span className="spacer" />
                <button
                  className="detail-toggle"
                  aria-expanded={showIntro}
                  onClick={() => setShowIntro(!showIntro)}
                >
                  {showIntro ? t('common.collapse') : t('library.expandDescription')}
                  {showIntro ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
              </div>
            )}
            <p>{showIntro ? bot.description.trim() : intro}</p>
          </div>
        )}
        {bot.tags.length > 0 && (
          <div className="hash">
            {bot.tags.map((t) => (
              <span key={t}>#{t}</span>
            ))}
          </div>
        )}
      </div>
      <div className="detail-management row">
        <button className="secondary" onClick={exportWork}>
          <Download size={16} />
          {t('library.exportStory')}
        </button>
        <button className="secondary" disabled={!!rooms.length} onClick={() => remove('bots', bot.id)}>
          <Trash2 size={16} />
          {t('library.deleteStory')}
        </button>
        {!!rooms.length && <small>{t('library.cannotDeleteWithSessions')}</small>}
      </div>
      {cast.length > 0 && (
        <section className="detail-cast" aria-label={t('library.cast')}>
          <div className="row">
            <b>{t('library.cast')}</b>
            <small>{t('common.peopleCount', cast.length)}</small>
            <span className="spacer" />
            {cast.length > previewCount && (
              <button
                className="detail-toggle"
                aria-expanded={showCast}
                onClick={() => setShowCast(!showCast)}
              >
                {showCast ? t('common.collapse') : t('common.viewAll')}
                {showCast ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            )}
          </div>
          <ul>
            {(showCast ? cast : cast.slice(0, previewCount)).map((c) => (
              <li key={c.id}>
                {c.avatar ? (
                  <img className="portrait" src={c.avatar} alt="" loading="lazy" decoding="async" />
                ) : (
                  <span className="portrait" aria-hidden="true">
                    {Array.from(c.name)[0]}
                  </span>
                )}
                <span>{labels.get(c.id)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {rooms.length > 0 && (
        <>
          <b>{t('library.continueChat')}</b>
          {rooms.map((room) => (
            <Recent bot={bot} key={room.id} room={room} select={() => chat(room.id)} />
          ))}
        </>
      )}
    </div>
  )
}
