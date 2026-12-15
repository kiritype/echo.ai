import { useState } from 'react'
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
  LibraryBig,
  Info,
  Search,
  ArrowUpRight,
  BookOpen,
  GitBranch,
} from 'lucide-react'
import { primaryCharacter, type Bot, type Card, type Library as State, type RoomInfo } from '../shared.ts'
import { running, jobLabel, type Job } from '../jobs.ts'
import { WorkTransfer } from './WorkTransfer.tsx'
import { blank, matches, preview, visibleCharacters } from './api.ts'

export function Portrait({ bot, className = '' }: { bot: Bot; className?: string }) {
  return bot.cover ? (
    <img className={'portrait ' + className} src={bot.cover} alt="" />
  ) : (
    <span className={'portrait placeholder ' + className}>{bot.title.slice(0, 1)}</span>
  )
}
export function Recent({ room, bot, select }: { room: RoomInfo; bot: Bot; select: () => void }) {
  return (
    <button className="recent" title={room.title} onClick={select}>
      <Portrait bot={bot} />
      <span>
        <b>{room.title}</b>
        <small>{preview(room.last) || '새로운 대화'}</small>
      </span>
    </button>
  )
}
type Props = {
  library: State
  group: string
  select: (id: string) => void
  stars: boolean
  studio: boolean
  jobs: Job[]
  connect: (provider: 'lmstudio' | 'strata' | 'openrouter' | 'vertex') => void
  example: () => void
  create: (bot?: Bot) => void
  query: string
  edit: (bot: Bot) => void
  show: (bot: Card) => void
  start: (bot: Bot) => void
  chat: (id: string) => void
  favorite: (bot: Bot) => void
  remove: (what: 'rooms' | 'bots', id: string) => void
  imported: (id: string) => Promise<void>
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
    return date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
  return date.toLocaleDateString('ko-KR', {
    month: 'long',
    day: 'numeric',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  })
}
export function Library({
  library,
  query,
  edit,
  show,
  chat,
  favorite,
  remove,
  imported,
  group,
  select,
  stars,
  studio,
  create,
  jobs,
  connect,
  example,
}: Props) {
  const { rooms, bots } = library
  const [transfer, setTransfer] = useState<'import' | Bot>()
  const [dismissed, skip] = useState(() => localStorage.getItem('echo-start') === 'skip')
  const needle = query.trim().toLowerCase()
  const grouped = new Map<string, RoomInfo[]>()
  const status = new Map(jobs.map((j) => [j.roomId, j]))
  for (const r of rooms) {
    if (!grouped.has(r.botId)) grouped.set(r.botId, [])
    grouped.get(r.botId)!.push(r)
  }
  const scope = bots.filter((b) => !stars || b.favorite)
  const selected = scope.find((b) => b.id === group)
  const matching = new Set(scope.filter((b) => matches(b, query, studio)).map((b) => b.id))
  const visible = scope.filter(
    (b) =>
      matching.has(b.id) ||
      grouped.get(b.id)?.some((r) => (r.title + ' ' + r.last).toLowerCase().includes(needle)),
  )
  const index = new Map(visible.map((b) => [b.id, b]))
  const items = rooms.filter(
    (r) =>
      index.has(r.botId) &&
      (!selected || selected.id === r.botId) &&
      (matching.has(r.botId) || (r.title + ' ' + r.last).toLowerCase().includes(needle)),
  )
  const works = selected ? (index.has(selected.id) ? [selected] : []) : visible
  const actions = (b: Card) => (
    <div className="row work-actions">
      <button className="icon" title="작품 정보" onClick={() => show(b)}>
        <Info size={17} />
      </button>
      <button
        className={'icon ' + (b.favorite ? 'active' : '')}
        title="즐겨찾기"
        aria-pressed={b.favorite}
        onClick={() => favorite(b)}
      >
        <Bookmark size={16} fill={b.favorite ? 'currentColor' : 'none'} />
      </button>
      <button className="icon" title="작품 내보내기" onClick={() => setTransfer(b)}>
        <Download size={17} />
      </button>
      <button className="icon" title="작품 삭제" onClick={() => remove('bots', b.id)}>
        <Trash2 size={16} />
      </button>
    </div>
  )
  return (
    <div className="desk">
      <section className="work-nav" aria-label="작품 목록">
        <button className={'work-link ' + (!selected ? 'selected' : '')} onClick={() => select('')}>
          <LibraryBig size={18} />
          모든 작품 <span className="spacer" />
          <small>{scope.length}</small>
        </button>
        <div className="work-caption">{stars ? '즐겨찾기' : '내 작품'}</div>
        <div className="work-scroll">
          {visible.map((b) => (
            <button
              key={b.id}
              title={b.title}
              className={'work-link ' + (selected === b ? 'selected' : '')}
              onClick={() => select(b.id)}
            >
              <Portrait bot={b} />
              <span>{b.title}</span>
              {b.favorite && <Bookmark size={13} fill="currentColor" />}
              <small>{grouped.get(b.id)?.length || 0}</small>
            </button>
          ))}
          {!visible.length && (
            <small>
              {needle
                ? '검색 결과가 없습니다.'
                : stars
                  ? '즐겨찾기한 작품이 없습니다.'
                  : '첫 작품을 추가하세요.'}
            </small>
          )}
        </div>
        <div className="work-nav-foot">
          <button onClick={() => edit(blank())}>
            <Plus size={17} />
            작품 만들기
          </button>
          <button onClick={() => setTransfer('import')}>
            <Upload size={16} />
            작품 가져오기
          </button>
        </div>
      </section>
      <section className="conversation-list">
        <div className="work-mobile row">
          <select aria-label="작품 선택" value={selected?.id || ''} onChange={(e) => select(e.target.value)}>
            <option value="">모든 작품</option>
            {scope.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
          <button className="icon" title="작품 만들기" onClick={() => edit(blank())}>
            <Plus size={20} />
          </button>
          <button className="icon" title="작품 가져오기" onClick={() => setTransfer('import')}>
            <Upload size={18} />
          </button>
        </div>
        {!dismissed && !library.settings.chat.model && !rooms.length && !needle && !stars && (
          <div className="welcome-panel stack">
            <h3>대화를 어디서 생성할까요?</h3>
            <p className="hint">
              내 PC에서는 LM Studio나 Strata를 실행하세요. 외부 API를 사용하면 모델 제공사에 대화와 작품
              정보가 전달되고 요금이 발생할 수 있습니다.
            </p>
            <div className="row">
              <button className="primary" onClick={() => connect('lmstudio')}>
                LM Studio
              </button>
              <button className="secondary" onClick={() => connect('strata')}>
                Strata
              </button>
              <button className="secondary" onClick={() => connect('openrouter')}>
                OpenRouter
              </button>
              <button className="secondary" onClick={() => connect('vertex')}>
                Vertex AI
              </button>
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
        <div className="desk-heading row">
          {selected ? (
            <button className="work-name row" onClick={() => show(selected)} title="작품 정보">
              <Portrait bot={selected} />
              <h2>{selected.title}</h2>
            </button>
          ) : (
            <h2>{needle ? '검색 결과' : stars ? '즐겨찾기한 작품의 대화' : '모든 대화'}</h2>
          )}
          {!selected && <span>{items.length}</span>}
          <div className="spacer" />
          {selected && (
            <button className="secondary" onClick={() => edit(selected)} title="작품 편집">
              <Pencil size={15} />
              <span>작품 편집</span>
            </button>
          )}
          {!!bots.length && (
            <button
              className="primary"
              onClick={() => create(selected ?? (works.length === 1 ? works[0] : undefined))}
            >
              <Plus size={17} />새 채팅
            </button>
          )}
        </div>
        {selected && (
          <div className="work-strip row">
            <small>
              채팅방 {items.length}개 · 등장인물 {visibleCharacters(selected, studio).length}명
            </small>
            <div className="spacer" />
            {actions(selected)}
          </div>
        )}
        {!items.length && !works.length && (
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
              <div className="row">
                <button className="primary" onClick={() => edit(blank())}>
                  <Plus size={16} />
                  작품 만들기
                </button>
                <button className="secondary" onClick={() => setTransfer('import')}>
                  <Upload size={16} />
                  작품 가져오기
                </button>
              </div>
            )}
            {!bots.length && !needle && !stars && (
              <button className="example-work" onClick={example}>
                예시 작품 ‘자정의 주파수’ 추가
              </button>
            )}
          </div>
        )}
        {items.map((r) => {
          const b = index.get(r.botId)!
          const job = status.get(r.id)
          return (
            <div className="conversation" key={r.id}>
              <button className="open-room" onClick={() => chat(r.id)}>
                <Portrait bot={b} />
                <span className="room-content">
                  <span className="row">
                    <b>{r.title}</b>
                    {r.parentPosition != null && (
                      <small className="branch-mark">
                        <GitBranch size={12} />
                        {r.parentPosition}번째 메시지에서 분기
                      </small>
                    )}
                  </span>
                  <span className="room-last">{preview(r.last) || '새로운 대화'}</span>
                </span>
                <span className="room-when">
                  {job && (running(job) || job.issue || Date.now() - (job.ended ?? 0) < 60000) && (
                    <span className="job-state">{jobLabel(job)}</span>
                  )}
                  <small>{when(r.updated)}</small>
                </span>
              </button>
              <button
                className="icon"
                title="채팅방 삭제"
                disabled={running(job)}
                onClick={() => remove('rooms', r.id)}
              >
                <Trash2 size={15} />
              </button>
            </div>
          )
        })}
        {(!items.length || needle || studio) && works.length > 0 && (
          <section className="discover">
            <h3>
              {needle ? '작품 검색 결과' : !items.length ? '첫 장면을 선택해 대화를 시작하세요' : '작품 관리'}
            </h3>
            {works.map((b) => (
              <div className="work-intro" key={b.id}>
                <button className="work-about" onClick={() => show(b)}>
                  <Portrait bot={b} />
                  <span>
                    <strong>{b.title}</strong>
                    <small>
                      {shortDescription(b.description) ||
                        b.tags.map((t) => '#' + t).join(' ') ||
                        '작품 정보 보기'}
                    </small>
                  </span>
                </button>
                <div className="row intro-tools">
                  {!selected && (
                    <>
                      {actions(b)}
                      <button className="secondary" onClick={() => edit(b)} title="작품 편집">
                        <Pencil size={15} />
                        편집
                      </button>
                    </>
                  )}
                  <button className="secondary" onClick={() => create(b)}>
                    첫 장면 선택
                    <ArrowUpRight size={15} />
                  </button>
                </div>
              </div>
            ))}
          </section>
        )}
      </section>
      {transfer && (
        <WorkTransfer
          work={transfer}
          close={() => setTransfer(undefined)}
          imported={async (id) => {
            await imported(id)
            setTransfer(undefined)
          }}
        />
      )}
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
}: Pick<Props, 'library' | 'start' | 'chat' | 'edit' | 'favorite'> & { bot: Card }) {
  const rooms = library.rooms.filter((r) => r.botId === bot.id)
  const cast = visibleCharacters(bot)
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
                <span>{c.name}</span>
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
export function renderOpening(bot: Bot, userName: string, value: string) {
  const name = primaryCharacter(bot)?.name || bot.title
  return value.replace(/{{(user|char)}}/gi, (_, key: string) =>
    key.toLowerCase() === 'user' ? userName : name,
  )
}
