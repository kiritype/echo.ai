import { useState } from 'react'
import { BookOpen, Check, Copy, MessageCirclePlus } from 'lucide-react'
import {
  characterNameKey,
  copyNote,
  copyPersona,
  type Bot,
  type Prefs,
  type RoomSelection,
  type Vault,
  type VaultItem,
} from '../shared.ts'
import { errorText } from './api.ts'
import { renderOpening } from './Library.tsx'
import { RichText } from './RichText.tsx'
import { useVault } from './vaultData.ts'
import './vault.css'

export function nameConflict(bot: Bot | undefined, userName: string) {
  if (!bot || !userName.trim()) return false
  const user = characterNameKey(userName)
  return bot.characters.length
    ? bot.characters.some((c) => characterNameKey(c.name) === user)
    : characterNameKey(bot.title) === user
}

function findText(item: VaultItem, query: string) {
  const key = query.trim().toLowerCase()
  return !key || [item.title, item.content, item.userName].some((t) => t.toLowerCase().includes(key))
}

function estimate(value: string) {
  return Math.ceil(new TextEncoder().encode(value).length / 3)
}

export function CopySize({
  profile,
  notes,
  note = '',
  limit,
}: {
  profile: { userName: string; persona: string }
  notes: { title: string; content: string }[]
  note?: string
  limit?: number
}) {
  const tokens = estimate(
    [
      '[사용자] ' + profile.userName + ' ' + profile.persona,
      note && '[채팅방 노트] ' + note,
      ...notes.map((n) => '[' + n.title + '] ' + n.content),
    ]
      .filter(Boolean)
      .join('\n\n'),
  )
  return (
    <small className={limit && tokens > limit ? 'error' : ''}>
      페르소나와 활성 노트 약 {tokens.toLocaleString()}토큰
      {limit ? ' · 전체 입력 한도 ' + limit.toLocaleString() + '토큰' : ''}
      {limit && tokens > limit && ' · 작품 설정과 대화가 들어갈 수 있도록 내용을 줄여 주세요.'}
    </small>
  )
}

function PersonaSelect({
  vault,
  item,
  change,
}: {
  vault: Vault
  item: VaultItem
  change: (id: string) => void
}) {
  return (
    <div className="row">
      {item.avatar && <img className="vault-photo" alt="" src={item.avatar} />}
      <select aria-label="사용할 페르소나" value={item.id} onChange={(e) => change(e.target.value)}>
        {vault.items
          .filter((p) => p.kind === 'persona')
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.userName} · {p.title}
              {p.id === vault.primaryId ? ' (대표)' : ''}
            </option>
          ))}
      </select>
    </div>
  )
}

function NoteSelect({
  vault,
  ids,
  change,
  current = [],
}: {
  vault: Vault
  ids: string[]
  change: (ids: string[]) => void
  current?: Prefs['notes']
}) {
  const [query, search] = useState('')
  const [folder, filter] = useState('*')
  const notes = vault.items.filter((p) => p.kind === 'note')
  const folders = vault.folders.filter((f) => f.kind === 'note')
  const shown = notes.filter((n) => findText(n, query) && (folder === '*' || (n.folderId ?? '') === folder))
  if (!notes.length) return <small>전체 설정의 유저노트에서 자주 쓰는 지침을 추가할 수 있어요.</small>
  return (
    <div className="stack vault-pick">
      {(!!folders.length || notes.length > 5) && (
        <div className="row">
          <input
            type="search"
            aria-label="유저노트 검색"
            placeholder="제목, 내용 검색"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {folders.length > 0 && (
            <select aria-label="노트 폴더 선택" value={folder} onChange={(e) => filter(e.target.value)}>
              <option value="*">전체 폴더</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
              <option value="">미분류</option>
            </select>
          )}
        </div>
      )}
      <div className="vault-checks">
        {shown.map((n) => {
          const order = ids.indexOf(n.id)
          const existing = current.find((c) => c.source?.id === n.id)
          return (
            <label key={n.id}>
              <input
                type="checkbox"
                checked={order !== -1}
                onChange={() => change(order === -1 ? [...ids, n.id] : ids.filter((id) => id !== n.id))}
              />
              <span>
                {n.title}
                {existing && (
                  <small>{existing.source?.version !== n.version ? ' · 새 버전' : ' · 이미 복사함'}</small>
                )}
              </span>
              <small>{folders.find((f) => f.id === n.folderId)?.name ?? '미분류'}</small>
              {order !== -1 && <b className="vault-badge">{order + 1}번째</b>}
            </label>
          )
        })}
        {!shown.length && <small>일치하는 유저노트가 없습니다.</small>}
      </div>
    </div>
  )
}

function chosen(vault: Vault, ids: string[]) {
  const items = new Map(vault.items.map((p) => [p.id, p]))
  return ids.map((id) => items.get(id)!)
}

export function RoomSetup({
  bot,
  create,
  contextSize,
}: {
  bot: Bot
  create: (selection: RoomSelection) => Promise<void>
  contextSize?: number
}) {
  const { vault, error, warn } = useVault()
  const [scene, select] = useState('')
  const [person, pick] = useState('')
  const [ids, check] = useState<string[]>([])
  const [busy, wait] = useState(false)
  if (!vault) return <p className={error ? 'error' : 'hint'}>{error || '보관함을 여는 중…'}</p>
  const selected = vault.items.find((i) => i.id === (person || vault.primaryId))!
  const notes = chosen(vault, ids)
  const content = bot.openings?.find((s) => s.id === scene)?.content ?? bot.greeting
  const text = renderOpening(bot, selected.userName, content)
  const conflict = nameConflict(bot, selected.userName)
  const selection: RoomSelection = {
    personaId: selected.id,
    noteIds: ids,
    openingId: scene || undefined,
    vaultRevision: vault.revision,
  }
  return (
    <fieldset className="stack vault-setup" disabled={busy}>
      <section className="panel stack">
        <strong>이번 방의 페르소나</strong>
        <PersonaSelect vault={vault} item={selected} change={pick} />
        {selected.content && <p className="vault-copy">{selected.content}</p>}
        {conflict && (
          <p className="error" role="alert">
            등장인물과 이름이 같아 관계와 대화 기록에서 구별하기 어려울 수 있습니다.
          </p>
        )}
      </section>
      <section className="stack">
        <div className="row">
          <strong>유저노트 · {ids.length}개 선택</strong>
          <small>선택 순서대로 복사합니다.</small>
        </div>
        <NoteSelect vault={vault} ids={ids} change={check} />
        {!!notes.length && (
          <details className="panel">
            <summary>선택한 유저노트 확인</summary>
            {notes.map((n, i) => (
              <div key={n.id} className="vault-preview">
                <strong>
                  {i + 1}. {n.title}
                </strong>
                <p className="vault-copy">{n.content}</p>
              </div>
            ))}
          </details>
        )}
      </section>
      <section className="stack">
        <strong>첫 장면</strong>
        {!!bot.openings?.length && (
          <div className="tabs" role="group" aria-label="첫 장면">
            <button type="button" className={!scene ? 'active' : ''} onClick={() => select('')}>
              기본 장면
            </button>
            {bot.openings.map((s) => (
              <button
                type="button"
                key={s.id}
                className={s.id === scene ? 'active' : ''}
                onClick={() => select(s.id)}
              >
                {s.title}
              </button>
            ))}
          </div>
        )}
        <div className="panel scene-preview">
          {text ? (
            <RichText bot={bot} content={text} />
          ) : (
            <small>
              {bot.components.some((c) => c.name === 'Guidance')
                ? '방을 열면 작품의 시작 안내가 나타납니다.'
                : '내 메시지로 대화를 시작합니다.'}
            </small>
          )}
        </div>
      </section>
      <small>
        이름과 설명, 선택한 노트의 제목과 내용을 이 방에 복사합니다. 보관함 변경은 기존 방에 적용되지
        않습니다.
      </small>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row vault-buttons">
        <CopySize profile={copyPersona(selected)} notes={notes} limit={contextSize} />
        <span className="spacer" />
        <button
          type="button"
          className="primary"
          onClick={async () => {
            wait(true)
            warn('')
            try {
              await create(selection)
            } catch (e) {
              warn(errorText(e))
            } finally {
              wait(false)
            }
          }}
        >
          <MessageCirclePlus size={16} />
          {busy ? '방을 여는 중…' : '이 장면으로 시작'}
        </button>
      </div>
    </fieldset>
  )
}

type CopyProps = { prefs: Prefs; edit: (patch: Partial<Prefs>) => void; persona?: boolean }
export function VaultImport({ prefs, edit, persona }: CopyProps) {
  const { vault, error } = useVault()
  const [id, select] = useState('')
  const [ids, check] = useState<string[]>([])
  const [notice, notify] = useState('')
  if (!vault) return <small role="status">{error || '보관함을 여는 중…'}</small>
  const person = vault.items.find((i) => i.id === (id || vault.primaryId))!
  const original = vault.items.find((i) => i.id === prefs.personaSource?.id)
  function apply(p: VaultItem) {
    if (!confirm('이 방에서 편집한 이름, 사진과 설명을 선택한 페르소나로 바꿀까요?')) return
    select(p.id)
    edit(copyPersona(p))
    notify('페르소나를 불러왔습니다. 저장해야 이 방에 적용됩니다.')
  }
  function add() {
    if (!vault) return
    const list = chosen(vault, ids)
    const notes = [...prefs.notes]
    const overlaps = list.filter((n) => notes.some((item) => item.source?.id === n.id))
    if (
      overlaps.length &&
      !confirm(
        '이미 복사한 ' +
          overlaps.length +
          '개 노트의 제목과 내용을 원본으로 바꿀까요? 이 방에서 수정한 내용은 사라지고 사용 여부와 순서는 유지됩니다.',
      )
    )
      return
    for (const item of list) {
      const index = notes.findIndex((note) => note.source?.id === item.id)
      const copy = copyNote(item)
      if (index < 0) notes.push(copy)
      else notes[index] = { ...copy, id: notes[index].id, enabled: notes[index].enabled }
    }
    edit({ notes })
    check([])
    notify('유저노트를 불러왔습니다. 저장해야 이 방에 적용됩니다.')
  }
  return (
    <div className="sp-card sp-stack">
      <strong className="row">
        <BookOpen size={15} />내 보관함
      </strong>
      {persona ? (
        <>
          <PersonaSelect vault={vault} item={person} change={select} />
          {person.content && <p className="vault-copy">{person.content}</p>}
          {prefs.personaSource && (
            <small>
              현재 사본 ·{' '}
              {original
                ? original.title + (original.version !== prefs.personaSource.version ? ' (새 버전 있음)' : '')
                : '원본 삭제됨'}
            </small>
          )}
          <button type="button" className="secondary" onClick={() => apply(person)}>
            <Copy size={14} />
            {person.id === vault.primaryId ? '대표 페르소나 불러오기' : '선택한 페르소나 불러오기'}
          </button>
        </>
      ) : (
        <>
          <NoteSelect vault={vault} ids={ids} current={prefs.notes} change={check} />
          {!!ids.length && (
            <button type="button" className="secondary" onClick={add}>
              <Copy size={14} />
              선택한 노트 {ids.length}개 불러오기
            </button>
          )}
        </>
      )}
      {notice && (
        <small role="status" className="row">
          <Check size={13} />
          {notice}
        </small>
      )}
    </div>
  )
}
