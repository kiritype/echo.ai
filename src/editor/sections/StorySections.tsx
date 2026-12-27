import { t } from '../../i18n/index.ts'
import { Plus, Trash2 } from 'lucide-react'
import type { Bot } from '../../../shared/types.ts'
import type { DraftProps } from '../editorDraft.ts'
import type { EditorFields } from '../EditorFields.tsx'
import { SpeakerFormat } from '../../shared/ui/SpeakerFields.tsx'

export function BasicsSection({ draft, edit, portrait }: DraftProps & Pick<EditorFields, 'portrait'>) {
  return (
    <div className="editor-basic">
      {portrait(draft.cover, t('work.basics.cover'), (cover) => edit({ cover }))}
      <div className="stack">
        <label className="field">
          {t('work.basics.title')}
          <input
            value={draft.title}
            maxLength={100}
            placeholder={t('work.basics.titlePlaceholder')}
            required
            onChange={(e) => edit({ title: e.target.value })}
          />
        </label>
        <label className="field">
          {t('work.basics.description')}
          <textarea
            rows={4}
            value={draft.description}
            maxLength={100000}
            placeholder={t('work.basics.descriptionPlaceholder')}
            onChange={(e) => edit({ description: e.target.value })}
          />
        </label>
        <label className="field">
          {t('work.basics.tags')}
          <input
            value={draft.tags.join(',')}
            placeholder={t('work.basics.tagsExample')}
            onChange={(e) => edit({ tags: e.target.value.split(',') })}
          />
          <span className="hint">{t('work.basics.tagsHint')}</span>
        </label>
        <SpeakerFormat value={draft.speakerFormat} change={(speakerFormat) => edit({ speakerFormat })} />
      </div>
    </div>
  )
}

type OpeningProps = DraftProps &
  Pick<EditorFields, 'textEditor'> & {
    scene?: NonNullable<Bot['openings']>[number]
    setSceneId: (id: string) => void
    updateScene: (patch: { title?: string; content?: string }) => void
  }

export function OpeningSection({ draft, edit, scene, setSceneId, updateScene, textEditor }: OpeningProps) {
  const openings = draft.openings ?? []
  const greeting = scene?.content ?? draft.greeting
  return (
    <>
      <div className="row editor-between">
        <div className="hint">{t('editor.opening.choiceHint')}</div>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const id = crypto.randomUUID()
            edit({
              openings: [
                ...openings,
                {
                  id,
                  title: '장면 ' + (openings.length + 2),
                  content: '',
                },
              ],
            })
            setSceneId(id)
          }}
        >
          <Plus size={16} />
          {t('editor.opening.add')}
        </button>
      </div>
      <div className="row">
        <select
          aria-label={t('editor.opening.select')}
          value={scene?.id ?? ''}
          onChange={(e) => setSceneId(e.target.value)}
        >
          <option value="">{t('editor.opening.defaultScene')}</option>
          {openings.map((o) => (
            <option key={o.id} value={o.id}>
              {o.title || t('common.untitled')}
            </option>
          ))}
        </select>
        {scene && (
          <button
            type="button"
            className="icon"
            title={t('editor.opening.delete')}
            onClick={() => {
              edit({ openings: openings.filter((s) => s !== scene) })
              setSceneId('')
            }}
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
      {scene && (
        <label className="field">
          {t('editor.opening.name')}
          <input
            maxLength={100}
            value={scene.title}
            onChange={(e) => updateScene({ title: e.target.value })}
          />
        </label>
      )}
      {textEditor('editor.field.firstMessage', greeting, (content) => updateScene({ content }), 7)}
      <div className="hint">{t('editor.opening.markupHint')}</div>
    </>
  )
}
