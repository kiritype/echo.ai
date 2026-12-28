import { t } from '../../i18n/index.ts'

export type PersonaDraft = { userName: string; title?: string; content: string }

export function NewChatPersona({
  draft,
  change,
  cancel,
  save,
}: {
  draft: PersonaDraft
  change: (value: PersonaDraft) => void
  cancel: () => void
  save: (title: string) => void
}) {
  const title = draft.title ?? draft.userName
  return (
    <form
      className="stack"
      aria-label={t('persona.create')}
      onSubmit={(event) => {
        event.preventDefault()
        if (title.trim() && draft.userName.trim()) save(title)
      }}
    >
      <label className="field">
        {t('persona.roleName')}
        <input
          autoFocus
          required
          maxLength={100}
          value={draft.userName}
          onChange={(e) => change({ ...draft, userName: e.target.value })}
        />
      </label>
      <label className="field">
        {t('persona.displayName')}
        <input
          required
          maxLength={100}
          value={title}
          onChange={(e) => change({ ...draft, title: e.target.value })}
        />
      </label>
      <label className="field">
        {t('persona.description')}
        <textarea
          rows={3}
          maxLength={10000}
          value={draft.content}
          onChange={(e) => change({ ...draft, content: e.target.value })}
        />
      </label>
      <small>{t('persona.privacyHint')}</small>
      <div className="row">
        <button type="button" className="secondary" onClick={cancel}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="primary" disabled={!draft.userName.trim() || !title.trim()}>
          {t('vault.newChat.savePersona')}
        </button>
      </div>
    </form>
  )
}
