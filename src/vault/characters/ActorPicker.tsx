import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookUser, Check, RefreshCw, Search, Trash2 } from 'lucide-react'
import {
  actorProfile,
  matchesActor,
  checkActor,
  insertActor,
  removeActor,
  type ActorCard,
  type ActorLibrary,
  type ActorOptions,
} from '../../../shared/characters/actors.ts'
import { combinedBot, groupCast } from '../../../shared/characters/cast.ts'
import { renderNames } from '../../../shared/chat/names.ts'
import { cleanAliases, invalidAliases, speakerAliasesHint } from '../../../shared/chat/speakers.ts'
import { SpeakerAliases } from '../../shared/ui/SpeakerFields.tsx'
import { characterNameKey, type Bot, type Character, type Prefs, type Room } from '../../../shared/types.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { CharacterLabel, displayNames, NamesakeNotice } from '../../shared/ui/CharacterLabel.tsx'
import { useLab } from '../../settings/labs/LabContext.tsx'
import { ActivationKeys, type KeySettings } from '../../shared/ui/ActivationKeys.tsx'
import { Modal } from '../../shared/ui/Modal.tsx'

type PickerProps = {
  bot: Bot
  userName: string
  room?: Room
  manage?: boolean
  guestId?: string
  replace?: Character
  locked?: boolean
  save: (next: Bot, id: string) => Promise<void> | void
  close: () => void
}

export function RoomActorDialog({
  close,
  guestId,
  bot,
  room,
  locked,
  save,
}: {
  bot: Bot
  room: Room
  locked: boolean
  close: () => void
  guestId?: string
  save: (patch: Pick<Prefs, 'guestCharacters' | 'guestImages'>) => Promise<void>
}) {
  const { prefs } = room
  async function apply(next: Bot) {
    const people = new Set(bot.characters.map((c) => c.id))
    const images = new Set(bot.images.map((image) => image.id))
    await save({
      guestCharacters: next.characters.filter((c) => !people.has(c.id)),
      guestImages: next.images.filter((image) => !images.has(image.id)),
    })
  }
  return (
    <ActorPicker
      room={room}
      bot={combinedBot(bot, prefs)}
      locked={locked}
      manage={!!guestId}
      guestId={guestId}
      userName={prefs.userName}
      close={close}
      save={apply}
    />
  )
}

// Editing a local copy has to keep working after its source has been changed or deleted.
function localCard(person: Character, bot: Bot): ActorCard {
  return {
    id: person.actorSource?.id ?? person.id,
    version: person.actorSource?.version ?? 1,
    folderId: null,
    name: person.name,
    avatar: person.avatar,
    description: person.description,
    assets: person.assets,
    appearance: '',
    personality: '',
    speech: '',
    examples: '',
    includeName: person.includeName,
    keywords: person.keywords ?? [],
    speakerAliases: person.speakerAliases,
    always: person.always !== false,
    scanTurns: person.scanTurns ?? 3,
    includeOpening: person.includeOpening !== false,
    expressions: bot.images
      .filter((i) => !i.retired && i.characterId === person.id)
      .map((i) => ({
        id: i.expressionId ?? i.id,
        url: i.url,
        description: i.description ?? '',
        outfit: '',
        emotion: '',
      })),
  }
}

export function ActorPicker(props: PickerProps) {
  const { room, replace, manage } = props
  const distinguishNamesakes = useLab('namesakes')
  const [library, loaded] = useState<ActorLibrary>()
  const [attempt, retry] = useState(0)
  const [error, fail] = useState('')
  const [busy, saving] = useState(false)
  const [query, search] = useState('')
  const [folder, filter] = useState('')
  const [choice, choose] = useState('')
  const [edited, dirty] = useState(false)
  const [draft, discard] = useState(0)
  useEffect(() => {
    let current = true
    fail('')
    request<ActorLibrary>('actors').then(
      (result) => current && loaded(result),
      (e) => current && fail(errorText(e)),
    )
    return () => {
      current = false
    }
  }, [attempt])

  function canLeave() {
    return !busy && (!edited || confirm('이 창에서 바꾼 내용을 버릴까요?'))
  }
  function close() {
    if (canLeave()) props.close()
  }
  function reset() {
    fail('')
    if (edited) discard((version) => version + 1)
    dirty(false)
    choose('')
  }
  const term = characterNameKey(query)
  const cards = library?.items ?? []
  const sourceLabels = displayNames(cards, distinguishNamesakes)
  const castLabels = displayNames(props.bot.characters, distinguishNamesakes, room?.prefs.userName)
  const labels = manage ? castLabels : sourceLabels
  const choices = manage
    ? (room?.prefs.guestCharacters ?? [])
    : cards.filter((c) => !folder || (c.folderId ?? 'none') === folder)
  const visible = choices.filter((c) => matchesActor(c, labels.get(c.id), term))
  const selected =
    replace ??
    (props.guestId
      ? visible.find((c) => c.id === props.guestId)
      : (visible.find((c) => c.id === choice) ?? visible[0]))
  const person =
    replace ?? (manage ? room?.prefs.guestCharacters?.find((c) => c.id === selected?.id) : undefined)
  const source = cards.find((c) => c.id === (person ? person.actorSource?.id : selected?.id))
  const title = replace
    ? '원본 업데이트'
    : manage
      ? '방 전용 캐릭터 관리'
      : room
        ? '이 방에 캐릭터 추가'
        : '작품에 캐릭터 추가'
  const missing = replace && !source

  return createPortal(
    <Modal title={title} close={close} width={replace || props.guestId ? 550 : 796}>
      {!library ? (
        error ? (
          <div className="row">
            <span className="error" role="alert">
              {error}
            </span>
            <button type="button" className="secondary" onClick={() => retry(attempt + 1)}>
              다시 읽기
            </button>
          </div>
        ) : (
          <small>보관함을 읽는 중…</small>
        )
      ) : missing || (!choices.length && !folder && !replace) ? (
        <div className="stack actor-empty">
          <BookUser size={32} />
          <b>
            {missing
              ? '보관함에서 원본을 찾지 못했습니다.'
              : manage
                ? '이 방에만 추가한 인물이 없습니다.'
                : '보관함에 캐릭터가 없습니다.'}
          </b>
          <p className="hint">
            {missing
              ? '작품에 저장된 사본은 계속 사용할 수 있습니다.'
              : 'PC의 캐릭터 메뉴에서 먼저 인물을 만들어 주세요.'}
          </p>
          <button type="button" className="secondary" onClick={close}>
            확인
          </button>
        </div>
      ) : (
        <div className="actor-picker">
          <small className="actor-scope">
            {room
              ? '이 채팅방에만 저장합니다. 작품과 다른 방, 보관함 원본은 바뀌지 않습니다.'
              : '작품을 저장하면 모든 채팅방에 적용됩니다. 작품 ZIP에 프로필과 이미지가 포함됩니다.'}
          </small>
          <div className="actor-cols">
            {!replace && !props.guestId && (
              <div className="actor-browser">
                <label className="actor-search">
                  <Search size={15} />
                  <input
                    type="search"
                    aria-label="캐릭터 검색"
                    placeholder="이름, 별칭, 키워드, 프로필 검색"
                    value={query}
                    disabled={busy}
                    onChange={(e) => {
                      if (!canLeave()) return
                      reset()
                      search(e.target.value)
                    }}
                  />
                </label>
                {!manage && library.folders.length > 0 && (
                  <select
                    aria-label="캐릭터 폴더"
                    value={folder}
                    disabled={busy}
                    onChange={(e) => {
                      if (!canLeave()) return
                      reset()
                      filter(e.target.value)
                    }}
                  >
                    <option value="">전체 폴더</option>
                    <option value="none">미분류</option>
                    {library.folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                )}
                <div className="actor-choices">
                  {visible.map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      disabled={busy}
                      aria-pressed={c === selected}
                      onClick={() => {
                        if (c === selected || !canLeave()) return
                        reset()
                        choose(c.id)
                      }}
                    >
                      <span className="cast-face">
                        {c.avatar ? <img src={c.avatar} loading="lazy" alt="" /> : Array.from(c.name)[0]}
                      </span>
                      <span className="cast-label">
                        <b>
                          <CharacterLabel name={c.name} label={labels.get(c.id)} />
                        </b>
                        <small>
                          {'expressions' in c
                            ? '이미지 ' + (c.expressions.length + (c.assets?.length ?? 0)) + '장'
                            : c.group || '미분류'}{' '}
                          · {c.always === false ? '키워드' : '항상 포함'}
                        </small>
                      </span>
                      {c === selected && <Check size={16} />}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {selected && (source || person) ? (
              <ActorForm
                {...props}
                key={selected.id + '-' + draft}
                close={close}
                source={source}
                sourceLabel={source && sourceLabels.get(source.id)}
                person={person}
                personLabel={person && castLabels.get(person.id)}
                busy={busy}
                saving={saving}
                dirty={() => dirty(true)}
                dismiss={props.close}
              />
            ) : (
              <small>검색 결과가 없습니다.</small>
            )}
          </div>
        </div>
      )}
    </Modal>,
    document.body,
  )
}

function ActorForm({
  bot,
  userName,
  room,
  person,
  source,
  personLabel,
  sourceLabel,
  manage,
  locked,
  save,
  close,
  dismiss,
  busy,
  saving,
  dirty,
}: PickerProps & {
  person?: Character
  source?: ActorCard
  personLabel?: string
  sourceLabel?: string
  busy: boolean
  saving: (value: boolean) => void
  dirty: () => void
  dismiss: () => void
}) {
  const distinguishNamesakes = useLab('namesakes')
  const groups = useId()
  const [refresh, setRefresh] = useState(!manage)
  // Promoted room characters have no library original to edit. Keep deleted
  // library copies on their existing path, even when the source cannot load.
  const localProfile = !!room && !!manage && !!person && !person.actorSource
  const [description, setDescription] = useState(person?.description ?? '')
  const [error, fail] = useState('')
  const [options, setOptions] = useState<ActorOptions>({
    name: person?.name ?? source!.name,
    group: person?.group ?? '',
    role: person?.role ?? '',
    expressionMode: person?.expressionMode ?? 'auto',
  })
  // Refreshing a profile must not overwrite a copy's local trigger rules or aliases.
  // An omitted includeName belongs to a legacy copy, even if its source now has a value.
  const [keys, setKeys] = useState<KeySettings>(() => {
    const current = person ?? source!
    return { includeName: current.includeName, keywords: current.keywords ?? [] }
  })
  const card = refresh && source ? source : localCard(person!, bot)
  const [speakerAliases, setAliases] = useState(() => (person ?? source!).speakerAliases)
  const copy = {
    ...card,
    ...keys,
    description: localProfile ? description : card.description,
    speakerAliases: cleanAliases(speakerAliases),
  }
  const linked = !!person && bot.lore.some((entry) => entry.characterId === person.id)
  function changeAliases(value: string[]) {
    dirty()
    setAliases(value)
    fail('')
  }
  function changeKeys(value: KeySettings) {
    dirty()
    setKeys(value)
    fail('')
  }
  const local = {
    ...options,
    name: options.name.trim(),
    group: options.group.trim(),
    role: options.role.trim(),
  }
  const { prefs } = room ?? {}
  const prompt = prefs
    ? [
        bot.prompt,
        prefs.guidance,
        prefs.note,
        ...prefs.notes.filter((n) => n.enabled).map((n) => n.content),
      ].join('\n')
    : bot.prompt
  const { errors, warnings, imagesAllowed } = checkActor(
    { ...bot, prompt },
    copy,
    local,
    userName,
    person?.id,
    distinguishNamesakes,
  )
  if (characterNameKey(local.group) === '미분류')
    errors.push('그룹을 지정하지 않으려면 입력란을 비워 주세요.')
  if (copy.keywords.some((word) => word.length > 100)) errors.push('각 키워드를 100자 이내로 줄여 주세요.')
  if (invalidAliases(speakerAliases)) errors.push(speakerAliasesHint)
  const preview = [local.role, refresh ? actorProfile(copy) : copy.description]
    .filter(Boolean)
    .map((value) => renderNames(value, { title: bot.title, userName, self: local.name }))
    .join('\n\n')
  const labels = room ? '이 방' : '이 작품'
  const count = card.expressions.length + (card.assets?.length ?? 0)

  function update(patch: Partial<ActorOptions>) {
    dirty()
    setOptions({ ...options, ...patch })
    fail('')
  }
  async function commit(remove = false) {
    if (busy || locked || (!remove && errors.length)) return
    if (remove && !confirm('이 방에서 ‘' + personLabel + '’을 뺄까요? 기존 대화와 이미지는 유지됩니다.'))
      return
    saving(true)
    fail('')
    try {
      let next: Bot
      if (remove && person) next = removeActor(bot, person.id)
      else if (!refresh && person) {
        next = {
          ...bot,
          characters: bot.characters.map((c) =>
            c.id === person.id
              ? {
                  ...c,
                  ...local,
                  description: copy.description,
                  group: local.group || undefined,
                  ...keys,
                  speakerAliases: copy.speakerAliases,
                }
              : c,
          ),
        }
      } else next = insertActor(bot, copy, local, person?.id)
      await save(next, person?.id ?? next.characters.at(-1)!.id)
      dismiss()
    } catch (e) {
      fail(errorText(e))
    } finally {
      saving(false)
    }
  }
  return (
    <div className="actor-details">
      <fieldset disabled={busy || locked} className="actor-scroll stack">
        <div className="actor-heading row">
          <span className="cast-face">
            {card.avatar ? <img src={card.avatar} alt="" /> : Array.from(card.name)[0]}
          </span>
          <span>
            <b>{refresh ? sourceLabel : personLabel}</b>
            <small>
              {localProfile
                ? '방 전용 캐릭터'
                : (refresh ? '보관함 원본' : '방 전용 사본') + ' v' + card.version}
              {' · '}
              {linked ? '로어북 연동' : card.always ? '항상 포함' : '최근 ' + card.scanTurns + '턴 검색'}
            </small>
          </span>
        </div>
        {person && (
          <div className="actor-revision stack">
            {refresh && personLabel !== person.name && <strong>업데이트할 사본 · {personLabel}</strong>}
            {!refresh && source && sourceLabel !== source.name && (
              <strong>연결된 원본 · {sourceLabel}</strong>
            )}
            <small>
              {!source
                ? person?.actorSource
                  ? '보관함 원본이 삭제됐습니다. 이 사본은 계속 수정할 수 있습니다.'
                  : '이 방에서 등록한 인물입니다.'
                : refresh
                  ? '사본 v' +
                    person.actorSource?.version +
                    '의 마크다운, 사진, 활성화 방식, 검색 범위와 연결 이미지를 원본 v' +
                    source.version +
                    '으로 교체합니다. 사본의 이름, 대사 인식용 별칭과 호출 키워드는 유지합니다.'
                  : '보관함 원본 v' + source.version + ' · 원본 변경은 직접 적용할 때만 반영됩니다.'}
            </small>
            {manage && source && source.version !== person.actorSource?.version && (
              <button type="button" className="secondary" onClick={() => setRefresh(!refresh)}>
                <RefreshCw size={14} />
                {refresh ? '사본 그대로 사용' : '최신 원본 미리보기'}
              </button>
            )}
          </div>
        )}
        {!distinguishNamesakes && (
          <NamesakeNotice people={bot.characters} name={local.name} id={person?.id} />
        )}
        {warnings.map((text) => (
          <p className="actor-warning" key={text}>
            {text}
          </p>
        ))}
        <div className="fields">
          <label className="field">
            {labels}의 이름
            <input value={options.name} maxLength={100} onChange={(e) => update({ name: e.target.value })} />
          </label>
          <label className="field">
            소속 그룹
            <input
              list={groups}
              value={options.group}
              placeholder="선택 또는 새 그룹 입력"
              maxLength={40}
              onChange={(e) => update({ group: e.target.value })}
            />
            <datalist id={groups}>
              {groupCast(bot.characters)
                .filter((g) => g.key)
                .map((g) => (
                  <option key={g.key} value={g.name} />
                ))}
            </datalist>
          </label>
        </div>
        {localProfile && (
          <label className="field">
            이 방의 프로필
            <textarea
              rows={4}
              value={description}
              maxLength={70000}
              placeholder="성격, 배경, 말투 등 기억할 특징을 적어 주세요."
              onChange={(e) => {
                dirty()
                setDescription(e.target.value)
                fail('')
              }}
            />
          </label>
        )}
        <label className="field">
          {labels}의 배역
          <textarea
            rows={2}
            value={options.role}
            placeholder="예) 방송국의 신입 작가. 진행자와는 오랜 친구다."
            maxLength={3000}
            onChange={(e) => update({ role: e.target.value })}
          />
        </label>
        <SpeakerAliases value={speakerAliases} change={changeAliases} />
        {refresh && person && source && (
          <button
            type="button"
            className="secondary"
            onClick={() => changeAliases(source.speakerAliases ?? [])}
          >
            원본의 대사 인식용 별칭 적용
          </button>
        )}
        {linked ? (
          <small>이 인물은 연결된 로어북의 활성화 조건을 따릅니다.</small>
        ) : (
          <>
            <ActivationKeys
              name={local.name}
              keywords={keys.keywords}
              includeName={keys.includeName}
              always={card.always}
              change={changeKeys}
            />
            {refresh && person && source && (
              <button
                type="button"
                className="secondary"
                onClick={() => changeKeys({ includeName: source.includeName, keywords: source.keywords })}
              >
                원본의 호출 키워드 적용
              </button>
            )}
          </>
        )}
        {count > 0 && (
          <div className="stack actor-expressions">
            <label className="row">
              <input
                type="checkbox"
                checked={options.expressionMode !== 'off'}
                onChange={(e) => update({ expressionMode: e.target.checked ? 'auto' : 'off' })}
              />
              작품이 허용할 때 이미지 사용 · {count}장
            </label>
            {!!card.assets?.length && (
              <small>
                마크다운에 이미지 {card.assets.length}장이 연결돼 있습니다.
                {!room && ' 작품 ZIP에 포함되므로 공유 전에 확인하세요.'}
              </small>
            )}
            {card.expressions.length > 0 && (
              <div className="actor-pictures" data-active={imagesAllowed}>
                {card.expressions.map((exp) => {
                  const title = [exp.outfit, exp.emotion, exp.description].filter(Boolean).join(' · ')
                  return (
                    <figure key={exp.id} title={title}>
                      <img loading="lazy" src={exp.url} alt={title} />
                      <figcaption>{exp.emotion || exp.description}</figcaption>
                    </figure>
                  )
                })}
              </div>
            )}
            <small>
              {imagesAllowed
                ? '모델에는 이미지 경로나 표정 설명을 보내고, 그림은 앱에서 표시합니다.'
                : '현재 설정에서는 텍스트만 사용합니다.'}
            </small>
          </div>
        )}
        {person && local.name !== person.name && (
          <small>이름을 바꿔도 이 인물의 관계는 유지됩니다. 이전 대화와 요약의 이름은 바뀌지 않습니다.</small>
        )}
        <details className="actor-profile" open>
          <summary>
            인물 설정 미리보기 · 약 {Math.ceil(new Blob([preview]).size / 3).toLocaleString()}토큰
          </summary>
          <p>{preview || '설명이 없습니다.'}</p>
        </details>
        {!localProfile && (
          <small>
            대화와 기억은 가져오지 않습니다. 작품과 충돌하는 내용은 배역에서 조정하고 채팅의 컨텍스트에서 최종
            입력을 확인하세요.
          </small>
        )}
      </fieldset>
      {(error || errors.length > 0) && (
        <div className="error" role="alert">
          {error || errors.join(' ')}
        </div>
      )}
      <div className="actor-actions row">
        {manage && (
          <button
            type="button"
            className="actor-remove"
            disabled={busy || locked}
            onClick={() => commit(true)}
          >
            <Trash2 size={14} />
            방에서 제외
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="secondary" disabled={busy} onClick={close}>
          취소
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || locked || !!errors.length}
          onClick={() => commit()}
        >
          {busy
            ? '저장 중…'
            : person
              ? refresh
                ? '원본으로 업데이트'
                : '이 방에 저장'
              : room
                ? '이 방에 추가'
                : '작품에 추가'}
        </button>
      </div>
    </div>
  )
}
