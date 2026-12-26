import { t, locale } from '../i18n/index.ts'
import { ImagePlus, Trash2 } from 'lucide-react'
import { Picker } from '../shared/ui/FilePicker.tsx'
import { upload } from '../shared/api/files.ts'
import { WorkAssets } from './assets/WorkAssets.tsx'
import type { DraftProps } from './editorDraft.ts'
import type { Section } from './editorState.ts'

type Props = DraftProps & {
  tab: Section
  run: (label: string, work: () => Promise<void>) => Promise<void>
}

export type EditorFields = ReturnType<typeof createEditorFields>

// These IDs are also used by the editor styles and image insertion controls.
const fieldIds = {
  'editor.field.mainPrompt': 'editor-메인-프롬프트',
  'editor.field.firstMessage': 'editor-첫-메시지',
  'editor.field.content': 'editor-설정-내용',
  'editor.field.jsxCode': 'editor-JSX-코드',
}

export function createEditorFields({ draft, edit, tab, run }: Props) {
  function imagePicker(label: string, assign: (url: string, file: File) => void) {
    return (
      <Picker
        label={label}
        pick={(file) => run(t('editor.image.uploading'), async () => assign(await upload(file), file))}
      />
    )
  }
  function portrait(url: string, label: string, assign: (url: string) => void) {
    return (
      <div className="editor-portrait">
        <div>{url ? <img src={url} alt={label} /> : <ImagePlus size={30} strokeWidth={1.5} />}</div>
        <div className="row">
          {imagePicker(url ? t('editor.action.replace') : t('editor.action.addNamed', label), assign)}
          {url && (
            <button
              className="icon"
              type="button"
              aria-label={t('common.deleteNamed', label)}
              onClick={() => assign('')}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>
    )
  }

  function textEditor(
    label: keyof typeof fieldIds,
    value: string,
    assign: (text: string) => void,
    rows: number,
    code = false,
  ) {
    const limit = 100000
    const accept = code ? '.jsx,.js,.txt' : '.txt,.md'
    const fieldId = fieldIds[label]
    return (
      <div className="field">
        <div className="row editor-between">
          <label htmlFor={fieldId}>
            {t(label)}{' '}
            <span className="hint">
              {t('common.characterCount', value.length.toLocaleString(locale()))}
              {tab === '로어북' &&
                ' · ' + new TextEncoder().encode(value).length.toLocaleString(locale()) + ' B'}
            </span>
          </label>
          <Picker
            label={t('editor.file.load')}
            accept={accept}
            pick={(file) =>
              run(t('editor.file.reading'), async () => {
                if (!accept.split(',').some((ext) => file.name.toLowerCase().endsWith(ext)))
                  throw new Error(t('editor.file.chooseType', accept))
                const text = file.size <= 4 * limit ? await file.text() : ''
                if (!text.trim() || text.length > limit)
                  throw new Error(t('editor.file.chooseLength', limit.toLocaleString(locale())))
                assign(text)
              })
            }
          />
        </div>
        <textarea
          id={fieldId}
          rows={rows}
          spellCheck={false}
          maxLength={limit}
          className={code ? 'editor-code' : ''}
          value={value}
          onChange={(e) => assign(e.target.value)}
        />
        {!code && (
          <WorkAssets
            fieldId={fieldId}
            text={value}
            assets={draft.assets}
            change={(assets, next) => {
              if (next !== undefined) assign(next)
              edit({ assets })
            }}
          />
        )}
      </div>
    )
  }

  return { imagePicker, portrait, textEditor }
}
