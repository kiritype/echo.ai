import { t } from '../../i18n/index.ts'
import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ArrowDown, BookUser, Download, GripVertical, Plus, Search } from 'lucide-react'
import {
  activationKeywords,
  characterNameKey,
  newActivation,
  type Bot,
  type Character,
} from '../../../shared/types.ts'
import { CharacterLabel } from '../../shared/ui/CharacterLabel.tsx'
import { Picker } from '../../shared/ui/FilePicker.tsx'
import { downloadJSON } from '../../shared/api/files.ts'
import { parseCharacters, exportCharacters } from './characterFiles.ts'
import { checkImportSize, checkWorkSize } from '../../../shared/works/size.ts'
import { prepareDraft } from '../editorDraft.ts'

export type CharacterIndexControls = {
  bot: Bot
  labels: ReadonlyMap<string, string>
  select: (id: string) => void
  query: string
  search: (text: string) => void
  run: (label: string, work: () => Promise<void>) => Promise<void>
  notify: (message: string) => void
}

export function face(c: Character) {
  return c.avatar ? (
    <img src={c.avatar} alt="" draggable={false} />
  ) : (
    <span>{Array.from(c.name.trim())[0] || '?'}</span>
  )
}

export function castSelection(
  bot: Bot,
  labels: ReadonlyMap<string, string>,
  selected: string,
  search: string,
) {
  const { characters } = bot
  const person = characters.find((c) => c.id === selected) ?? characters[0]
  const index = characters.indexOf(person)
  const term = characterNameKey(search)
  const matches = term
    ? characters.filter((c) =>
        [
          c.name,
          labels.get(c.id) ?? '',
          c.group ?? '',
          ...(c.keywords ?? []),
          c.description,
          c.role ?? '',
        ].some((s) => characterNameKey(s).includes(term)),
      )
    : characters
  const canMove = matches.includes(person)
  return { person, index, term, matches, canMove }
}

type Props = CharacterIndexControls & {
  selection: ReturnType<typeof castSelection>
  append: (list: Character[]) => void
  move: (from: number, to: number) => void
  addFromLibrary: () => void
}

export function CharacterIndex({
  bot,
  labels,
  select,
  query: search,
  search: filter,
  run,
  notify,
  selection,
  append,
  move,
  addFromLibrary,
}: Props) {
  const { characters } = bot
  const { person, index, term, matches, canMove } = selection
  const dragging = useRef('')
  const [target, highlight] = useState('')
  const current = useRef<HTMLButtonElement>(null)
  const linkedCast = new Set(bot.lore.map((item) => item.characterId).filter(Boolean))
  useEffect(() => {
    const button = current.current
    if (!button) return
    const list = button.parentElement!
    // Keep the selection in view as the list switches from a strip to a grid.
    // Only scroll the list, preserving the position of the surrounding editor.
    const observer = new ResizeObserver(() => {
      if (list.scrollWidth > list.clientWidth) list.scrollLeft = button.offsetLeft - 5
      const bottom = button.offsetTop + button.offsetHeight
      if (button.offsetTop < list.scrollTop) list.scrollTop = button.offsetTop
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [person?.id, index, term, canMove])

  function importFile(file: File) {
    return run(t('character.file.reading'), async () => {
      checkImportSize('캐릭터', file.size)
      const text = await file.text()
      const data = /\.(txt|md)$/i.test(file.name)
        ? JSON.stringify([{ name: file.name.replace(/\.[^.]+$/, ''), description: text, ...newActivation() }])
        : text
      const list = parseCharacters(data, characters)
      const next = prepareDraft(bot, { ...bot, characters: [...characters, ...list] })
      checkWorkSize({ ...next, baseUpdated: 'updated' in bot ? bot.updated : null })
      append(list)
      notify(t('character.file.importSummary', list.length))
    })
  }
  function download() {
    return run(t('character.file.exporting'), async () => {
      const list = characters.map((c) => ({
        ...c,
        keywords: c.keywords?.map((k) => k.trim()).filter(Boolean),
      }))
      downloadJSON(bot.title, 'characters', exportCharacters(list))
      notify(t('character.file.exportSummary'))
    })
  }
  return (
    <div className="cast-index">
      <div className="cast-add">
        <button
          type="button"
          className="primary"
          onClick={() =>
            append([
              {
                id: crypto.randomUUID(),
                name: '',
                description: '',
                avatar: '',
                enabled: true,
                ...newActivation(),
              },
            ])
          }
        >
          <Plus size={16} />
          {t('character.list.add')}
        </button>
        <button type="button" className="secondary" onClick={addFromLibrary}>
          <BookUser size={16} />
          {t('library.addFromVault')}
        </button>
      </div>
      <label className="cast-search">
        <Search size={15} />
        <input
          type="search"
          aria-label={t('character.list.search')}
          placeholder={t('character.list.searchPlaceholder')}
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
      </label>
      <div className="row cast-order">
        <b>
          {term ? matches.length + ' / ' : ''}
          {t('character.list.total', characters.length)}
        </b>
        <span className="spacer" />
        <button
          className="icon"
          type="button"
          disabled={!canMove || index <= 0}
          title={t('character.list.moveUp')}
          onClick={() => move(index, index - 1)}
        >
          <ArrowUp size={15} />
        </button>
        <button
          className="icon"
          type="button"
          disabled={!canMove || index < 0 || index >= characters.length - 1}
          title={t('character.list.moveDown')}
          onClick={() => move(index, index + 1)}
        >
          <ArrowDown size={15} />
        </button>
      </div>
      <div className="cast-entries">
        {matches.map((c) => (
          <button
            type="button"
            key={c.id}
            ref={c === person ? current : undefined}
            aria-pressed={c === person}
            className={target === c.id ? 'cast-target' : ''}
            onClick={() => select(c.id)}
            draggable
            onDragStart={(e) => {
              dragging.current = c.id
              e.dataTransfer.setData('text/plain', c.id)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(e) => {
              if (dragging.current) {
                e.preventDefault()
                highlight(c.id)
              }
            }}
            onDragEnd={() => {
              dragging.current = ''
              highlight('')
            }}
            onDrop={(e) => {
              if (!dragging.current) return
              e.preventDefault()
              move(
                characters.findIndex((p) => p.id === dragging.current),
                characters.indexOf(c),
              )
              dragging.current = ''
              highlight('')
            }}
          >
            <GripVertical size={13} />
            <span className="cast-face" aria-hidden="true">
              {face(c)}
            </span>
            <span className="cast-label">
              <b>
                <CharacterLabel name={c.name} label={labels.get(c.id)} />
              </b>
              <small>
                {c.group && c.group + ' · '}
                {c.enabled === false
                  ? t('common.disabled')
                  : linkedCast.has(c.id)
                    ? t('character.list.linkedLore')
                    : c.always === false
                      ? activationKeywords(c).length
                        ? t('common.keywords')
                        : t('character.list.noKeywords')
                      : t('library.alwaysInclude')}
              </small>
            </span>
          </button>
        ))}
        {term && !matches.length && <p className="hint">{t('common.noSearchResults')}</p>}
      </div>
      <div className="cast-files">
        <Picker label={t('common.import')} accept=".json,.txt,.md" pick={importFile} />
        <button
          className="secondary"
          type="button"
          title={t('character.list.exportJson')}
          disabled={!characters.length}
          onClick={download}
        >
          <Download size={15} />
          {t('common.export')}
        </button>
      </div>
    </div>
  )
}
