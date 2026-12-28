import { t, locale, useLocale } from '../i18n/index.ts'
import { useLayoutEffect, useState } from 'react'
import { ArrowUpRight, Check, Copy, NotebookPen, Star, Trash2, UserRound, X } from 'lucide-react'
import type { Vault, VaultItem, VaultKind } from '../../shared/types.ts'
import type { VaultCommand } from '../../shared/vault.ts'
import { request, errorText } from '../shared/api/api.ts'
import { Picker } from '../shared/ui/FilePicker.tsx'
import { upload } from '../shared/api/files.ts'
import { useVaultIndex, VaultIndex } from './VaultIndex.tsx'
import { useVault } from './vaultData.ts'

type Props = {
  paused?: boolean
  kind: VaultKind
  onChange: () => Promise<void>
  onDirty: (value: boolean) => void
  onStart: (source?: Pick<VaultItem, 'kind' | 'id'>) => void
}
type Draft = Omit<VaultItem, 'id' | 'version'>
type Command<T> = T extends unknown ? Omit<T, 'revision'> : never

function Avatar({ item }: { item: Draft }) {
  useLocale()
  return item.avatar ? (
    <img className="vault-photo" alt="" src={item.avatar} />
  ) : (
    <span className="vault-photo" aria-hidden="true">
      {item.kind === 'note' ? (
        <NotebookPen size={17} />
      ) : (
        Array.from(item.userName.trim())[0] || <UserRound />
      )}
    </span>
  )
}

export function VaultPanel({ kind, onChange, onDirty, onStart, paused }: Props) {
  useLocale()
  const { vault, setVault, error, warn } = useVault(paused)
  const index = useVaultIndex()
  const {
    folder,
    setFolder,
    query,
    search,
    selected,
    select,
    folderDraft,
    setFolderDraft,
    busy,
    wait,
    notice,
    notify,
  } = index
  const [draft, setDraft] = useState<Draft>()
  const [replacement, setReplacement] = useState<string>()
  const dirty = !!draft || !!folderDraft
  useLayoutEffect(() => {
    onDirty(dirty)
  }, [dirty, onDirty])
  if (!vault) return <p className={error ? 'error' : 'hint'}>{error || t('vault.copy.loading')}</p>

  const persona = kind === 'persona'
  const label = persona ? t('common.persona') : t('common.userNotes')
  const items = vault.items.filter((item) => item.kind === kind)
  const folders = vault.folders.filter((f) => f.kind === kind)
  const filter = folders.find((f) => f.id === folder)
  const shown = items.filter(
    (item) =>
      (folder === '*' || (item.folderId ?? '') === folder) &&
      [item.userName, item.title, item.content].some((field) =>
        field.toLowerCase().includes(query.toLowerCase().trim()),
      ),
  )
  const active =
    selected === undefined
      ? (shown.find((item) => item.id === vault.primaryId) ?? shown[0])
      : items.find((item) => item.id === selected)
  const form = draft ?? active
  const isPrimary = active?.id === vault.primaryId
  const others = items.filter((item) => item !== active)
  const revision = vault.revision
  function reset() {
    warn('')
    notify('')
    setDraft(undefined)
    setFolderDraft(undefined)
    setReplacement(undefined)
  }
  function leave() {
    if (busy || (dirty && !confirm(t('vault.action.confirmDiscard')))) return false
    reset()
    return true
  }
  function choose(id?: string) {
    if (leave()) select(id)
  }
  function add(original?: Draft) {
    if (!leave()) return
    select('')
    setDraft(
      original
        ? { ...original, title: original.title.slice(0, 97).replace(/[\uD800-\uDBFF]$/, '') + ' 사본' }
        : { kind, userName: '', avatar: '', title: '', content: '', folderId: filter?.id ?? null },
    )
  }
  function edit(patch: Partial<Draft>) {
    if (!form) return
    select(active?.id ?? '')
    warn('')
    notify('')
    setDraft({ ...form, ...patch })
  }
  async function image(file: File) {
    wait(t('vault.action.uploadingPhoto'))
    try {
      edit({ avatar: await upload(file) })
    } catch (e) {
      warn(errorText(e))
    } finally {
      wait('')
    }
  }
  async function save(command: Command<VaultCommand>) {
    warn('')
    notify('')
    wait(t('common.saving'))
    try {
      const result = await request<{ vault: Vault; id: string }>('vault', { ...command, revision })
      const { id, vault: next } = result
      setVault(next)
      reset()
      search('')
      if (command.op === 'folder' || command.op === 'dropFolder') {
        setFolder(command.op === 'folder' ? id : '')
        select(undefined)
        notify(command.op === 'folder' ? t('vault.folder.saved') : t('vault.folder.deleted'))
      } else {
        select(command.op === 'remove' ? undefined : id)
        const entry = next.items.find((item) => item.id === id)
        if (folder !== '*' && entry) setFolder(entry.folderId ?? '')
        notify(
          command.op === 'primary'
            ? t('persona.primaryChanged')
            : command.op === 'remove'
              ? t('vault.item.deleted')
              : t('vault.item.saved'),
        )
        if (next.primaryId !== vault?.primaryId || id === next.primaryId) await onChange()
      }
    } catch (e) {
      warn(errorText(e))
    } finally {
      wait('')
    }
  }
  return (
    <fieldset className="vault" disabled={!!busy}>
      <div className="vault-grid">
        <VaultIndex
          {...{ index, label, folders, items, add, leave, reset, error }}
          dirty={dirty || replacement !== undefined}
          placeholder={persona ? t('persona.searchPlaceholder') : t('note.searchPlaceholder')}
          saveFolder={(draft) => save({ op: 'folder', kind, ...draft })}
          dropFolder={(id) => save({ op: 'dropFolder', id })}
        >
          {shown.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={item === active}
              className="vault-row"
              onClick={() => choose(item.id)}
            >
              <Avatar item={item} />
              <span>
                <strong>{persona ? item.userName : item.title}</strong>
                <small>{persona ? item.title : item.content || t('editor.lore.emptyContent')}</small>
              </span>
              {item.id === vault.primaryId && (
                <Star size={15} fill="currentColor" aria-label={t('persona.primaryBadge')} />
              )}
            </button>
          ))}
          {!shown.length && (
            <small>
              {items.length
                ? t('vault.list.noMatches')
                : persona
                  ? t('persona.addFirst')
                  : t('note.addFirst')}
            </small>
          )}
        </VaultIndex>
        <fieldset className="stack vault-form" disabled={!!folderDraft}>
          {!form ? (
            <>
              <div className="hint">{persona ? t('persona.selectOrAdd') : t('note.selectOrAdd')}</div>
              <button type="button" className="secondary" onClick={() => onStart()}>
                {t('chat.newChat') + ' '}
                <ArrowUpRight size={14} />
              </button>
            </>
          ) : (
            <>
              <div className="row">
                <h3>
                  {persona
                    ? active
                      ? t('chat.editPersona')
                      : t('persona.create')
                    : active
                      ? t('note.edit')
                      : t('note.create')}
                </h3>
                {draft && <small>{t('common.editing')}</small>}
                <span className="spacer" />
                {active && replacement === undefined && (
                  <>
                    <button
                      type="button"
                      className="icon"
                      title={t('vault.item.duplicate')}
                      aria-label={t('vault.item.duplicate')}
                      onClick={() => add(active)}
                    >
                      <Copy size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      title={t('common.delete')}
                      aria-label={t('common.deleteNamed', label)}
                      onClick={() => {
                        if (leave()) {
                          select(active.id)
                          setReplacement('')
                        }
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </div>
              {active && replacement !== undefined ? (
                <div className="stack panel">
                  <strong>{t('vault.item.deleteNamed', active.title)}</strong>
                  {isPrimary && !others.length ? (
                    <p>{t('persona.lastRemaining')}</p>
                  ) : (
                    <>
                      {isPrimary && (
                        <label className="field">
                          {t('persona.nextPrimary')}
                          <select value={replacement} onChange={(e) => setReplacement(e.target.value)}>
                            <option value="">{t('persona.choosePrimary')}</option>
                            {others.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.userName} · {p.title}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <p>{t('vault.item.keepCopies')}</p>
                    </>
                  )}
                  <div className="row">
                    <button type="button" className="secondary" onClick={reset}>
                      {t('common.cancel')}
                    </button>
                    {(!isPrimary || others.length > 0) && (
                      <button
                        type="button"
                        className="primary"
                        disabled={isPrimary && !replacement}
                        onClick={() =>
                          save({ op: 'remove', id: active.id, replacement: replacement || undefined })
                        }
                      >
                        {t('vault.item.confirmDelete')}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="vault-entry">
                    <div className="stack vault-meta">
                      {persona && (
                        <div className="row vault-profile">
                          <Avatar item={form} />
                          <div className="stack">
                            <div className="row">
                              {isPrimary ? (
                                <strong className="vault-badge">
                                  <Star size={14} fill="currentColor" />
                                  {t('persona.primary')}
                                </strong>
                              ) : (
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={!active || !!draft}
                                  onClick={() => active && save({ op: 'primary', id: active.id })}
                                >
                                  <Star size={14} />
                                  {t('persona.setPrimary')}
                                </button>
                              )}
                              <small>{t('persona.newChatDefault')}</small>
                            </div>
                            <div className="row">
                              <Picker label={t('persona.choosePhoto')} pick={image} />
                              {form.avatar && (
                                <button
                                  type="button"
                                  className="icon"
                                  title={t('persona.clearImage')}
                                  aria-label={t('persona.clearImage')}
                                  onClick={() => edit({ avatar: '' })}
                                >
                                  <X size={16} />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                      <div className={persona ? 'fields' : 'stack'}>
                        {persona && (
                          <label className="field">
                            {t('persona.roleName')}
                            <input
                              placeholder={t('persona.roleNameExample')}
                              maxLength={100}
                              value={form.userName}
                              onChange={(e) => edit({ userName: e.target.value })}
                            />
                          </label>
                        )}
                        <label className="field">
                          {persona ? t('persona.displayName') : t('common.noteTitle')}
                          <input
                            maxLength={100}
                            value={form.title}
                            placeholder={persona ? t('persona.displayNameExample') : t('common.noteTitle')}
                            onChange={(e) => edit({ title: e.target.value })}
                          />
                        </label>
                      </div>
                      <label className="field">
                        {t('vault.folder.label')}
                        <select
                          value={form.folderId ?? ''}
                          onChange={(e) => edit({ folderId: e.target.value || null })}
                        >
                          <option value="">{t('common.uncategorized')}</option>
                          {folders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label className="field">
                      <span className="row">
                        {persona ? t('persona.description') : t('note.content')}
                        <span className="spacer" />
                        <small>
                          {t('common.characterCount', form.content.length.toLocaleString(locale()))}
                        </small>
                      </span>
                      <textarea
                        value={form.content}
                        rows={persona ? 5 : 8}
                        maxLength={10000}
                        placeholder={t('vault.item.modelContent')}
                        onChange={(e) => edit({ content: e.target.value })}
                      />
                    </label>
                  </div>
                  <small>{persona ? t('persona.privacyHint') : t('note.copyHint')}</small>
                  <div className="row vault-buttons">
                    <button
                      type="button"
                      className="vault-preview-link"
                      disabled={dirty || !active}
                      title={
                        dirty
                          ? t('vault.item.saveFirst')
                          : persona
                            ? t('persona.startChat')
                            : t('note.startChat')
                      }
                      onClick={() => active && onStart({ kind, id: active.id })}
                    >
                      {t('chat.newChat') + ' '}
                      <ArrowUpRight size={14} />
                    </button>
                    <span className="spacer" />
                    <button
                      type="button"
                      className="secondary"
                      disabled={!draft}
                      onClick={() => {
                        reset()
                        if (!active) select(undefined)
                      }}
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={!draft || !form.title.trim() || (persona && !form.userName.trim())}
                      onClick={() => save({ ...form, op: 'save', id: active?.id })}
                    >
                      <Check size={16} />
                      {t('common.save')}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
          {error && !folderDraft && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {(busy || notice) && <small role="status">{busy || notice}</small>}
        </fieldset>
      </div>
    </fieldset>
  )
}
