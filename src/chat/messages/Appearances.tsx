import { useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  BookUser,
  Brush,
  Check,
  ChevronRight,
  LockKeyhole,
  Plus,
  Sparkles,
  Trash2,
  UserRound,
  Network,
} from 'lucide-react'
import type { AppearanceChange, AppearancePerson } from '../../../labs/illustrations/appearance.ts'
import { characterNameKey, type Bot, type Room } from '../../../shared/types.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
import { Portrait } from '../../shared/ui/Portrait.tsx'
import { displayNames } from '../../shared/ui/CharacterLabel.tsx'
import { useLab } from '../../settings/labs/LabContext.tsx'
import { AppearanceField } from './AppearanceField.tsx'
import { appearanceError, appearanceText } from './appearanceTags.ts'
import { AppearancePreview } from './AppearancePreview.tsx'
import { PersonRelations } from './PersonRelations.tsx'
import { PersonProfile } from './PersonProfile.tsx'

export type AppearanceState = 'clean' | 'dirty' | 'busy'
type DrawEntry = { scene: string; turnId: string; preferred?: string; onChange: () => void }
export type PeopleEntry = { subject?: string; draw?: DrawEntry }
export type OpenPeople = (entry: PeopleEntry) => void
type Props = {
  entry: PeopleEntry
  room: Room
  bot: Bot
  remote: boolean
  locked: boolean
  illustrations: boolean
  scene: string
  positive: string
  castError: string
  editWork: () => void
  editPersona: () => void
  editGuest: (id: string) => void
  addGuest: () => void
  toggle: (ids: string[], enabled: boolean) => Promise<void>
  openGraph: () => void
  onState: (state: AppearanceState) => void
  change: (room: Room) => void
  close: () => void
}
type Draft = { base: AppearancePerson; value: string }
const blank: AppearancePerson = { name: '', subject: 'new', kind: 'npc', active: true }
const kinds = { cast: '작품 인물', persona: '페르소나', npc: '대화 중 등장' }
const tabs = [
  { key: 'info', label: '기본 정보', Icon: UserRound },
  { key: 'look', label: '그림 외형', Icon: Brush },
  { key: 'links', label: '관계', Icon: Network },
] as const
type Tab = (typeof tabs)[number]['key']

export function Appearances({
  openPeople,
  disabled,
  ...draw
}: DrawEntry & { openPeople?: OpenPeople; disabled: boolean }) {
  return (
    <button
      type="button"
      className="secondary appearance-open"
      aria-haspopup="dialog"
      disabled={disabled}
      onClick={() => openPeople?.({ draw })}
    >
      <Brush size={17} />
      인물 관리 · 그림 외형
    </button>
  )
}

function Avatar({ person }: { person: AppearancePerson }) {
  return (
    <Portrait
      bot={{ title: person.name || '+', cover: person.avatar || '' }}
      className={'appearance-avatar ' + person.kind}
    />
  )
}

function source(person: AppearancePerson) {
  if (!person.revision) return '저장한 외형 없음'
  if (person.manual) return '직접 저장'
  if (person.turn === undefined) return '자동 저장'
  return (person.turn === 0 ? '첫 인사' : person.turn + '턴') + '에서 자동 저장'
}

export function PeopleManager(props: Props) {
  const { room, bot, entry, positive, illustrations, onState, close } = props
  const { draw } = entry
  const path = 'rooms/' + room.id
  const [tab, chooseTab] = useState<Tab>(draw ? 'look' : 'info')
  const [profileDirty, markProfile] = useState(false)
  const [rows, setRows] = useState<AppearancePerson[]>()
  const [selected, select] = useState(entry.subject ?? '')
  const [mode, setMode] = useState<'tags' | 'text'>('tags')
  const [drafts, setDrafts] = useState(new Map<string, Draft>())
  const [newName, rename] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, fail] = useState('')
  const [notice, announce] = useState('')
  const [reload, refresh] = useState(0)
  const [query, search] = useState('')
  const [updating, setUpdating] = useState(false)
  const state = saving ? 'busy' : profileDirty || drafts.size || newName.trim() ? 'dirty' : 'clean'
  const locked = saving || props.locked || updating
  const names = displayNames(bot.characters, useLab('namesakes'), room.prefs.userName)
  const cast = new Map(bot.characters.map((c) => ['cast:' + c.id, c]))
  const guests = new Set(room.prefs.guestCharacters?.map((c) => 'cast:' + c.id))
  const kind = (p: AppearancePerson) => (guests.has(p.subject) ? '방 전용' : kinds[p.kind])
  function label(p: AppearancePerson) {
    const character = cast.get(p.subject)
    return (character && names.get(character.id)) || p.name
  }

  useLayoutEffect(() => {
    onState(state)
    return () => onState('clean')
  }, [state, onState])

  useEffect(() => {
    const ac = new AbortController()
    setUpdating(true)
    request<AppearancePerson[]>(
      path +
        (illustrations
          ? '/appearance-roster' + (draw ? '?turnId=' + encodeURIComponent(draw.turnId) : '')
          : '/people'),
      undefined,
      ac.signal,
    )
      .then((items) => {
        if (ac.signal.aborted) return
        setRows(items)
        fail('')
      })
      .catch((e) => {
        if (!ac.signal.aborted) fail(errorText(e))
      })
      .finally(() => {
        if (!ac.signal.aborted) setUpdating(false)
      })
    return () => ac.abort()
  }, [path, reload, illustrations, room.updated, draw])

  // A draft keeps the revision it started with, even after a different person is saved.
  const list = rows?.slice() ?? []
  for (const { base } of drafts.values())
    if (base.subject !== blank.subject && !list.some((r) => r.subject === base.subject)) list.push(base)
  const active =
    (draw &&
      (list.find((r) => r.inScene && r.name === draw.preferred) ??
        list.find((r) => r.inScene && r.kind !== 'persona') ??
        list.find((r) => r.inScene))) ??
    list.find((r) => r.kind === 'cast' && r.active)
  const person =
    selected === blank.subject
      ? blank
      : (list.find((r) => r.subject === selected) ?? active ?? list.find((r) => r.active) ?? list[0] ?? blank)
  const { subject } = person
  const character = cast.get(subject)
  const participating = !!character && !room.prefs.disabledCharacterIds?.includes(character.id)
  const adding = subject === blank.subject
  const section = adding ? 'look' : tab === 'look' && !illustrations ? 'info' : tab
  const name = adding ? newName.trim() : person.name
  const draft = drafts.get(subject)
  const value = draft?.value ?? person.tags ?? ''
  const tags = appearanceText(value)
  const conflict =
    !!draft &&
    !adding &&
    (!rows?.some((r) => r.subject === subject) || draft.base.revision !== person.revision)
  const term = characterNameKey(query)
  const matching = list.filter((r) => {
    const c = cast.get(r.subject)
    return (
      !term ||
      [r.name, label(r), c?.group, ...(c?.keywords ?? []), ...(c?.speakerAliases ?? [])].some(
        (t) => t && characterNameKey(t).includes(term),
      )
    )
  })
  const groups = ['페르소나', '작품 인물', '방 전용', '대화 중 등장'].map((title) => ({
    title,
    members: matching.filter((p) => kind(p) === title),
  }))
  const changed = !!draft || (adding && !!newName)
  const duplicate = adding && !!name && list.some((r) => characterNameKey(r.name) === characterNameKey(name))
  const editable = person.active && !conflict
  const canSave = editable && changed && name && !duplicate && tags !== person.tags && !appearanceError(value)
  function leaveProfile() {
    return !profileDirty || confirm('등록하기 위해 작성한 프로필을 버릴까요?')
  }
  function pick(id: string, next: Tab = tab) {
    if (saving || ((id !== subject || next !== section) && !leaveProfile())) return
    select(id)
    chooseTab(id === blank.subject ? 'look' : next)
    announce('')
    fail('')
  }
  async function promote(data: { target: 'room' | 'vault'; role: string; description: string }) {
    setSaving(true)
    fail('')
    announce('')
    try {
      const result = await request<
        { target: 'room'; id: string; room: Room } | { target: 'vault'; id: string }
      >(path + '/people/promote', {
        ...data,
        subject,
        name,
        baseUpdated: room.updated,
      })
      if (result.target === 'room') {
        props.change(result.room)
        select('cast:' + result.id)
        search('')
        announce('‘' + name + '’을 이 방의 캐릭터로 등록했습니다.')
      } else announce('‘' + name + '’을 보관함에 저장했습니다.')
    } catch (e) {
      fail(errorText(e))
      throw e
    } finally {
      setSaving(false)
    }
  }
  function edit(next: string) {
    const copy = new Map(drafts)
    if (next === (person.tags ?? '')) copy.delete(subject)
    else copy.set(subject, { base: draft?.base ?? person, value: next })
    setDrafts(copy)
    select(subject)
    announce('')
  }
  function discard() {
    const copy = new Map(drafts)
    copy.delete(subject)
    setDrafts(copy)
    if (adding) rename('')
    announce('')
    fail('')
  }
  function exit(next?: () => void) {
    if (saving || (state === 'dirty' && !confirm('저장하지 않은 인물 정보와 외형 변경을 버릴까요?'))) return
    close()
    next?.()
  }
  async function submit(remove = false) {
    if (locked || conflict || (!remove && !canSave)) return
    if (remove && (!person.revision || !confirm('이 방에서 ‘' + name + '’의 외형 태그를 삭제할까요?'))) return
    const command: AppearanceChange = remove
      ? { op: 'delete', revision: person.revision! }
      : person.revision
        ? { op: 'edit', revision: person.revision, tags }
        : { op: 'add', name, tags, subject: adding ? undefined : subject }
    setSaving(true)
    fail('')
    announce('')
    try {
      const items = await request<AppearancePerson[]>(path + '/appearances?view=roster', command)
      setRows(items)
      discard()
      const id = adding
        ? items.find((r) => r.active && characterNameKey(r.name) === characterNameKey(name))?.subject
        : subject
      select(id ?? '')
      search('')
      announce('‘' + name + '’ 외형을 ' + (remove ? '삭제했습니다.' : '이 방에 저장했습니다.'))
      draw?.onChange()
    } catch (e) {
      fail(errorText(e))
    } finally {
      setSaving(false)
    }
  }
  const warning = error && (
    <div role="alert" className="error appearance-error">
      {error}
      <button
        type="button"
        className="secondary"
        disabled={saving}
        onClick={() => {
          fail('')
          refresh((n) => n + 1)
        }}
      >
        목록 다시 불러오기
      </button>
    </div>
  )
  return createPortal(
    <Modal title="인물 관리" width={956} close={() => exit()}>
      {!rows ? (
        warning || <p role="status">인물 목록을 불러오는 중…</p>
      ) : (
        <div className="appearance-manager">
          <div className="appearance-sidebar" role="region" aria-label="이 방의 인물">
            <div className="row appearance-list-head">
              <h3>
                이 방의 인물 <small>{list.length}</small>
              </h3>
              {!draw && (
                <button type="button" disabled={locked} onClick={props.addGuest}>
                  <BookUser size={15} />
                  보관함에서 추가
                </button>
              )}
            </div>
            <input
              type="search"
              aria-label="인물 이름 검색"
              value={query}
              placeholder="이름, 키워드, 그룹 검색"
              onChange={(e) => search(e.target.value)}
            />
            <div className="appearance-list">
              {groups.map(
                ({ title, members }) =>
                  members.length > 0 && (
                    <section key={title}>
                      <h4>
                        {title} <span>{members.length}</span>
                      </h4>
                      {members.map((row) => {
                        const c = cast.get(row.subject)
                        const enabled =
                          c && c.enabled !== false && !room.prefs.disabledCharacterIds?.includes(c.id)
                        return (
                          <button
                            key={row.subject}
                            type="button"
                            disabled={saving}
                            aria-pressed={subject === row.subject}
                            className="appearance-person"
                            onClick={() => pick(row.subject)}
                          >
                            <Avatar person={row} />
                            <span>
                              <strong>{label(row)}</strong>
                              <small>{c ? (enabled ? c.group || '참여 중' : '참여 꺼짐') : kind(row)}</small>
                              {(drafts.has(row.subject) || (subject === row.subject && profileDirty)) && (
                                <small className="appearance-dirty">수정 중</small>
                              )}
                            </span>
                            {subject === row.subject && <ChevronRight size={16} />}
                          </button>
                        )
                      })}
                    </section>
                  ),
              )}
              {!matching.length && (
                <small>{list.length ? '일치하는 인물이 없습니다.' : '인물을 추가해 보세요.'}</small>
              )}
            </div>
            {illustrations && (
              <button
                className="person-new"
                type="button"
                disabled={locked}
                aria-pressed={adding}
                onClick={() => pick(blank.subject)}
              >
                <Plus size={15} />새 이름으로 외형 추가
                {newName || drafts.has(blank.subject) ? ' · 수정 중' : ''}
              </button>
            )}
          </div>
          <div className="appearance-detail">
            <div className="appearance-hero">
              {bot.cover && <img alt="" className="appearance-cover" src={bot.cover} />}
              <Avatar person={person} />
              <div>
                <div className="row">
                  <h2>{adding ? '새 인물' : label(person)}</h2>
                  <small>{kind(person)}</small>
                </div>
                {section === 'look' ? (
                  <small>
                    {person.manual === false && <Sparkles size={14} />}
                    {source(person)}
                  </small>
                ) : (
                  character && (
                    <small>
                      {character.group || (character.always === false ? '키워드로 활성화' : '항상 포함')}
                    </small>
                  )
                )}
              </div>
              {character && !draw && (
                <button
                  type="button"
                  role="switch"
                  className="cast-participation"
                  aria-checked={participating && character.enabled !== false}
                  aria-label={name + ' 참여'}
                  disabled={locked || character.enabled === false}
                  onClick={() => {
                    select(subject)
                    props.toggle([character.id], !participating)
                  }}
                >
                  {character.enabled === false ? '작품에서 꺼짐' : '참여'}{' '}
                  <span className="cast-switch" aria-hidden="true" />
                </button>
              )}
            </div>
            {!adding && (
              <div className="people-tabs" role="group" aria-label="인물 상세">
                {tabs
                  .filter((t) => illustrations || t.key !== 'look')
                  .map(({ key, Icon, label }) => (
                    <button
                      type="button"
                      key={key}
                      aria-pressed={section === key}
                      disabled={saving}
                      onClick={() => pick(subject, key)}
                    >
                      <Icon size={16} />
                      {label}
                      {key === 'look' && draft && <span aria-label="수정 중">•</span>}
                    </button>
                  ))}
              </div>
            )}
            <div className={'appearance-work person-' + section}>
              {props.castError && (
                <span className="error" role="alert">
                  {props.castError}
                </span>
              )}
              {section === 'info' ? (
                <>
                  {draft && person.kind === 'npc' && (
                    <small>등록하기 전에 이 인물의 그림 외형을 저장하거나 변경을 취소하세요.</small>
                  )}
                  {draw && person.kind === 'npc' && (
                    <small>인물 등록은 그리기 창을 닫고 채팅방의 인물 관리에서 진행하세요.</small>
                  )}
                  <PersonProfile
                    key={subject}
                    person={person}
                    room={room}
                    bot={bot}
                    locked={locked || (person.kind === 'npc' && (!!draft || !!draw))}
                    onDirty={markProfile}
                    editWork={draw ? undefined : () => exit(props.editWork)}
                    editGuest={draw ? undefined : props.editGuest}
                    editPersona={draw ? undefined : () => exit(props.editPersona)}
                    promote={props.remote ? undefined : promote}
                  />
                </>
              ) : section === 'links' ? (
                <PersonRelations
                  room={room}
                  person={person}
                  people={list}
                  openGraph={draw ? undefined : () => exit(props.openGraph)}
                />
              ) : (
                <>
                  {adding && (
                    <label className="field">
                      인물 이름
                      <input
                        type="text"
                        maxLength={100}
                        value={newName}
                        onChange={(e) => rename(e.target.value)}
                        disabled={saving}
                        placeholder="예시) 라온"
                      />
                      {duplicate && (
                        <small role="alert">이미 목록에 있는 이름입니다. 해당 인물을 선택하세요.</small>
                      )}
                    </label>
                  )}
                  {conflict ? (
                    <p className="error" role="alert">
                      다른 창에서 이 인물의 기록이 변경됐습니다. 초안을 복사한 뒤 변경을 취소하면 새 기록을
                      확인할 수 있습니다.
                    </p>
                  ) : (
                    !person.active && (
                      <small>
                        이름이 겹치거나 현재 방에서 사용하지 않는 인물입니다. 저장한 외형은 그림에 적용되지
                        않습니다.
                      </small>
                    )
                  )}
                  <AppearanceField
                    key={subject + ':' + (person.revision ?? '')}
                    value={value}
                    onChange={edit}
                    disabled={locked || !editable}
                    mode={mode}
                    setMode={setMode}
                  />
                  <AppearancePreview
                    key={subject}
                    name={name}
                    tags={tags}
                    positive={positive}
                    scene={draw?.scene ?? props.scene}
                    latest={!draw}
                    active={editable}
                  />
                </>
              )}
              {warning}
              {section !== 'look' && notice && (
                <small role="status" className="person-success">
                  <Check size={15} />
                  {notice}
                </small>
              )}
              {section === 'look' && (
                <div className="appearance-actions row">
                  {person.revision && (
                    <button
                      className="icon"
                      type="button"
                      title="외형 삭제"
                      aria-label="외형 삭제"
                      disabled={locked || conflict}
                      onClick={() => submit(true)}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                  <small role="status">
                    {notice ||
                      (changed ? (
                        '저장하지 않은 변경 사항'
                      ) : (
                        <span className="appearance-scope">
                          <LockKeyhole size={14} />이 채팅방에서만 사용
                        </span>
                      ))}
                  </small>
                  {changed && (
                    <button type="button" className="secondary" onClick={discard} disabled={saving}>
                      변경 취소
                    </button>
                  )}
                  <button
                    type="button"
                    className="primary"
                    disabled={locked || !canSave}
                    onClick={() => submit()}
                  >
                    <Check size={16} />
                    {saving ? '저장 중…' : changed ? '변경 저장' : person.tags ? '저장됨' : '외형 저장'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>,
    document.body,
  )
}
