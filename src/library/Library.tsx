import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { labEnabled } from '../../labs/registry.ts'
import { Portrait } from '../shared/ui/Portrait.tsx'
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
import { quickProviders, type QuickProvider } from '../settings/models/ProviderMark.tsx'
import { blank, visibleCharacters } from '../shared/works.ts'

export function Recent({ room, bot, select }: { room: RoomInfo; bot: CardSummary; select: () => void }) {
  return (
    <button className="recent" title={room.title} onClick={select}>
      <Portrait bot={bot} />
      <span>
        <b>{room.title}</b>
        <small>{room.last || '새로운 대화'}</small>
      </span>
    </button>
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
    return date.toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
    })
  return date.toLocaleDateString('ko-KR', {
    month: 'long',
    day: 'numeric',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  })
}
function SessionRow({
  room,
  bot,
  job,
  chat,
  remove,
}: Pick<Props, 'chat' | 'remove'> & { room: RoomInfo; bot: CardSummary; job?: Job }) {
  const last = room.last || '새로운 대화'
  return (
    <div className="conversation">
      <button className="open-room" onClick={() => chat(room.id)} title={room.title + ' · ' + bot.title}>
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
              분기 당시 {room.parentPosition}번째 메시지
            </span>
          )}
          {job && (running(job) || job.issue || Date.now() - (job.ended ?? 0) < 60000) && (
            <span className="job-state">{jobLabel(job)}</span>
          )}
        </span>
      </button>
      <button
        className="icon"
        title="채팅방 삭제"
        aria-label={room.title + ' 채팅방 삭제'}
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
        title={bot.title + ' · 세션 보기'}
        aria-label={bot.title + ' 세션 보기'}
        aria-pressed={selected}
        onClick={choose}
      >
        <Portrait bot={bot} />
        <span className="work-summary">
          <b>{bot.title}</b>
          <small>
            {!!bot.tags.length && <span>{bot.tags.join(' · ')}</span>}
            세션 {count}개
          </small>
        </span>
      </button>
      <button
        className="icon work-bookmark"
        title="즐겨찾기"
        aria-label={bot.title + ' 즐겨찾기'}
        aria-pressed={bot.favorite}
        onClick={() => favorite(bot)}
      >
        <Bookmark size={16} fill={bot.favorite ? 'currentColor' : 'none'} />
      </button>
      <button
        className="icon work-info"
        title="작품 정보"
        aria-label={bot.title + ' 작품 정보'}
        onClick={() => show(bot)}
      >
        <Info size={16} />
      </button>
      <div className="work-buttons">
        <button onClick={() => start(bot)}>
          <MessageCirclePlus size={16} />새 채팅
        </button>
        <button onClick={() => edit(bot)} title="작품 편집">
          <Pencil size={15} />
          편집
        </button>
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
  example,
  tab,
  switchTab,
  position,
}: Props) {
  const { rooms, bots } = library
  const [dismissed, skip] = useState(
    () => typeof window !== 'undefined' && localStorage.getItem('echo-start') === 'skip',
  )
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
          내 작품 <small>{works.length}</small>
        </h2>
        <div className="library-tabs" role="group" aria-label="작품과 세션">
          <button aria-pressed={tab === 'works'} onClick={() => switchTab('works')}>
            작품 <span>{works.length}</span>
          </button>
          <button aria-pressed={tab === 'rooms'} onClick={() => switchTab('rooms')}>
            세션 <span>{sessions.length}</span>
          </button>
        </div>
        <div className="spacer" />
        {refresh && (
          <button
            className="icon"
            title="대화 목록 새로고침"
            aria-label="대화 목록 새로고침"
            onClick={refresh}
          >
            <RefreshCw size={16} />
          </button>
        )}
        <button
          className="secondary favorite-switch"
          title="즐겨찾기"
          aria-label="즐겨찾기"
          aria-pressed={stars}
          onClick={toggleStars}
        >
          <Bookmark size={16} fill={stars ? 'currentColor' : 'none'} />
          <span>즐겨찾기</span>
        </button>
        <button className="secondary" title="작품 가져오기" aria-label="작품 가져오기" onClick={importWork}>
          <Upload size={16} />
          <span>작품 가져오기</span>
        </button>
        <button
          className="primary"
          title="작품 만들기"
          aria-label="작품 만들기"
          onClick={() => edit(blank())}
        >
          <Plus size={18} />
          <span>작품 만들기</span>
        </button>
      </div>
      <section className="session-shelf" aria-label="세션 목록">
        <div className="session-heading row">
          <h2 title={selected?.title}>{selected?.title || (needle ? '검색한 세션' : '최근 세션')}</h2>
          <small>{sessions.length}</small>
          {selected && <button onClick={() => select('')}>전체 보기</button>}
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
              <span>{needle ? '일치하는 세션이 없습니다.' : '아직 세션이 없습니다.'}</span>
              {selected ? (
                <button className="secondary" onClick={() => start(selected)}>
                  <MessageCirclePlus size={16} />새 채팅
                </button>
              ) : (
                <button className="secondary return-works" onClick={() => switchTab('works')}>
                  작품 보기
                </button>
              )}
            </div>
          )}
        </div>
      </section>
      <section
        className="work-browser"
        aria-label="작품 목록"
        ref={gallery}
        onScroll={(e) => {
          position.current.works = e.currentTarget.scrollTop
        }}
      >
        {!dismissed && !library.settings.chat.model && !rooms.length && !needle && !stars && (
          <div className="welcome-panel stack">
            <h3>대화를 어디서 생성할까요?</h3>
            <p className="hint">
              내 PC에서는 LM Studio나 Strata를 실행하세요. 외부 API를 사용하면 모델 제공사에 대화와 작품
              정보가 전달되고 요금이 발생할 수 있습니다.
            </p>
            <div className="row">
              {quickProviders.map(({ id, name }) => (
                <button
                  key={id}
                  className={id === 'lmstudio' ? 'primary' : 'secondary'}
                  onClick={() => connect(id)}
                >
                  {name}
                </button>
              ))}
              <button
                onClick={() => {
                  skip(true)
                  localStorage.setItem('echo-start', 'skip')
                }}
              >
                작품 먼저 준비하기
              </button>
            </div>
          </div>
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
                ? '일치하는 대화나 작품이 없습니다.'
                : stars
                  ? '즐겨찾기한 작품이 없습니다.'
                  : '첫 작품을 준비하세요'}
            </h3>
            {!bots.length && !needle && !stars && (
              <>
                <div className="row">
                  <button className="primary" onClick={() => edit(blank())}>
                    <Plus size={16} />
                    작품 만들기
                  </button>
                  <button className="secondary" onClick={importWork}>
                    <Upload size={16} />
                    작품 가져오기
                  </button>
                </div>
                <button className="example-work" onClick={example}>
                  예시 작품 ‘자정의 주파수’ 추가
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
            <MessageCirclePlus size={17} />새 채팅
          </button>
          <button className="secondary" onClick={() => edit(bot)}>
            <Pencil size={16} />
            편집
          </button>
          <button
            className="secondary"
            title="즐겨찾기"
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
                <b>작품 소개</b>
                <span className="spacer" />
                <button
                  className="detail-toggle"
                  aria-expanded={showIntro}
                  onClick={() => setShowIntro(!showIntro)}
                >
                  {showIntro ? '접기' : '소개 더 보기'}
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
          작품 내보내기
        </button>
        <button className="secondary" disabled={!!rooms.length} onClick={() => remove('bots', bot.id)}>
          <Trash2 size={16} />
          작품 삭제
        </button>
        {!!rooms.length && <small>세션이 남아 있는 작품은 삭제할 수 없습니다.</small>}
      </div>
      {cast.length > 0 && (
        <section className="detail-cast" aria-label="등장인물">
          <div className="row">
            <b>등장인물</b>
            <small>{cast.length}명</small>
            <span className="spacer" />
            {cast.length > previewCount && (
              <button
                className="detail-toggle"
                aria-expanded={showCast}
                onClick={() => setShowCast(!showCast)}
              >
                {showCast ? '접기' : '전체 보기'}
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
          <b>이어서 대화하기</b>
          {rooms.map((room) => (
            <Recent bot={bot} key={room.id} room={room} select={() => chat(room.id)} />
          ))}
        </>
      )}
    </div>
  )
}
