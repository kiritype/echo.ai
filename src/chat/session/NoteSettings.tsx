import { t } from '../../i18n/index.ts'
import { useState } from 'react'
import { ChevronDown, Plus, Trash2 } from 'lucide-react'
import type { Prefs } from '../../../shared/types.ts'
import { VaultImport } from '../../vault/VaultCopies.tsx'
import { TextBox } from './SessionControls.tsx'
import { ScopeBadge } from './ScopeBadge.tsx'
import type { SessionEditor } from './sessionTypes.ts'

function Notes({ notes, change }: { notes: Prefs['notes']; change: (notes: Prefs['notes']) => void }) {
  const [editing, setEditing] = useState('')
  return (
    <>
      {notes.map((note) => {
        const update = (patch: Partial<typeof note>) =>
          change(notes.map((n) => (n.id === note.id ? { ...n, ...patch } : n)))
        return (
          <div className="sp-note" key={note.id}>
            <div className="sp-row">
              <input
                type="checkbox"
                checked={note.enabled}
                aria-label={t('session.notes.enableNamed', note.title)}
                onChange={(e) => update({ enabled: e.target.checked })}
              />
              <button
                type="button"
                className="sp-link"
                aria-expanded={editing === note.id}
                onClick={() => setEditing(editing === note.id ? '' : note.id)}
              >
                <strong>{note.title || t('common.untitled')}</strong>
                <small>{note.content}</small>
                <ChevronDown size={14} />
              </button>
            </div>
            {editing === note.id && (
              <div className="sp-stack">
                <div className="sp-row">
                  <input
                    aria-label={t('common.noteTitle')}
                    placeholder={t('common.noteTitle')}
                    maxLength={100}
                    value={note.title}
                    onChange={(e) => update({ title: e.target.value })}
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label={t('session.notes.delete')}
                    onClick={() => change(notes.filter((n) => n.id !== note.id))}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                <TextBox
                  label={t('session.notes.additional')}
                  placeholder={t('session.notes.contentPlaceholder')}
                  rows={6}
                  value={note.content}
                  change={(content) => update({ content })}
                />
              </div>
            )}
          </div>
        )
      })}
      <button
        type="button"
        className="secondary"
        onClick={() => {
          const id = crypto.randomUUID()
          setEditing(id)
          change([...notes, { id, title: '노트 ' + (notes.length + 1), enabled: true, content: '' }])
        }}
      >
        <Plus size={14} />
        {t('session.notes.add')}
      </button>
    </>
  )
}

export function NoteSettings({ prefs, edit }: SessionEditor) {
  return (
    <>
      <div className="sp-label">
        {t('session.notes.count', prefs.notes.length + Number(!!prefs.note))}
        <ScopeBadge source="roomCopy" />
      </div>
      <TextBox
        target="notes"
        label={t('chat.notes')}
        rows={13}
        placeholder={t('session.notes.chatPlaceholder')}
        value={prefs.note}
        change={(note) => edit({ note })}
      />
      <VaultImport prefs={prefs} edit={edit} />
      <div className="sp-label">{t('session.notes.additional')}</div>
      <Notes notes={prefs.notes} change={(notes) => edit({ notes })} />
    </>
  )
}
