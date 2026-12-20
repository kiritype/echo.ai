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

export function createEditorFields({ draft, edit, tab, run }: Props) {
  function imagePicker(label: string, assign: (url: string, file: File) => void) {
    return (
      <Picker
        label={label}
        pick={(file) => run('이미지 업로드 중…', async () => assign(await upload(file), file))}
      />
    )
  }
  function portrait(url: string, label: string, assign: (url: string) => void) {
    return (
      <div className="editor-portrait">
        <div>{url ? <img src={url} alt={label} /> : <ImagePlus size={30} strokeWidth={1.5} />}</div>
        <div className="row">
          {imagePicker(url ? '교체' : label + ' 추가', assign)}
          {url && (
            <button className="icon" type="button" aria-label={label + ' 삭제'} onClick={() => assign('')}>
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>
    )
  }

  function textEditor(
    label: string,
    value: string,
    assign: (text: string) => void,
    rows: number,
    code = false,
  ) {
    const limit = 100000
    const accept = code ? '.jsx,.js,.txt' : '.txt,.md'
    const fieldId = 'editor-' + label.replaceAll(' ', '-')
    return (
      <div className="field">
        <div className="row editor-between">
          <label htmlFor={fieldId}>
            {label}{' '}
            <span className="hint">
              {value.length.toLocaleString('ko-KR')}자
              {tab === '로어북' &&
                ' · ' + new TextEncoder().encode(value).length.toLocaleString('ko-KR') + ' B'}
            </span>
          </label>
          <Picker
            label="파일 불러오기"
            accept={accept}
            pick={(file) =>
              run('파일 읽는 중…', async () => {
                if (!accept.split(',').some((ext) => file.name.toLowerCase().endsWith(ext)))
                  throw new Error(accept + ' 파일을 선택하세요.')
                const text = file.size <= 4 * limit ? await file.text() : ''
                if (!text.trim() || text.length > limit)
                  throw new Error(`1~${limit.toLocaleString('ko-KR')}자의 파일을 선택하세요.`)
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
