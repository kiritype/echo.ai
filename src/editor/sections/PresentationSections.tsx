import { t } from '../../i18n/index.ts'
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { defaultCode, type Bot } from '../../../shared/types.ts'
import { retireExpression } from '../../../shared/characters/actors.ts'
import { assetName, type DraftProps } from '../editorDraft.ts'
import type { EditorFields } from '../EditorFields.tsx'
import { jsxName } from '../editorState.ts'
import { Collection, type CollectionControls } from './Collection.tsx'
import { ComponentPreview } from '../../shared/ui/RichText.tsx'
import { tupleExample } from '../../../shared/widgets/widgetTuple.ts'
import { TupleEditor } from './TupleEditor.tsx'

function uniqueName(base: string, items: { name: string }[]) {
  let name = base
  for (let n = 2; items.some((item) => item.name.trim() === name); n++) name = base + n
  return name
}

type Props = DraftProps & {
  list: CollectionControls
  sceneTitle?: string
  insert: (markup: string) => void
}

type ImagesProps = Props &
  Pick<EditorFields, 'imagePicker'> & {
    activeImages: Bot['images']
    castLabels: ReadonlyMap<string, string>
  }

export function ImagesSection({
  draft,
  edit,
  list,
  activeImages,
  castLabels,
  imagePicker,
  sceneTitle,
  insert,
}: ImagesProps) {
  const { characters, images } = draft
  function changeImageList(next: Bot['images']) {
    // The visible collection excludes old expression keys that existing messages can still reference.
    const keep = new Set(next.map((image) => image.id))
    const archived = images.filter((image) => image.retired)
    for (const image of activeImages) {
      if (image.expressionId && !keep.has(image.id)) {
        archived.push(retireExpression(image))
      }
    }
    edit({ images: [...next, ...archived] })
  }

  return (
    <Collection
      {...list}
      items={activeImages}
      change={changeImageList}
      hint={t('editor.image.nameHint')}
      add={imagePicker(t('gallery.addImage'), (url, file) => {
        const id = crypto.randomUUID()
        const base = file.name
          .normalize('NFC')
          .replace(/\.[^.]+$/, '')
          .replace(/[^가-힣a-zA-Z0-9_-]+/g, '_')
          .slice(0, 90)
        edit({
          images: [...images, { id, url, name: uniqueName(base || '장면', images) }],
        })
        list.select(id)
      })}
    >
      {(image, update) => (
        <>
          <img className="editor-scene" src={image.url} alt={image.name} />
          <div className="row editor-between">
            <label className="field">
              {t('editor.image.name')}
              <input
                maxLength={100}
                value={image.name}
                readOnly={!!image.expressionId}
                onChange={(e) => update({ name: e.target.value })}
              />
            </label>
            {!image.expressionId && imagePicker(t('editor.image.replace'), (url) => update({ url }))}
          </div>
          {image.expressionId && <small>{t('editor.image.expressionLock')}</small>}
          <label className="field">
            {t('editor.image.linkTarget')}
            <select
              value={image.characterId ?? ''}
              disabled={!!image.expressionId}
              onChange={(e) => update({ characterId: e.target.value || undefined })}
            >
              <option value="">{t('editor.image.shared')}</option>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name.trim() ? castLabels.get(c.id) : t('common.unnamed')}
                </option>
              ))}
            </select>
            <span className="hint">{t('editor.image.characterLinkHint')}</span>
          </label>
          <label className="field">
            {t('gallery.usageInstructions')}
            <textarea
              maxLength={2000}
              rows={3}
              value={image.description ?? ''}
              placeholder={t('editor.image.instructionsExample')}
              onChange={(e) => update({ description: e.target.value })}
            />
          </label>
          <div className="row editor-between">
            <code>
              {t('editor.image.referenceSyntax', '{{img::' + image.name + '}}', image.name, image.name)}
            </code>
            <button
              className="secondary"
              type="button"
              disabled={!assetName.test(image.name)}
              onClick={() => insert(`![${image.name}](asset:${image.name})`)}
            >
              {t('editor.image.insertInto', sceneTitle || t('editor.opening.defaultScene'))}
            </button>
          </div>
        </>
      )}
    </Collection>
  )
}

function ComponentCheck({ draft, component }: { draft: Bot; component: Bot['components'][number] }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="editor-settings" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t('editor.component.test')}</summary>
      {open && (
        <div className="stack">
          {jsxName.test(component.name) ? (
            <ComponentPreview component={component} bot={draft} example={exampleCall(component)} />
          ) : (
            <small>{t('editor.component.nameRequired')}</small>
          )}
        </div>
      )}
    </details>
  )
}

function exampleCall({ name, tuple }: Bot['components'][number]) {
  return tuple ? tupleExample(name, tuple) : undefined
}

export function ComponentsSection({
  draft,
  edit,
  list,
  textEditor,
  sceneTitle,
  insert,
}: Props & Pick<EditorFields, 'textEditor'>) {
  const { components, stateWidget } = draft
  return (
    <Collection
      {...list}
      items={components}
      change={(next) => {
        const prev = components.find((c) => c.name === stateWidget?.name)
        const name = next.find((c) => c.id === prev?.id)?.name
        edit({
          components: next,
          stateWidget: stateWidget && name ? { ...stateWidget, name } : undefined,
        })
      }}
      hint={t('editor.component.testHint')}
      add={
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const id = crypto.randomUUID()
            const name = uniqueName('Status', components)
            edit({
              components: [
                ...components,
                {
                  id,
                  name,
                  description: '',
                  code: defaultCode.replace('Status', name),
                },
              ],
            })
            list.select(id)
          }}
        >
          <Plus size={16} />
          {t('editor.component.add')}
        </button>
      }
    >
      {(component, update) => (
        <>
          <label className="field">
            {t('editor.component.name')}
            <input
              maxLength={100}
              value={component.name}
              spellCheck={false}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          <label className="field">
            {t('editor.component.instructions')}
            <textarea
              rows={2}
              maxLength={100000}
              value={component.description}
              placeholder={t('editor.component.usageExample')}
              onChange={(e) => update({ description: e.target.value })}
            />
          </label>
          <TupleEditor
            key={component.id + '-tuple'}
            name={component.name}
            tuple={component.tuple}
            change={(tuple) => update({ tuple })}
          />
          {textEditor('editor.field.jsxCode', component.code, (code) => update({ code }), 8, true)}
          <ComponentCheck key={component.id} draft={draft} component={component} />
          <div className="row editor-between">
            <code>{exampleCall(component) ?? `<${component.name} />`}</code>
            <button
              type="button"
              className="secondary"
              disabled={!jsxName.test(component.name)}
              onClick={() =>
                insert('```jsx\n' + (exampleCall(component) ?? `<${component.name} />`) + '\n```')
              }
            >
              {t('editor.image.insertInto', sceneTitle || t('editor.opening.defaultScene'))}
            </button>
          </div>
        </>
      )}
    </Collection>
  )
}
