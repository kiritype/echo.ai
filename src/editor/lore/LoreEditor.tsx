import { useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Copy,
  Download,
  GripVertical,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import type { Bot } from '../../../shared/types.ts'
import { loreDependencyIssue, loreSource } from '../../../shared/works/lore.ts'
import { evaluateLore } from '../../../shared/works/conditionalLore.ts'
import { Picker } from '../../shared/ui/FilePicker.tsx'
import { KeywordResult } from './KeywordResult.tsx'

type Entry = Bot['lore'][number]
type Props = {
  draft: Bot
  userName: string
  labels: ReadonlyMap<string, string>
  selected: string
  select: (id: string) => void
  query: string
  page: number
  setPage: (page: number) => void
  search: (query: string) => void
  change: (items: Entry[]) => void
  importLore: (file: File) => void
  exportLore: () => void
  textEditor: (label: string, text: string, update: (text: string) => void, rows: number) => ReactNode
}

const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase()
const name = (entry: Entry) => entry.title.trim() || '이름 없음'

function ConditionalBody({ entry }: { entry: Entry }) {
  const data = entry.conditional!
  const source = loreSource(entry)
  const result = evaluateLore(data)
  return (
    <div className="stack">
      <strong>조건부 로어 · {data.parts.length}개 조각 · {data.order.length.toLocaleString('ko-KR')}개 구간</strong>
      <small>
        원문 {source.length.toLocaleString('ko-KR')}자 · 변수 {data.variables.length}개 ·
        {result.reason
          ? ' 키워드 확인에서 조건 오류를 확인하세요.'
          : ' 기본 조건 적용 후 ' + result.content.length.toLocaleString('ko-KR') + '자'}
        {result.last && ' · 시스템 지침 끝에 삽입'}
      </small>
      <details className="lore-advanced">
        <summary>조각을 합친 원문 확인</summary>
        <textarea aria-label="조건부 로어 원문" rows={7} readOnly value={source} />
      </details>
      <small>
        조각과 순서표는 로어북 JSON이나 Echo 작품 ZIP에 함께 저장됩니다. 방마다 채팅방 설정의 입출력에서
        변수를 바꿀 수 있습니다.
      </small>
    </div>
  )
}

function KeywordField({ entry, update }: { entry: Entry; update: (keys: string[]) => void }) {
  // Keep the unfinished keyword in the draft as well, so saving or switching tabs can't drop it.
  const [writing, setWriting] = useState(false)
  const chips = writing ? entry.keywords.slice(0, -1) : entry.keywords
  const value = writing ? (entry.keywords.at(-1) ?? '') : ''
  const invalid = entry.keywords.some((key) => key.trim().length > 100)
  function type(input: string, commit = false) {
    const words = input.split(/[,，\n]/)
    const tail = commit ? '' : words.pop()!
    const next = [...new Set([...chips, ...words.map((word) => word.trim()).filter(Boolean)])]
    setWriting(!!tail)
    update(tail ? [...next, tail] : next)
  }
  return (
    <div className="field">
      <label htmlFor="lore-keywords">활성화 키</label>
      {!!chips.length && (
        <div className="lore-chips">
          {chips.map((word, i) => (
            <button
              type="button"
              key={i}
              title={word + ' 삭제'}
              aria-label={word + ' 삭제'}
              disabled={entry.always}
              onClick={() => update(entry.keywords.filter((_, index) => index !== i))}
            >
              <span>{word}</span> <X size={13} />
            </button>
          ))}
        </div>
      )}
      <input
        id="lore-keywords"
        value={value}
        disabled={entry.always}
        placeholder="쉼표 또는 Enter로 구분"
        aria-invalid={invalid}
        onChange={(e) => type(e.target.value)}
        onBlur={() => {
          if (writing) type(value, true)
        }}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text')
          if (!/[,，\n]/.test(text)) return
          e.preventDefault()
          const input = e.currentTarget
          type(
            value.slice(0, input.selectionStart ?? 0) +
              text +
              value.slice(input.selectionEnd ?? value.length),
            true,
          )
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.key !== 'Enter') return
          e.preventDefault()
          type(value, true)
        }}
      />
      {invalid ? (
        <small role="alert">각 키를 100자 이내로 줄여 주세요.</small>
      ) : (
        !entry.always &&
        !entry.keywords.some((k) => k.trim()) && <small>활성화 키를 입력하거나 ‘항상 포함’을 켜세요.</small>
      )}
    </div>
  )
}

function Rules({
  items,
  characters,
  labels,
  entry,
  includeOpening,
  update,
}: Pick<Props, 'labels'> & {
  characters: Bot['characters']
  items: Entry[]
  entry: Entry
  includeOpening: boolean
  update: (patch: Partial<Entry>) => void
}) {
  const [filter, setFilter] = useState('')
  const [error, warn] = useState('')
  const dependencies = entry.dependsOn || []
  const groups = [...new Set(items.map((item) => item.group?.trim()).filter(Boolean))]
  const choices = items.filter(
    (item) =>
      entry !== item && !dependencies.includes(item.id) && normalize(item.title).includes(normalize(filter)),
  )
  function link(next: string[]) {
    const patch = { dependsOn: next.length ? next : undefined }
    const issue = loreDependencyIssue(items.map((item) => (item === entry ? { ...entry, ...patch } : item)))
    warn(issue || '')
    if (!issue) {
      update(patch)
      setFilter('')
    }
  }
  return (
    <>
      <div className="row editor-between">
        <label className="row">
          <input
            type="checkbox"
            disabled={entry.always}
            checked={entry.includeOpening ?? includeOpening}
            onChange={(e) => update({ includeOpening: e.target.checked })}
          />
          첫 메시지도 검색
        </label>
        {entry.includeOpening === undefined ? (
          <small>작품 설정 따름</small>
        ) : (
          <button type="button" className="lore-link" onClick={() => update({ includeOpening: undefined })}>
            작품 설정으로 복원
          </button>
        )}
      </div>
      <details className="lore-advanced">
        <summary>고급 설정</summary>
        <div className="stack">
          <label className="field">
            등장인물 연결
            <select
              value={entry.characterId ?? ''}
              disabled={!characters.length}
              onChange={(e) => update({ characterId: e.target.value || undefined })}
            >
              <option value="">연결 안 함</option>
              {characters.map((person, i) => (
                <option key={person.id} value={person.id}>
                  {labels.get(person.id) || '이름 없음 ' + (i + 1)}
                  {person.group && ' · ' + person.group}
                  {person.enabled === false && ' · 사용 안 함'}
                </option>
              ))}
            </select>
            <small>
              {characters.length
                ? '연결하면 인물의 기존 프로필과 등장 조건을 대신합니다. 인물을 켜고 로어 조건을 만족할 때만 본문을 전달합니다. 마지막 연결을 해제하면 인물 설정을 다시 사용합니다.'
                : '작품에 등장인물을 추가하면 로어와 연결할 수 있습니다.'}
            </small>
          </label>
          <div className="lore-rules">
            <label className="field">
              활성화 키 검색 범위
              <select
                disabled={entry.always}
                value={entry.scanTurns ?? ''}
                onChange={(e) => update({ scanTurns: Number(e.target.value) || undefined })}
              >
                <option value="">기본 · 최근 메시지 4개</option>
                {Array.from({ length: 20 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    최근 {i + 1}턴
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              활성화 조건
              <select
                disabled={entry.always}
                value={entry.inverse ? 'absent' : 'present'}
                onChange={(e) => update({ inverse: e.target.value === 'absent' || undefined })}
              >
                <option value="present">키를 찾았을 때 활성화</option>
                <option value="absent">키를 찾았을 때 비활성화</option>
              </select>
            </label>
          </div>
          <label className="field">
            그룹
            <input
              list="lore-groups"
              maxLength={100}
              value={entry.group ?? ''}
              placeholder="그룹 선택 또는 새 이름 입력"
              onChange={(e) => update({ group: e.target.value || undefined })}
            />
            <datalist id="lore-groups">
              {groups.map((group) => (
                <option key={group} value={group} />
              ))}
            </datalist>
            <small>같은 그룹에서는 우선순위가 가장 높은 항목 하나만 활성화됩니다.</small>
          </label>
          <div className="field">
            <label htmlFor="lore-deps">의존성</label>
            {!!dependencies.length && (
              <div className="lore-chips">
                {items.map(
                  (item, index) =>
                    dependencies.includes(item.id) && (
                      <button
                        type="button"
                        key={item.id}
                        title={name(item) + ' 의존성 해제'}
                        onClick={() => link(dependencies.filter((id) => id !== item.id))}
                      >
                        <span>
                          {index + 1}. {name(item)}
                        </span>
                        <X size={13} />
                      </button>
                    ),
                )}
              </div>
            )}
            <input
              id="lore-deps"
              type="search"
              placeholder="필요한 로어 이름 검색"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value)
                warn('')
              }}
            />
            {filter.trim() && (
              <div className="lore-choices">
                {!choices.length && <small>추가할 항목이 없습니다.</small>}
                {choices.map((item) => (
                  <button type="button" key={item.id} onClick={() => link([...dependencies, item.id])}>
                    <Plus size={14} /> {items.indexOf(item) + 1}. {name(item)}
                  </button>
                ))}
              </div>
            )}
            {error && (
              <small role="alert" className="error">
                {error}
              </small>
            )}
            <small>선택한 로어가 모두 활성화될 때만 이 항목도 사용할 수 있습니다.</small>
          </div>
        </div>
      </details>
    </>
  )
}

function Order({
  index,
  count,
  move,
  close,
}: {
  index: number
  count: number
  move: (target: number) => void
  close: () => void
}) {
  const [position, setPosition] = useState(String(index + 1))
  const target = Number(position)
  return (
    <div className="lore-order row">
      <button
        type="button"
        className="icon"
        title="위로 이동"
        aria-label="위로 이동"
        disabled={!index}
        onClick={() => move(index - 1)}
      >
        <ArrowUp size={16} />
      </button>
      <button
        type="button"
        className="icon"
        title="아래로 이동"
        aria-label="아래로 이동"
        disabled={index + 1 === count}
        onClick={() => move(index + 1)}
      >
        <ArrowDown size={16} />
      </button>
      <label className="row">
        전체 순서
        <input
          type="number"
          min={1}
          max={count}
          value={position}
          onChange={(e) => setPosition(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (e.currentTarget.checkValidity() && position) move(target - 1)
            }
            if (e.key === 'Escape') close()
          }}
        />
      </label>
      <button
        type="button"
        className="secondary"
        disabled={!Number.isInteger(target) || target < 1 || target > count}
        onClick={() => move(target - 1)}
      >
        이동
      </button>
      <button type="button" className="icon" aria-label="순서 변경 닫기" onClick={close}>
        <X size={16} />
      </button>
    </div>
  )
}

export function LoreEditor({
  draft,
  userName,
  labels,
  selected,
  select,
  query,
  page = 0,
  setPage,
  search,
  change,
  importLore,
  exportLore,
  textEditor,
}: Props) {
  const { lore: items, characters } = draft
  const [sentence, setSentence] = useState('')
  const [testing, setTesting] = useState(false)
  const [ordering, setOrdering] = useState('')
  const dragged = useRef('')
  const [dropTarget, setDropTarget] = useState('')
  const term = normalize(query)
  // Keep the row being edited visible even if editing removes the match.
  const filtered = items.flatMap((entry, index) =>
    !term ||
    entry.id === selected ||
    [
      entry.title,
      entry.group ?? '',
      labels.get(entry.characterId ?? '') ?? '',
      ...entry.keywords,
      loreSource(entry),
    ].some((s) => normalize(s).includes(term))
      ? [{ entry, index }]
      : [],
  )

  const pageSize = 100
  const pages = Math.ceil(filtered.length / pageSize)
  const active = filtered.findIndex(({ entry }) => entry.id === selected)
  const position = active < 0 ? Math.max(0, Math.min(page, pages - 1)) : Math.floor(active / pageSize)
  const visible = filtered.slice(position * pageSize, (position + 1) * pageSize)
  const list = useRef<HTMLDivElement>(null)
  function startResults() {
    setOrdering('')
    select('')
    const el = list.current
    if (
      el &&
      el.firstElementChild &&
      el.getBoundingClientRect().top < el.firstElementChild.getBoundingClientRect().top
    ) {
      el.scrollIntoView({ block: 'start' })
    }
  }

  function reveal(id: string, focusName = false) {
    requestAnimationFrame(() => {
      const row = document.getElementById('lore-' + id)
      row?.scrollIntoView({ block: 'start' })
      if (focusName) row?.querySelector<HTMLInputElement>('.lore-name')?.select()
    })
  }
  function toggle(id: string) {
    setOrdering('')
    setPage(position)
    select(selected === id ? '' : id)
    if (selected !== id) reveal(id)
  }
  function add(original?: Entry) {
    const id = crypto.randomUUID()
    const next = items.slice()
    if (original) {
      next.splice(items.indexOf(original) + 1, 0, {
        ...original,
        id,
        title: name(original).slice(0, 97) + ' 사본',
      })
    } else {
      next.push({ id, title: '', keywords: [], content: '', enabled: true, always: false })
    }
    change(next)
    search('')
    setOrdering('')
    select(id)
    reveal(id, true)
  }
  function remove(entry: Entry) {
    const others = items.filter((item) => item.dependsOn?.includes(entry.id))
    const notice = others.length
      ? '\n이 항목에 의존하는 로어 ' + others.length + '개의 연결도 해제됩니다.'
      : ''
    if (!confirm('‘' + name(entry) + '’ 로어를 삭제할까요?' + notice)) return
    change(
      items
        .filter((item) => item !== entry)
        .map((item) => {
          if (!item.dependsOn?.includes(entry.id)) return item
          const left = item.dependsOn.filter((id) => id !== entry.id)
          return { ...item, dependsOn: left.length ? left : undefined }
        }),
    )
    setPage(position)
    if (selected === entry.id) select('')
    setOrdering('')
  }
  function move(id: string, target: number) {
    setOrdering('')
    const from = items.findIndex((item) => item.id === id)
    if (from < 0 || from === target) return
    const next = items.slice()
    next.splice(target, 0, ...next.splice(from, 1))
    change(next)
    search('')
    setPage(Math.floor(target / pageSize))
    if (selected !== id) select('')
    reveal(id)
  }
  function endDrag() {
    dragged.current = ''
    setDropTarget('')
  }
  return (
    <div className="lore-book">
      <div className="lore-intro">
        <b>로어북 작동 원리</b>
        <p>
          최근 대화에서 활성화 키를 찾으면 해당 내용을 모델에 전달합니다. 대화방의 로어북 한도를 넘는 항목은
          건너뜁니다.
        </p>
        <p>
          <strong>우선순위</strong> · 항상 포함 → 상태창 키 → 최근에 나온 키 → 키가 없을 때 활성화. 동점이면
          위에 있는 로어가 먼저 적용됩니다.
        </p>
      </div>
      <div className="row editor-lore-actions">
        <Picker label="JSON 가져오기" accept=".json" pick={importLore} />
        <button type="button" className="secondary" disabled={!items.length} onClick={exportLore}>
          <Download size={16} />
          JSON 내보내기
        </button>
        <button type="button" className="primary" onClick={() => add()}>
          <Plus size={16} />
          로어 추가
        </button>
      </div>
      {items.some((item) => !!item.characterId) && (
        <small>
          로어북 JSON에는 작품의 등장인물 연결이 저장되지 않습니다. 연결된 로어는 꺼진 상태로 내보내며, 가져온
          뒤 인물을 다시 연결하고 ‘사용’을 켜세요.
        </small>
      )}
      <div className="lore-list" ref={list}>
        <div className="lore-search row">
          <Search size={16} />
          <input
            type="search"
            aria-label="로어북 검색"
            placeholder="이름, 본문, 키, 그룹 검색"
            value={query}
            onChange={(e) => {
              startResults()
              search(e.target.value)
            }}
          />
          <small role="status">
            {term ? filtered.length + ' / ' : '전체 '}
            {items.length}개
          </small>
          {pages > 1 && (
            <select
              aria-label="로어북 페이지"
              value={position}
              onChange={(e) => {
                startResults()
                setPage(Number(e.target.value))
              }}
            >
              {Array.from({ length: pages }, (_, n) => (
                <option key={n} value={n}>
                  {n + 1} / {pages}쪽
                </option>
              ))}
            </select>
          )}
        </div>
        {!visible.length && (
          <div className="lore-empty">
            {term ? '검색 결과가 없습니다.' : '로어에 장소나 인물의 설정을 기록해 보세요.'}
          </div>
        )}
        {visible.map(({ entry, index }) => {
          const open = selected === entry.id
          const orderingNow = ordering === entry.id
          const status = !entry.enabled
            ? '사용 안 함'
            : !entry.conditional && !entry.content.trim()
              ? '내용 없음'
              : entry.always
                ? '항상 포함'
                : !entry.keywords.length
                  ? '키 없음'
                  : entry.inverse
                    ? '키 미일치'
                    : ''
          const update = (patch: Partial<Entry>) =>
            change(items.map((item) => (item === entry ? { ...item, ...patch } : item)))
          return (
            <div
              key={entry.id}
              id={'lore-' + entry.id}
              className={'lore-item' + (open ? ' open' : '') + (dropTarget === entry.id ? ' dropping' : '')}
              onDragOver={(e) => {
                if (!dragged.current) return
                e.preventDefault()
                setDropTarget(entry.id)
              }}
              onDrop={(e) => {
                if (!dragged.current) return
                e.preventDefault()
                move(dragged.current, index)
                endDrag()
              }}
            >
              <div className="lore-head row">
                <button
                  type="button"
                  className="lore-grip"
                  title={term ? '전체 순서 변경' : '드래그하거나 클릭해서 순서 변경'}
                  aria-label={name(entry) + ' 순서 변경'}
                  aria-expanded={orderingNow}
                  draggable={!term}
                  onDragStart={(e) => {
                    dragged.current = entry.id
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('application/x-echo-lore', entry.id)
                  }}
                  onDragEnd={endDrag}
                  onClick={() => setOrdering(orderingNow ? '' : entry.id)}
                >
                  <GripVertical size={15} />
                  {index + 1}
                </button>
                <button
                  type="button"
                  className="lore-toggle"
                  aria-expanded={open}
                  onClick={() => toggle(entry.id)}
                >
                  <span className="lore-label">
                    <span>
                      <b>{name(entry)}</b>
                      {status && <small>{status}</small>}
                      {entry.characterId && (
                        <small className="lore-linked" title={labels.get(entry.characterId)}>
                          연결 · {labels.get(entry.characterId) || '이름 없음'}
                        </small>
                      )}
                    </span>
                    <small>
                      {entry.conditional
                        ? '조건부 로어 · ' + entry.conditional.parts.length + '개 조각'
                        : entry.content.trimStart().slice(0, 160) || '설정 내용을 입력하세요.'}
                    </small>
                  </span>
                  <ChevronDown size={16} />
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={name(entry) + ' 복제'}
                  title="복제"
                  onClick={() => add(entry)}
                >
                  <Copy size={16} />
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={name(entry) + ' 삭제'}
                  title="삭제"
                  onClick={() => remove(entry)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
              {orderingNow && (
                <Order
                  index={index}
                  count={items.length}
                  move={(to) => move(entry.id, to)}
                  close={() => setOrdering('')}
                />
              )}
              {open && (
                <div className="lore-body stack">
                  <div className="stack">
                    <label className="field">
                      <span className="row editor-between">
                        로어 이름<small>{entry.title.length} / 100</small>
                      </span>
                      <input
                        className="lore-name"
                        maxLength={100}
                        value={entry.title}
                        placeholder="사라진 방송국"
                        onChange={(e) => update({ title: e.target.value })}
                      />
                    </label>
                    {entry.conditional
                      ? <ConditionalBody entry={entry} />
                      : textEditor('설정 내용', entry.content, (content) => update({ content }), 7)}
                  </div>
                  <div className="stack">
                    <div className="row">
                      <label className="row">
                        <input
                          type="checkbox"
                          checked={entry.enabled}
                          onChange={(e) => update({ enabled: e.target.checked })}
                        />{' '}
                        사용
                      </label>
                      <label className="row">
                        <input
                          type="checkbox"
                          checked={entry.always}
                          onChange={(e) => update({ always: e.target.checked })}
                        />{' '}
                        항상 포함
                      </label>
                    </div>
                    <KeywordField entry={entry} update={(keywords) => update({ keywords })} />
                    <Rules
                      items={items}
                      characters={characters}
                      labels={labels}
                      entry={entry}
                      update={update}
                      includeOpening={draft.loreIncludeOpening !== false}
                    />
                    <details
                      className="lore-advanced"
                      open={testing}
                      onToggle={(event) => setTesting(event.currentTarget.open)}
                    >
                      <summary>키워드 확인</summary>
                      {testing && (
                        <div className="stack">
                          <label className="field">
                            시험 문장
                            <textarea
                              rows={3}
                              placeholder="대화에 나올 문장을 입력하세요."
                              value={sentence}
                              onChange={(event) => setSentence(event.target.value)}
                            />
                          </label>
                          <KeywordResult
                            draft={draft}
                            entry={entry}
                            userName={userName}
                            sentence={sentence}
                          />
                        </div>
                      )}
                    </details>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {!!items.length && (
        <button type="button" className="lore-add" onClick={() => add()}>
          <Plus size={16} />
          로어 추가하기
        </button>
      )}
    </div>
  )
}
