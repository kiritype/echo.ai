import { t } from '../../i18n/index.ts'
import type { Ref } from 'react'
import type { Settings } from '../../../shared/types.ts'
import { roomDefaults, type DraftProps, type SettingError } from '../editorDraft.ts'
import type { EditorFields } from '../EditorFields.tsx'
import { LoreEditor } from '../lore/LoreEditor.tsx'
import type { CollectionControls } from './Collection.tsx'

type RuleProps = DraftProps &
  Pick<EditorFields, 'textEditor'> & {
    invalidControl: Ref<HTMLInputElement>
    settingError?: SettingError
  }

export function PromptSection({
  draft,
  edit,
  settings,
  textEditor,
  invalidControl,
  settingError,
}: RuleProps & { settings: Settings }) {
  const defaults = roomDefaults(draft)
  return (
    <>
      <div className="hint">{t('editor.prompt.substitutionHint')}</div>
      <details className="panel">
        <summary>{t('editor.prompt.platformFirst')}</summary>
        <pre className="editor-history-text">
          {settings.platformPrompt || t('editor.prompt.noInstructions')}
        </pre>
      </details>
      {textEditor('editor.field.mainPrompt', draft.prompt, (prompt) => edit({ prompt }), 15)}
      <label className="row">
        <input
          type="checkbox"
          checked={draft.autoImageKeys !== false}
          onChange={(e) => edit({ autoImageKeys: e.target.checked })}
        />
        {t('editor.prompt.autoImageKeys')}
      </label>
      <div className="hint">
        {t('editor.prompt.customImageRules')}
        {draft.imagePack && ' ' + t('editor.prompt.linkedImageHint')}
      </div>
      <details className="panel editor-settings">
        <summary>{t('editor.chatDefaults.title')}</summary>
        <div className="stack">
          <p className="hint">{t('editor.chatDefaults.scopeHint')}</p>
          <label className="field">
            {t('editor.chatDefaults.loreLimit')}
            <input
              ref={invalidControl}
              aria-invalid={settingError?.field === 'loreBudget'}
              type="number"
              min={0}
              max={32000}
              value={defaults.loreBudget}
              onChange={(e) =>
                edit({
                  roomDefaults: {
                    ...defaults,
                    loreBudget: Number(e.target.value),
                  },
                })
              }
            />
            {settingError?.field === 'loreBudget' && (
              <span className="error" role="alert">
                {settingError.message}
              </span>
            )}
          </label>
          <label className="field">
            {t('memory.extraInstructions')}
            <textarea
              rows={4}
              maxLength={2000}
              value={defaults.summaryGuide}
              onChange={(e) =>
                edit({
                  roomDefaults: {
                    ...defaults,
                    summaryGuide: e.target.value,
                  },
                })
              }
            />
          </label>
          {draft.roomDefaults && (
            <button type="button" className="secondary" onClick={() => edit({ roomDefaults: undefined })}>
              {t('editor.chatDefaults.reset')}
            </button>
          )}
        </div>
      </details>
    </>
  )
}

type LoreProps = RuleProps & {
  list: CollectionControls
  castLabels: ReadonlyMap<string, string>
  userName: string
  importLore: (file: File) => void
  exportLore: () => void
}

export function LoreSection({
  draft,
  edit,
  list,
  castLabels,
  userName,
  importLore,
  exportLore,
  textEditor,
  invalidControl,
  settingError,
}: LoreProps) {
  const { components, stateWidget } = draft
  return (
    <>
      <details className="panel editor-settings">
        <summary>{t('editor.search.rules')}</summary>
        <div className="stack">
          <label className="row">
            <input
              type="checkbox"
              checked={draft.loreIncludeOpening !== false}
              onChange={(e) =>
                edit({
                  loreIncludeOpening: e.target.checked ? undefined : false,
                })
              }
            />
            {t('editor.search.scanOpening')}
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={draft.preferLongerNames ?? false}
              onChange={(e) => edit({ preferLongerNames: e.target.checked || undefined })}
            />
            {t('editor.search.preferLonger')}
          </label>
          {components.length > 0 && (
            <label className="field">
              {t('editor.search.statusComponent')}
              <select
                value={stateWidget?.name ?? ''}
                onChange={(e) =>
                  edit({
                    stateWidget: e.target.value ? { name: e.target.value, keywordProps: [] } : undefined,
                  })
                }
              >
                <option value="">{t('editor.search.detectStatus')}</option>
                {components.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              {!stateWidget && <span className="hint">{t('editor.search.statusHint')}</span>}
            </label>
          )}
          {stateWidget && (
            <label className="field">
              {t('editor.search.keywordAttributes')}
              <input
                ref={invalidControl}
                aria-invalid={settingError?.field === 'keywordProps'}
                value={stateWidget.keywordProps.join(',')}
                placeholder={t('editor.search.attributesExample')}
                onChange={(e) =>
                  edit({
                    stateWidget: {
                      ...stateWidget,
                      keywordProps: e.target.value.split(','),
                    },
                  })
                }
              />
              {settingError?.field === 'keywordProps' && (
                <span className="error" role="alert">
                  {settingError.message}
                </span>
              )}
              <span className="hint">{t('editor.search.attributesHint')}</span>
            </label>
          )}
        </div>
      </details>
      <LoreEditor
        {...list}
        draft={draft}
        userName={userName}
        labels={castLabels}
        change={(lore) => edit({ lore })}
        importLore={importLore}
        exportLore={exportLore}
        textEditor={textEditor}
      />
    </>
  )
}
