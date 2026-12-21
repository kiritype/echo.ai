import { useRef, useState } from 'react'
import { Copy, Crown, ImagePlus, Images, RefreshCw, Trash2, Users } from 'lucide-react'
import type { Bot, Character } from '../../../shared/types.ts'
import { removeActor } from '../../../shared/characters/actors.ts'
import { releaseCharacterLore } from '../../../shared/works/lore.ts'
import { imageAccept } from '../../shared/api/files.ts'
import { ActorPicker } from '../../vault/characters/ActorPicker.tsx'
import { CharacterActivation } from './CharacterActivation.tsx'
import { CharacterImages } from '../../shared/ui/CharacterImages.tsx'
import { SpeakerAliases } from '../../shared/ui/SpeakerFields.tsx'
import { CharacterGroups } from './CharacterGroups.tsx'
import { NamesakeNotice } from '../../shared/ui/CharacterLabel.tsx'
import { WorkAssets } from '../assets/WorkAssets.tsx'
import { castSelection, CharacterIndex, face, type CharacterIndexControls } from './CharacterIndex.tsx'

type Props = CharacterIndexControls & {
  userName: string
  selected: string
  gallery: boolean
  showGallery: (value: boolean) => void
  change: (patch: Partial<Bot>) => void
  insert: (markup: string) => void
  upload: (file: File) => Promise<string>
}

export function CharacterEditor({
  bot,
  labels,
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
  const nameInput = useRef<HTMLInputElement>(null)
  const avatar = useRef<HTMLInputElement>(null)
  const selection = castSelection(bot, labels, selected, search)
  const { person, primary, index, canMove } = selection
  const label = person?.name.trim() && labels.get(person.id)
  const linkedLore = person ? bot.lore.filter((item) => item.characterId === person.id) : []
  const imageCount = person ? images.filter((i) => !i.retired && i.characterId === person.id).length : 0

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
    const loreWarning = linkedLore.length
      ? ' 연결된 로어 ' + linkedLore.length + '개는 연결을 해제하고 사용을 끕니다. 본문은 유지됩니다.'
      : ''
    if (
      !window.confirm(
        '‘' + (label || '이름 없는 캐릭터') + '’을 목록에서 삭제할까요?' + warning + loreWarning,
      )
    )
      return
    const rest = characters.filter((c) => c !== person)
    if (person.portable) change(removeActor(bot, person.id))
    else
      change({
        characters: rest,
        lore: releaseCharacterLore(bot.lore, person.id),
        images: images.map((i) => (i.characterId === person.id ? { ...i, characterId: undefined } : i)),
      })
    filter('')
    showGallery(false)
    select(rest[Math.min(index, rest.length - 1)]?.id ?? '')
  }
  return (
    <div className="cast-workspace">
      <CharacterIndex
        bot={bot}
        labels={labels}
        select={select}
        query={search}
        search={filter}
        run={run}
        notify={notify}
        selection={selection}
        append={append}
        move={move}
        addFromLibrary={() => openPicker('add')}
      />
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
          {!canMove && (
            <div className="row editor-between">
              <small>현재 편집 중인 인물이 검색 결과에 없습니다.</small>
              <button type="button" className="secondary" onClick={() => filter('')}>
                선택 인물 보기
              </button>
            </div>
          )}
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
          {!!linkedLore.length && (
            <small className="hint">
              연결된 로어 {linkedLore.length}개가 인물 설정과 등장 조건을 대신합니다. 로어북의 고급 설정에서
              연결을 변경할 수 있습니다.
            </small>
          )}
          {!linkedLore.length && label && label !== person.name && (
            <small className="hint">
              <strong>{label}</strong> · 동명이인을 각각 불러오려면 공통 이름을 호출 키워드에서 빼고 서로 다른
              별명을 넣으세요.
            </small>
          )}
          {label === person.name && <NamesakeNotice people={characters} name={person.name} id={person.id} />}
          {gallery ? (
            <CharacterImages
              person={person}
              label={label}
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
                    accept={imageAccept}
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
              <SpeakerAliases
                value={person.speakerAliases}
                change={(speakerAliases) => update({ speakerAliases })}
              />
              <CharacterGroups
                characters={characters}
                labels={labels}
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
              <CharacterActivation person={person} linkedLore={linkedLore} update={update} />
            </>
          )}
        </section>
      )}
    </div>
  )
}
