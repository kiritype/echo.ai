import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowDown,
  BookUser,
  Copy,
  Crown,
  Download,
  GripVertical,
  ImagePlus,
  Images,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
} from 'lucide-react'
import { characterNameKey, primaryCharacter, type Bot, type Character } from '../shared.ts'
import { removeActor } from '../actors.ts'
import { ActorPicker } from './ActorPicker.tsx'
import { CharacterImages } from './CharacterImages.tsx'
import { CharacterGroups } from './CharacterGroups.tsx'
import { WorkAssets } from './WorkAssets.tsx'
import { Picker, downloadJSON } from './EditorFiles.tsx'
import { parseCharacters, exportCharacters } from './characterFiles.ts'
import './character-editor.css'

type Props = {
  bot: Bot
  userName: string
  selected: string
  select: (id: string) => void
  query: string
  search: (text: string) => void
  gallery: boolean
  showGallery: (value: boolean) => void
  change: (patch: Partial<Bot>) => void
  insert: (markup: string) => void
  upload: (file: File) => Promise<string>
  run: (label: string, work: () => Promise<void>) => Promise<void>
  notify: (message: string) => void
}

function copyName(person: Character, characters: Character[]) {
  const name = person.name.trim() || '캐릭터'
  for (let i = 1; ; i++) {
    const suffix = ' 복사본' + (i === 1 ? '' : ' ' + i)
    const candidate = name.slice(0, 100 - suffix.length) + suffix
    if (!characters.some((c) => characterNameKey(c.name) === characterNameKey(candidate))) return candidate
  }
}

function face(c: Character) {
  return c.avatar ? (
    <img src={c.avatar} alt="" draggable={false} />
  ) : (
    <span>{Array.from(c.name.trim())[0] || '?'}</span>
  )
}

export function CharacterEditor({
  bot,
  userName,
  selected,
  select,
  query: search,
  search: filter,
  gallery,
  showGallery,
  change,
  insert,
  upload,
  run,
  notify,
}: Props) {
  const { characters, images } = bot
  const [picker, openPicker] = useState<'add' | 'refresh'>()
  const dragging = useRef('')
  const [target, highlight] = useState('')
  const current = useRef<HTMLButtonElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const avatar = useRef<HTMLInputElement>(null)
  const person = characters.find((c) => c.id === selected) ?? characters[0]
  const index = characters.indexOf(person)
  const primary = primaryCharacter(bot)
  const imageCount = person ? images.filter((i) => !i.retired && i.characterId === person.id).length : 0
  const invalidKeyword = person?.keywords?.some((k) => k.trim().length > 100)
  const keywordField = person && (
    <label className="field">
      추가 키워드
      <input
        aria-invalid={invalidKeyword}
        value={person.keywords?.join(',') ?? ''}
        placeholder="별명, 직책, 장소"
        onChange={(e) => update({ keywords: e.target.value.split(',') })}
      />
      {invalidKeyword ? (
        <small role="alert">각 키워드를 100자 이내로 줄여 주세요.</small>
      ) : (
        <small>이름은 자동으로 검색합니다. 키워드는 쉼표로 구분하세요.</small>
      )}
    </label>
  )
  const term = search.trim().toLowerCase()
  const matches = term
    ? characters.filter((c) =>
        [c.name, c.group ?? '', ...(c.keywords ?? []), c.description, c.role ?? ''].some((s) =>
          s.toLowerCase().includes(term),
        ),
      )
    : characters
  const canMove = matches.includes(person)
  useEffect(() => {
    const button = current.current
    if (button) button.parentElement!.scrollLeft = button.offsetLeft - 5
  }, [person?.id, index, term])
  function update(patch: Partial<Character>) {
    change({ characters: characters.map((c) => (c === person ? { ...c, ...patch } : c)) })
  }
  function append(list: Character[]) {
    filter('')
    showGallery(false)
    change({ characters: [...characters, ...list] })
    select(list[0].id)
    requestAnimationFrame(() => nameInput.current?.select())
  }
  function move(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || to >= characters.length) return
    const ordered = characters.slice()
    const [item] = ordered.splice(from, 1)
    ordered.splice(to, 0, item)
    change({ characters: ordered })
    select(item.id)
    filter('')
  }
  function remove() {
    const warning = person.portable
      ? ' 이전 대화와 이미지는 유지됩니다. 보관함 원본은 바뀌지 않습니다.'
      : imageCount
        ? ' 연결된 이미지 ' + imageCount + '장은 작품 공통으로 전환됩니다.'
        : ''
    if (
      !window.confirm('‘' + (person.name.trim() || '이름 없는 캐릭터') + '’을 목록에서 삭제할까요?' + warning)
    )
      return
    const rest = characters.filter((c) => c !== person)
    if (person.portable) change(removeActor(bot, person.id))
    else
      change({
        characters: rest,
        images: images.map((i) => (i.characterId === person.id ? { ...i, characterId: undefined } : i)),
      })
    filter('')
    showGallery(false)
    select(rest[Math.min(index, rest.length - 1)]?.id ?? '')
  }
  function importFile(file: File) {
    return run('등장인물 읽는 중…', async () => {
      if (file.size > 6 * 1024 * 1024)
        throw new Error('6MB 이하의 JSON, TXT 또는 Markdown 파일을 선택하세요.')
      const text = await file.text()
      const data = /\.(txt|md)$/i.test(file.name)
        ? JSON.stringify([{ name: file.name.replace(/\.[^.]+$/, ''), description: text }])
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
    <div className="cast-workspace">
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
                  always: true,
                },
              ])
            }
          >
            <Plus size={16} />
            등장인물 추가
          </button>
          <button type="button" className="secondary" onClick={() => openPicker('add')}>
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
                <b>{c.name.trim() || '이름 없음'}</b>
                <small>
                  {primary === c && '대표 · '}
                  {c.group && c.group + ' · '}
                  {c.enabled === false ? '사용 안 함' : c.always === false ? '키워드' : '항상 포함'}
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
      {picker && (
        <ActorPicker
          bot={bot}
          userName={userName}
          replace={picker === 'refresh' ? person : undefined}
          close={() => openPicker(undefined)}
          save={(next, id) => {
            change({ characters: next.characters, images: next.images })
            filter('')
            select(id)
            showGallery(false)
            notify('작품을 저장하면 모든 채팅방에 적용됩니다.')
          }}
        />
      )}
      {person && !canMove && (
        <div className="row editor-between">
          <small>현재 편집 중인 인물이 검색 결과에 없습니다.</small>
          <button type="button" className="secondary" onClick={() => filter('')}>
            선택 인물 보기
          </button>
        </div>
      )}
      {!person ? (
        <div className="cast-empty">
          <Users size={32} strokeWidth={1.5} />
          <b>첫 등장인물을 추가해 보세요</b>
          <p className="hint">
            인물마다 성격과 말투, 등장 조건, 이미지를 설정할 수 있어요.
            <br />
            JSON으로 여러 명을 한 번에 가져오거나 TXT, Markdown 파일로 한 명씩 추가할 수 있습니다.
          </p>
        </div>
      ) : (
        <section className="stack cast-form" aria-label="선택한 캐릭터">
          <div className="row cast-tabs">
            <button type="button" aria-pressed={!gallery} onClick={() => showGallery(false)}>
              캐릭터 설정
            </button>
            <button type="button" aria-pressed={gallery} onClick={() => showGallery(true)}>
              <Images size={15} />
              이미지 {imageCount}
            </button>
            <span className="spacer" />
            <button
              type="button"
              className="icon"
              title="캐릭터 복제"
              onClick={() =>
                append([
                  {
                    ...person,
                    actorSource: undefined,
                    id: crypto.randomUUID(),
                    name: copyName(person, characters),
                  },
                ])
              }
            >
              <Copy size={16} />
            </button>
            <button type="button" className="icon" title="캐릭터 삭제" onClick={remove}>
              <Trash2 size={16} />
            </button>
          </div>
          {gallery ? (
            <CharacterImages
              person={person}
              images={images}
              change={(images) => change({ images })}
              insert={insert}
              upload={upload}
            />
          ) : (
            <>
              <div className="row cast-profile">
                <div>
                  <input
                    ref={avatar}
                    type="file"
                    hidden
                    aria-label="아바타 파일"
                    accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file)
                        void upload(file)
                          .then((avatar) => update({ avatar }))
                          .catch(() => {})
                    }}
                  />
                  <button
                    className="cast-face cast-avatar"
                    type="button"
                    aria-label={person.avatar ? '아바타 교체' : '아바타 추가'}
                    title={person.avatar ? '아바타 교체' : '아바타 추가'}
                    onClick={() => avatar.current?.click()}
                  >
                    {face(person)}
                    <ImagePlus size={21} />
                  </button>
                  {person.avatar && (
                    <button type="button" className="cast-clear" onClick={() => update({ avatar: '' })}>
                      아바타 삭제
                    </button>
                  )}
                </div>
                <div className="field spacer">
                  <div className="row editor-between">
                    <label htmlFor="cast-name">캐릭터 이름</label>
                    {primary === person ? (
                      <span className="cast-primary">
                        <Crown size={14} />
                        {'대표 · {{char}}'}
                      </span>
                    ) : (
                      !person.portable &&
                      person.enabled !== false && (
                        <button type="button" className="cast-primary" onClick={() => move(index, 0)}>
                          <Crown size={14} />
                          대표로 지정
                        </button>
                      )
                    )}
                  </div>
                  <input
                    id="cast-name"
                    ref={nameInput}
                    value={person.name}
                    maxLength={100}
                    placeholder="이름을 입력하세요"
                    onChange={(e) => update({ name: e.target.value })}
                  />
                </div>
              </div>
              <CharacterGroups
                characters={characters}
                person={person}
                change={(characters) => change({ characters })}
              />
              {person.portable && (
                <div className="actor-work stack">
                  <div className="row editor-between">
                    <b>{person.actorSource ? '보관함 사본 v' + person.actorSource.version : '작품 사본'}</b>
                    {person.actorSource && (
                      <button type="button" className="secondary" onClick={() => openPicker('refresh')}>
                        <RefreshCw size={14} />
                        원본 업데이트
                      </button>
                    )}
                  </div>
                  <label className="field">
                    이 작품의 배역
                    <textarea
                      id="cast-role"
                      rows={2}
                      placeholder="작품에서 맡을 직업, 소속, 관계 등을 입력하세요."
                      maxLength={3000}
                      value={person.role ?? ''}
                      onChange={(e) => update({ role: e.target.value })}
                    />
                  </label>
                  <WorkAssets
                    key={person.id}
                    fieldId="cast-role"
                    text={person.role ?? ''}
                    assets={person.assets}
                    change={(assets, role) => update({ assets, role: role ?? person.role })}
                  />
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={person.expressionMode !== 'off'}
                      onChange={(e) => update({ expressionMode: e.target.checked ? 'auto' : 'off' })}
                    />
                    작품이 허용할 때 이미지 사용
                  </label>
                  <small>
                    {'{{self}}는 이 인물의 이름으로 바뀝니다. 사본은 작품 대표로 지정되지 않습니다.'}
                  </small>
                </div>
              )}
              <div className="field">
                <div className="row editor-between">
                  <label htmlFor="cast-profile">인물 설정</label>
                  <small>
                    {person.description.length.toLocaleString('ko-KR')}자 ·{' '}
                    {new Blob([person.description]).size.toLocaleString('ko-KR')} B
                  </small>
                </div>
                <textarea
                  id="cast-profile"
                  rows={9}
                  value={person.description}
                  maxLength={100000}
                  placeholder={
                    '성격, 말투, 행동 동기와 다른 인물과의 관계를 작성하세요.\nMarkdown을 사용할 수 있어요.'
                  }
                  onChange={(e) => update({ description: e.target.value })}
                />
                <WorkAssets
                  key={person.id}
                  fieldId="cast-profile"
                  text={person.description}
                  assets={person.assets}
                  change={(assets, description) =>
                    update({ assets, description: description ?? person.description })
                  }
                />
              </div>
              <div className="cast-activation field">
                <div className="row editor-between">
                  <b>프롬프트에 포함할 조건</b>
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={person.enabled !== false}
                      onChange={(e) => update({ enabled: e.target.checked })}
                    />
                    사용
                  </label>
                </div>
                {invalidKeyword && (person.enabled === false || person.always !== false) && keywordField}
                {person.enabled === false ? (
                  <p className="hint">
                    인물 설정과 연결된 이미지 지침을 보내지 않습니다. 기존 대화와 기억은 유지됩니다.
                  </p>
                ) : (
                  <>
                    <div className="cast-modes">
                      <button
                        type="button"
                        aria-pressed={person.always !== false}
                        onClick={() => update({ always: true })}
                      >
                        항상 포함
                      </button>
                      <button
                        type="button"
                        aria-pressed={person.always === false}
                        onClick={() => update({ always: false })}
                      >
                        키워드로 활성화
                      </button>
                    </div>
                    {person.always === false ? (
                      <div className="stack cast-rules">
                        {keywordField}
                        <label className="field">
                          최근 대화 탐색 범위 · {person.scanTurns ?? 3}턴
                          <input
                            type="range"
                            min={1}
                            max={20}
                            value={person.scanTurns ?? 3}
                            onChange={(e) => update({ scanTurns: +e.target.value })}
                          />
                        </label>
                        <label className="row">
                          <input
                            type="checkbox"
                            checked={person.includeOpening !== false}
                            onChange={(e) => update({ includeOpening: e.target.checked })}
                          />
                          탐색 범위 안의 첫 메시지도 검색
                        </label>
                        <small>
                          현재 입력과 최근 대화에서 이름 또는 키워드가 나오면 설정과 이미지 지침을 포함합니다.
                        </small>
                      </div>
                    ) : (
                      <small>매번 대화 모델에 이 인물의 설정을 보냅니다.</small>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  )
}
