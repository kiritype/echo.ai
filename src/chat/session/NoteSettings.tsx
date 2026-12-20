import { useState } from 'react'
import { ChevronDown, Plus, Trash2 } from 'lucide-react'
import type { Prefs } from '../../../shared/types.ts'
import { VaultImport } from '../../vault/VaultCopies.tsx'
import { TextBox } from './SessionControls.tsx'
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
                aria-label={note.title + ' 사용'}
                onChange={(e) => update({ enabled: e.target.checked })}
              />
              <button
                type="button"
                className="sp-link"
                aria-expanded={editing === note.id}
                onClick={() => setEditing(editing === note.id ? '' : note.id)}
              >
                <strong>{note.title || '제목 없음'}</strong>
                <small>{note.content}</small>
                <ChevronDown size={14} />
              </button>
            </div>
            {editing === note.id && (
              <div className="sp-stack">
                <div className="sp-row">
                  <input
                    aria-label="노트 제목"
                    placeholder="노트 제목"
                    maxLength={100}
                    value={note.title}
                    onChange={(e) => update({ title: e.target.value })}
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label="노트 삭제"
                    onClick={() => change(notes.filter((n) => n.id !== note.id))}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                <TextBox
                  label="추가 노트"
                  placeholder="이 노트를 켰을 때만 전달할 내용을 입력하세요."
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
        노트 추가하기
      </button>
    </>
  )
}

export function NoteSettings({ prefs, edit }: SessionEditor) {
  return (
    <>
      <div className="sp-label">채팅방 노트 · {prefs.notes.length + Number(!!prefs.note)}개</div>
      <TextBox
        label="채팅방 노트"
        rows={13}
        placeholder="이 채팅방에서 계속 참고할 설정이나 이야기를 적어 주세요."
        value={prefs.note}
        change={(note) => edit({ note })}
      />
      <VaultImport prefs={prefs} edit={edit} />
      <div className="sp-label">추가 노트</div>
      <Notes notes={prefs.notes} change={(notes) => edit({ notes })} />
    </>
  )
}
