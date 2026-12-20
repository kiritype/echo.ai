import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ArrowDown, BookUser, Download, GripVertical, Plus, Search } from 'lucide-react'
import {
  activationKeywords,
  characterNameKey,
  newActivation,
  primaryCharacter,
  type Bot,
  type Character,
} from '../../../shared/types.ts'
import { CharacterLabel } from '../../shared/ui/CharacterLabel.tsx'
import { Picker } from '../../shared/ui/FilePicker.tsx'
import { downloadJSON } from '../../shared/api/files.ts'
import { parseCharacters, exportCharacters } from './characterFiles.ts'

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
  const primary = primaryCharacter(bot)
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
  return { person, primary, index, term, matches, canMove }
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
  const { person, primary, index, term, matches, canMove } = selection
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
    return run('등장인물 읽는 중…', async () => {
      if (file.size > 6 * 1024 * 1024)
        throw new Error('6MB 이하의 JSON, TXT 또는 Markdown 파일을 선택하세요.')
      const text = await file.text()
      const data = /\.(txt|md)$/i.test(file.name)
        ? JSON.stringify([{ name: file.name.replace(/\.[^.]+$/, ''), description: text, ...newActivation() }])
        : text
      const list = parseCharacters(data, characters)
      if (new Blob([JSON.stringify({ ...bot, characters: [...characters, ...list] })]).size > 6 * 1024 * 1024)
        throw new Error('작품 정보가 6MB를 넘습니다. 파일을 줄여 주세요.')
      append(list)
      notify('캐릭터 ' + list.length + '명을 추가했습니다. 저장하면 적용됩니다.')
    })
  }
  function download() {
    return run('저장 파일 생성 중…', async () => {
      const list = characters.map((c) => ({
        ...c,
        keywords: c.keywords?.map((k) => k.trim()).filter(Boolean),
      }))
      downloadJSON(bot.title, 'characters', exportCharacters(list))
      notify('이름과 그룹, 설정, 활성화 조건을 내보냈습니다. 이미지는 제외됩니다.')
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
          등장인물 추가
        </button>
        <button type="button" className="secondary" onClick={addFromLibrary}>
          <BookUser size={16} />
          보관함에서 추가
        </button>
      </div>
      <label className="cast-search">
        <Search size={15} />
        <input
          type="search"
          aria-label="등장인물 검색"
          placeholder="이름, 그룹, 키워드, 설정 검색"
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
      </label>
      <div className="row cast-order">
        <b>
          {term ? matches.length + ' / ' : ''}전체 {characters.length}명
        </b>
        <span className="spacer" />
        <button
          className="icon"
          type="button"
          disabled={!canMove || index <= 0}
          title="선택한 캐릭터 위로"
          onClick={() => move(index, index - 1)}
        >
          <ArrowUp size={15} />
        </button>
        <button
          className="icon"
          type="button"
          disabled={!canMove || index < 0 || index >= characters.length - 1}
          title="선택한 캐릭터 아래로"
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
                {primary === c && '대표 · '}
                {c.group && c.group + ' · '}
                {c.enabled === false
                  ? '사용 안 함'
                  : linkedCast.has(c.id)
                    ? '로어북 연동'
                    : c.always === false
                      ? activationKeywords(c).length
                        ? '키워드'
                        : '호출 키워드 없음'
                      : '항상 포함'}
              </small>
            </span>
          </button>
        ))}
        {term && !matches.length && <p className="hint">검색 결과가 없습니다.</p>}
      </div>
      <div className="cast-files">
        <Picker label="가져오기" accept=".json,.txt,.md" pick={importFile} />
        <button
          className="secondary"
          type="button"
          title="캐릭터 설정을 JSON으로 내보내기"
          disabled={!characters.length}
          onClick={download}
        >
          <Download size={15} />
          내보내기
        </button>
      </div>
    </div>
  )
}
