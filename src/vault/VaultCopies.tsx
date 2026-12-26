import { t, locale, useLocale } from '../i18n/index.ts'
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
  useLocale()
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
      {t('vault.copy.tokenEstimate', tokens.toLocaleString(locale()))}
      {limit ? t('vault.copy.inputLimit', limit.toLocaleString(locale())) : ''}
      {limit && tokens > limit && ' ' + t('vault.copy.shortenHint')}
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
  useLocale()
  const { vault, error, warn } = useVault()
  const [scene, select] = useState('')
  const [person, pick] = useState(source?.kind === 'persona' ? source.id : '')
  const [ids, check] = useState<string[]>(source?.kind === 'note' ? [source.id] : [])
  const [busy, wait] = useState(false)
  if (!vault) return <p className={error ? 'error' : 'hint'}>{error || t('vault.copy.loading')}</p>
  if (source && !vault.items.some((item) => item.id === source.id && item.kind === source.kind))
    return (
      <p className="error" role="alert">
        {t('vault.copy.selectionMissing')}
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
        <strong>{t('vault.newChat.persona')}</strong>
        <PersonaSelect vault={vault} item={selected} change={pick} />
        {selected.content && <p className="vault-copy">{selected.content}</p>}
        {conflict && (
          <p className="error" role="alert">
            {t('vault.newChat.nameConflict')}
          </p>
        )}
      </section>
      <section className="stack">
        <div className="row">
          <strong>{t('vault.newChat.noteCount', ids.length)}</strong>
          <small>{t('vault.newChat.copyOrder')}</small>
        </div>
        <NoteSelect vault={vault} ids={ids} change={check} />
        {!!notes.length && (
          <details className="panel">
            <summary>{t('vault.newChat.reviewNotes')}</summary>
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
        <strong>{t('common.openingScene')}</strong>
        {!!bot.openings?.length && (
          <select
            aria-label={t('common.openingScene')}
            title={opening?.title ?? t('editor.opening.defaultScene')}
            value={scene}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">{t('editor.opening.defaultScene')}</option>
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
                ? t('vault.newChat.openingHint')
                : t('vault.newChat.userStarts')}
            </small>
          )}
        </div>
      </section>
      <small>{t('vault.newChat.copyHint')}</small>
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
            ? t('vault.newChat.opening')
            : refreshing
              ? t('vault.newChat.refreshingWork')
              : scene && !opening
                ? t('vault.newChat.reselectOpening')
                : t('vault.newChat.startScene')}
        </button>
      </div>
    </fieldset>
  )
}

type CopyProps = { prefs: Prefs; edit: (patch: Partial<Prefs>) => void; persona?: boolean }
export function VaultImport({ prefs, edit, persona }: CopyProps) {
  useLocale()
  const { vault, error } = useVault()
  const [id, select] = useState('')
  const [ids, check] = useState<string[]>([])
  const [notice, notify] = useState('')
  if (!vault) return <small role="status">{error || t('vault.copy.loading')}</small>
  const person = vault.items.find((i) => i.id === (id || vault.primaryId))!
  const original = vault.items.find((i) => i.id === prefs.personaSource?.id)
  function apply(p: VaultItem) {
    if (!confirm(t('vault.copy.confirmPersona'))) return
    select(p.id)
    edit(copyPersona(p))
    notify(t('vault.copy.personaLoaded'))
  }
  function add() {
    if (!vault) return
    const list = chosen(vault, ids)
    const notes = [...prefs.notes]
    const overlaps = list.filter((n) => notes.some((item) => item.source?.id === n.id))
    if (overlaps.length && !confirm(t('vault.copy.confirmNotes', overlaps.length))) return
    for (const item of list) {
      const index = notes.findIndex((note) => note.source?.id === item.id)
      const copy = copyNote(item)
      if (index < 0) notes.push(copy)
      else notes[index] = { ...copy, id: notes[index].id, enabled: notes[index].enabled }
    }
    edit({ notes })
    check([])
    notify(t('vault.copy.notesLoaded'))
  }
  return (
    <div className="sp-card sp-stack">
      <strong className="row">
        <BookOpen size={15} />
        {t('vault.title')}
      </strong>
      {persona ? (
        <>
          <PersonaSelect vault={vault} item={person} change={select} />
          {person.content && <p className="vault-copy">{person.content}</p>}
          {prefs.personaSource && (
            <small>
              {t('vault.copy.current') + ' '}
              {original
                ? original.title +
                  (original.version !== prefs.personaSource.version
                    ? ' ' + t('vault.copy.newerAvailable')
                    : '')
                : t('vault.copy.sourceDeleted')}
            </small>
          )}
          <button type="button" className="secondary" onClick={() => apply(person)}>
            <Copy size={14} />
            {person.id === vault.primaryId ? t('vault.copy.loadPrimary') : t('vault.copy.loadPersona')}
          </button>
        </>
      ) : (
        <>
          <NoteSelect vault={vault} ids={ids} current={prefs.notes} change={check} />
          {!!ids.length && (
            <button type="button" className="secondary" onClick={add}>
              <Copy size={14} />
              {t('vault.copy.loadNotes', ids.length)}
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
