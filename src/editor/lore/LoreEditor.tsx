import { t, locale, localizeMessage } from '../../i18n/index.ts'
import { useRef, useState } from 'react'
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
import type { EditorFields } from '../EditorFields.tsx'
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
  textEditor: EditorFields['textEditor']
}

const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase()
const name = (entry: Entry) => entry.title.trim() || t('common.unnamed')

function ConditionalBody({ entry }: { entry: Entry }) {
  const data = entry.conditional!
  const source = loreSource(entry)
  const result = evaluateLore(data)
  return (
    <div className="stack">
      <strong>
        {t(
          'editor.conditionalLore.fragmentCount',
          data.parts.length,
          data.order.length.toLocaleString(locale()),
        )}
      </strong>
      <small>
        {t(
          'editor.conditionalLore.sourceStats',
          source.length.toLocaleString(locale()),
          data.variables.length,
        )}
        {result.reason
          ? ' ' + t('editor.conditionalLore.checkErrors')
          : t('editor.conditionalLore.defaultLength', result.content.length.toLocaleString(locale()))}
        {result.last && ' ' + t('editor.conditionalLore.appendSystem')}
      </small>
      <details className="lore-advanced">
        <summary>{t('editor.conditionalLore.viewCombined')}</summary>
        <textarea aria-label={t('editor.conditionalLore.source')} rows={7} readOnly value={source} />
      </details>
      <small>{t('editor.conditionalLore.persistenceHint')}</small>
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
      <label htmlFor="lore-keywords">{t('editor.lore.activationKeys')}</label>
      {!!chips.length && (
        <div className="lore-chips">
          {chips.map((word, i) => (
            <button
              type="button"
              key={i}
              title={t('common.deleteNamed', word)}
              aria-label={t('common.deleteNamed', word)}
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
        placeholder={t('library.keywordSeparatorHint')}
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
        <small role="alert">{t('editor.lore.keyTooLong')}</small>
      ) : (
        !entry.always &&
        !entry.keywords.some((k) => k.trim()) && <small>{t('editor.lore.keyRequired')}</small>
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
          {t('editor.lore.scanOpening')}
        </label>
        {entry.includeOpening === undefined ? (
          <small>{t('editor.lore.inheritWork')}</small>
        ) : (
          <button type="button" className="lore-link" onClick={() => update({ includeOpening: undefined })}>
            {t('editor.lore.restoreWorkDefaults')}
          </button>
        )}
      </div>
      <details className="lore-advanced">
        <summary>{t('editor.lore.advanced')}</summary>
        <div className="stack">
          <label className="field">
            {t('editor.lore.linkCharacter')}
            <select
              value={entry.characterId ?? ''}
              disabled={!characters.length}
              onChange={(e) => update({ characterId: e.target.value || undefined })}
            >
              <option value="">{t('editor.lore.unlinked')}</option>
              {characters.map((person, i) => (
                <option key={person.id} value={person.id}>
                  {labels.get(person.id) || t('editor.lore.unnamedCharacter', i + 1)}
                  {person.group && ' · ' + person.group}
                  {person.enabled === false && ' ' + t('character.group.memberDisabled')}
                </option>
              ))}
            </select>
            <small>{characters.length ? t('editor.lore.linkHint') : t('editor.lore.addCharacterHint')}</small>
          </label>
          <div className="lore-rules">
            <label className="field">
              {t('editor.lore.searchRange')}
              <select
                disabled={entry.always}
                value={entry.scanTurns ?? ''}
                onChange={(e) => update({ scanTurns: Number(e.target.value) || undefined })}
              >
                <option value="">{t('editor.lore.defaultRange')}</option>
                {Array.from({ length: 20 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {t('editor.lore.recentTurns', i + 1)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              {t('library.activationConditions')}
              <select
                disabled={entry.always}
                value={entry.inverse ? 'absent' : 'present'}
                onChange={(e) => update({ inverse: e.target.value === 'absent' || undefined })}
              >
                <option value="present">{t('editor.lore.activateOnMatch')}</option>
                <option value="absent">{t('editor.lore.deactivateOnMatch')}</option>
              </select>
            </label>
          </div>
          <label className="field">
            {t('common.group')}
            <input
              list="lore-groups"
              maxLength={100}
              value={entry.group ?? ''}
              placeholder={t('editor.lore.groupPlaceholder')}
              onChange={(e) => update({ group: e.target.value || undefined })}
            />
            <datalist id="lore-groups">
              {groups.map((group) => (
                <option key={group} value={group} />
              ))}
            </datalist>
            <small>{t('editor.lore.groupHint')}</small>
          </label>
          <div className="field">
            <label htmlFor="lore-deps">{t('editor.lore.dependencies')}</label>
            {!!dependencies.length && (
              <div className="lore-chips">
                {items.map(
                  (item, index) =>
                    dependencies.includes(item.id) && (
                      <button
                        type="button"
                        key={item.id}
                        title={t('editor.lore.removeDependency', name(item))}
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
              placeholder={t('editor.lore.findDependency')}
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value)
                warn('')
              }}
            />
            {filter.trim() && (
              <div className="lore-choices">
                {!choices.length && <small>{t('editor.lore.noCandidates')}</small>}
                {choices.map((item) => (
                  <button type="button" key={item.id} onClick={() => link([...dependencies, item.id])}>
                    <Plus size={14} /> {items.indexOf(item) + 1}. {name(item)}
                  </button>
                ))}
              </div>
            )}
            {error && (
              <small role="alert" className="error">
                {localizeMessage(error)}
              </small>
            )}
            <small>{t('editor.lore.dependencyHint')}</small>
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
        title={t('editor.reorder.up')}
        aria-label={t('editor.reorder.up')}
        disabled={!index}
        onClick={() => move(index - 1)}
      >
        <ArrowUp size={16} />
      </button>
      <button
        type="button"
        className="icon"
        title={t('editor.reorder.down')}
        aria-label={t('editor.reorder.down')}
        disabled={index + 1 === count}
        onClick={() => move(index + 1)}
      >
        <ArrowDown size={16} />
      </button>
      <label className="row">
        {t('editor.reorder.position')}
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
        {t('editor.reorder.move')}
      </button>
      <button type="button" className="icon" aria-label={t('editor.reorder.close')} onClick={close}>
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
        title: (original.title.trim() || '이름 없음').slice(0, 97) + ' 사본',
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
    const notice = others.length ? t('editor.lore.unlinkDependents', others.length) : ''
    if (!confirm(t('editor.lore.confirmDelete', name(entry), notice))) return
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
        <b>{t('editor.lore.howItWorks')}</b>
        <p>{t('editor.lore.searchHint')}</p>
        <p>
          <strong>{t('editor.lore.priority')}</strong>
          {' ' + t('editor.lore.priorityHint')}
        </p>
      </div>
      <div className="row editor-lore-actions">
        <Picker label={t('editor.lore.importJson')} accept=".json" pick={importLore} />
        <button type="button" className="secondary" disabled={!items.length} onClick={exportLore}>
          <Download size={16} />
          {t('common.exportJson')}
        </button>
        <button type="button" className="primary" onClick={() => add()}>
          <Plus size={16} />
          {t('editor.lore.add')}
        </button>
      </div>
      {items.some((item) => !!item.characterId) && <small>{t('editor.lore.exportLinkWarning')}</small>}
      <div className="lore-list" ref={list}>
        <div className="lore-search row">
          <Search size={16} />
          <input
            type="search"
            aria-label={t('editor.lore.search')}
            placeholder={t('editor.lore.searchPlaceholder')}
            value={query}
            onChange={(e) => {
              startResults()
              search(e.target.value)
            }}
          />
          <small role="status">
            {term
              ? t('editor.lore.resultCount', filtered.length, items.length)
              : t('editor.lore.total', items.length)}
          </small>
          {pages > 1 && (
            <select
              aria-label={t('editor.lore.page')}
              value={position}
              onChange={(e) => {
                startResults()
                setPage(Number(e.target.value))
              }}
            >
              {Array.from({ length: pages }, (_, n) => (
                <option key={n} value={n}>
                  {t('editor.lore.pageNumber', n + 1, pages)}
                </option>
              ))}
            </select>
          )}
        </div>
        {!visible.length && (
          <div className="lore-empty">{term ? t('common.noSearchResults') : t('editor.lore.emptyHint')}</div>
        )}
        {visible.map(({ entry, index }) => {
          const open = selected === entry.id
          const orderingNow = ordering === entry.id
          const status = !entry.enabled
            ? t('common.disabled')
            : !entry.conditional && !entry.content.trim()
              ? t('editor.lore.emptyContent')
              : entry.always
                ? t('library.alwaysInclude')
                : !entry.keywords.length
                  ? t('editor.lore.noKeys')
                  : entry.inverse
                    ? t('editor.lore.keyMismatch')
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
                  title={term ? t('editor.lore.changeOrder') : t('editor.lore.dragHint')}
                  aria-label={t('editor.lore.reorderItem', name(entry))}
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
                          {t('editor.lore.linked') + ' '}
                          {labels.get(entry.characterId) || t('common.unnamed')}
                        </small>
                      )}
                    </span>
                    <small>
                      {entry.conditional
                        ? t('editor.lore.fragmentCount', entry.conditional.parts.length)
                        : entry.content.trimStart().slice(0, 160) || t('editor.lore.contentPlaceholder')}
                    </small>
                  </span>
                  <ChevronDown size={16} />
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={t('editor.action.duplicateNamed', name(entry))}
                  title={t('editor.action.duplicate')}
                  onClick={() => add(entry)}
                >
                  <Copy size={16} />
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={t('common.deleteNamed', name(entry))}
                  title={t('common.delete')}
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
                        {t('editor.lore.name')}
                        <small>{entry.title.length} / 100</small>
                      </span>
                      <input
                        className="lore-name"
                        maxLength={100}
                        value={entry.title}
                        placeholder={t('editor.lore.nameExample')}
                        onChange={(e) => update({ title: e.target.value })}
                      />
                    </label>
                    {entry.conditional ? (
                      <ConditionalBody entry={entry} />
                    ) : (
                      textEditor('editor.field.content', entry.content, (content) => update({ content }), 7)
                    )}
                  </div>
                  <div className="stack">
                    <div className="row">
                      <label className="row">
                        <input
                          type="checkbox"
                          checked={entry.enabled}
                          onChange={(e) => update({ enabled: e.target.checked })}
                        />
                        {' ' + t('common.enabled')}
                      </label>
                      <label className="row">
                        <input
                          type="checkbox"
                          checked={entry.always}
                          onChange={(e) => update({ always: e.target.checked })}
                        />
                        {' ' + t('library.alwaysInclude')}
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
                      <summary>{t('editor.loreTest.checkKeywords')}</summary>
                      {testing && (
                        <div className="stack">
                          <label className="field">
                            {t('editor.loreTest.sample')}
                            <textarea
                              rows={3}
                              placeholder={t('editor.loreTest.samplePlaceholder')}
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
          {t('editor.lore.addFirst')}
        </button>
      )}
    </div>
  )
}
