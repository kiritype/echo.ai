import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowUp, ArrowDown, Trash2 } from 'lucide-react'

export type CollectionControls = {
  selected: string
  select: (id: string) => void
  query: string
  search: (query: string) => void
  page: number
  setPage: (page: number) => void
}

type Item = {
  id: string
  title?: string
  name?: string
  url?: string
  avatar?: string
}

export function Collection<T extends Item>({
  items,
  selected,
  select,
  query,
  search,
  page,
  setPage,
  hint,
  add,
  change,
  children,
}: CollectionControls & {
  items: T[]
  hint: string
  add: ReactNode
  change: (items: T[]) => void
  children: (item: T, update: (patch: Partial<T>) => void) => ReactNode
}) {
  const current = items.find((i) => i.id === selected) ?? items[0]
  function move(step: number) {
    const order = items.slice()
    const i = items.indexOf(current)
    order.splice(i, 1)
    order.splice(i + step, 0, current)
    select(current.id)
    change(order)
  }
  const title = (item: Item) => item.title || item.name || '이름 없음'
  const pageSize = 60
  const filtered = query
    ? items.filter((item) => title(item).toLowerCase().includes(query.trim().toLowerCase()))
    : items
  const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1)
  const position = Math.min(page, last)
  const visible = filtered.slice(position * pageSize, (position + 1) * pageSize)
  const active = useRef<HTMLButtonElement>(null)
  const index = items.indexOf(current)
  const previous = useRef({ id: current?.id, index })
  function reveal() {
    search('')
    setPage(Math.floor(index / pageSize))
  }
  useEffect(() => {
    const button = active.current
    if (button) button.parentElement!.scrollLeft = button.offsetLeft - 8
  }, [current?.id, index, position, query])
  useEffect(() => {
    if (!current || (previous.current.id === current.id && previous.current.index === index)) return
    previous.current = { id: current.id, index }
    const found = filtered.indexOf(current)
    if (found === -1) reveal()
    else setPage(Math.floor(found / pageSize))
  }, [current?.id, index])
  return (
    <>
      <div className="row editor-between">
        <div className="hint">{hint}</div>
        {add}
      </div>
      {(items.length > 1 || query) && (
        <div className="row editor-filter">
          <input
            type="search"
            placeholder="항목 이름 검색"
            aria-label="항목 이름 검색"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              setPage(0)
            }}
          />
          <small style={{ whiteSpace: 'nowrap' }}>{filtered.length.toLocaleString()}개</small>
          {last > 0 && (
            <>
              <button
                type="button"
                className="secondary"
                disabled={!position}
                onClick={() => setPage(position - 1)}
              >
                이전
              </button>
              <span>
                {position + 1}/{last + 1}
              </span>
              <button
                type="button"
                className="secondary"
                disabled={position === last}
                onClick={() => setPage(position + 1)}
              >
                다음
              </button>
            </>
          )}
        </div>
      )}
      {current && (
        <div className="editor-split">
          <div className="editor-items">
            {!visible.length && <small>검색 결과가 없습니다.</small>}
            {visible.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={current === item}
                onClick={() => select(item.id)}
                title={title(item)}
                ref={current === item ? active : undefined}
              >
                {(item.url || item.avatar) && <img src={item.url || item.avatar} alt="" loading="lazy" />}
                <span>{title(item)}</span>
              </button>
            ))}
          </div>
          {!visible.includes(current) && (
            <div className="row editor-between">
              <small>현재 편집 중인 항목이 이 목록에 없습니다.</small>
              <button type="button" className="secondary" onClick={reveal}>
                선택 항목 보기
              </button>
            </div>
          )}
          <div className="panel stack">
            {children(current, (patch) => change(items.map((i) => (i === current ? { ...i, ...patch } : i))))}
            <div className="row">
              {items.length > 1 && (
                <>
                  <button
                    type="button"
                    className="icon"
                    title="위로 이동"
                    disabled={!filtered.includes(current) || current === items[0]}
                    onClick={() => move(-1)}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon"
                    title="아래로 이동"
                    disabled={!filtered.includes(current) || current === items.at(-1)}
                    onClick={() => move(1)}
                  >
                    <ArrowDown size={16} />
                  </button>
                </>
              )}
              <div className="spacer" />
              <button
                type="button"
                className="editor-delete"
                aria-label={title(current) + ' 삭제'}
                onClick={() => {
                  const remaining = items.filter((i) => i !== current)
                  change(remaining)
                  select(remaining[Math.min(index, remaining.length - 1)]?.id ?? '')
                  if (!remaining.length) search('')
                }}
              >
                <Trash2 size={15} />
                항목 삭제
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
