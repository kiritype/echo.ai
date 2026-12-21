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
} from '../../shared/types.ts'
import { errorText } from '../shared/api/api.ts'
import { renderOpening } from '../shared/renderOpening.ts'
import type { NameRange } from '../../shared/chat/names.ts'
import { RichText } from '../shared/ui/RichText.tsx'
import { PersonaSelect } from './personas/PersonaSelect.tsx'
import { NoteSelect } from './notes/NoteSelect.tsx'
import { useVault } from './vaultData.ts'

export function nameConflict(bot: Bot | undefined, userName: string) {
  if (!bot || !userName.trim()) return false
  const user = characterNameKey(userName)
  return bot.characters.length
    ? bot.characters.some((c) => characterNameKey(c.name) === user)
    : characterNameKey(bot.title) === user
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

function chosen(vault: Vault, ids: string[]) {
  const items = new Map(vault.items.map((p) => [p.id, p]))
  return ids.map((id) => items.get(id)!)
}

export function RoomSetup({
  bot,
  refreshing,
  create,
  source,
  contextSize,
}: {
  bot: Bot
  refreshing?: boolean
  source?: Pick<VaultItem, 'kind' | 'id'>
  create: (selection: RoomSelection) => Promise<void>
  contextSize?: number
}) {
  const { vault, error, warn } = useVault()
  const [scene, select] = useState('')
  const [person, pick] = useState(source?.kind === 'persona' ? source.id : '')
  const [ids, check] = useState<string[]>(source?.kind === 'note' ? [source.id] : [])
  const [busy, wait] = useState(false)
  if (!vault) return <p className={error ? 'error' : 'hint'}>{error || '보관함을 여는 중…'}</p>
  if (source && !vault.items.some((item) => item.id === source.id && item.kind === source.kind))
    return (
      <p className="error" role="alert">
        선택한 항목을 찾을 수 없습니다. 보관함을 새로고침해 주세요.
      </p>
    )
  const selected = vault.items.find((i) => i.id === (person || vault.primaryId))!
  const notes = chosen(vault, ids)
  const opening = bot.openings?.find((s) => s.id === scene)
  const ranges: NameRange[] = []
  const text = renderOpening(bot, selected.userName, opening?.content ?? bot.greeting, ranges)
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
      <section className="stack room-scene">
        <strong>첫 장면</strong>
        {!!bot.openings?.length && (
          <select
            aria-label="첫 장면"
            title={opening?.title ?? '기본 장면'}
            value={scene}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">기본 장면</option>
            {bot.openings.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        )}
        <div className="panel scene-preview">
          {text ? (
            <RichText bot={bot} content={text} nameRanges={ranges} />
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
          disabled={refreshing || (!!scene && !opening)}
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
          {busy
            ? '방을 여는 중…'
            : refreshing
              ? '작품 갱신 중…'
              : scene && !opening
                ? '첫 장면을 다시 선택하세요'
                : '이 장면으로 시작'}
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
