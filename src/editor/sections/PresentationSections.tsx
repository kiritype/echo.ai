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
      hint="이름을 지정하면 대화 중에 해당 장면을 이미지로 보여 줄 수 있습니다."
      add={imagePicker('이미지 추가', (url, file) => {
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
              이미지 이름
              <input
                maxLength={100}
                value={image.name}
                readOnly={!!image.expressionId}
                onChange={(e) => update({ name: e.target.value })}
              />
            </label>
            {!image.expressionId && imagePicker('이미지 교체', (url) => update({ url }))}
          </div>
          {image.expressionId && (
            <small>
              이전 대화의 표정을 보존하기 위해 이미지와 참조키, 연결 대상을 고정합니다. 삭제해도 이전 대화의
              이미지는 남습니다.
            </small>
          )}
          <label className="field">
            연결 대상
            <select
              value={image.characterId ?? ''}
              disabled={!!image.expressionId}
              onChange={(e) => update({ characterId: e.target.value || undefined })}
            >
              <option value="">작품 공통</option>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name.trim() ? castLabels.get(c.id) : '이름 없음'}
                </option>
              ))}
            </select>
            <span className="hint">
              인물에 연결하면 해당 인물의 설정을 보낼 때만 이미지 사용 지침을 포함합니다.
            </span>
          </label>
          <label className="field">
            이미지 사용 지침
            <textarea
              maxLength={2000}
              rows={3}
              value={image.description ?? ''}
              placeholder="예) 자정이 되어 방송국의 불이 켜질 때만 보여 주세요."
              onChange={(e) => update({ description: e.target.value })}
            />
          </label>
          <div className="row editor-between">
            <code>
              {'{{img::' + image.name + '}}'} 또는 ![{image.name}
              ](asset:{image.name})
            </code>
            <button
              className="secondary"
              type="button"
              disabled={!assetName.test(image.name)}
              onClick={() => insert(`![${image.name}](asset:${image.name})`)}
            >
              {sceneTitle || '기본 장면'}에 삽입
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
      <summary>컴포넌트 시험</summary>
      {open && (
        <div className="stack">
          {jsxName.test(component.name) ? (
            <ComponentPreview component={component} bot={draft} example={exampleCall(component)} />
          ) : (
            <small>영문 대문자로 시작하는 호출 이름을 입력하세요.</small>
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
      hint="코드 아래에서 컴포넌트를 시험할 수 있습니다. 별도로 준비한 React 컴포넌트는 검토된 코드와 일치할 때 실행됩니다."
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
          컴포넌트 추가
        </button>
      }
    >
      {(component, update) => (
        <>
          <label className="field">
            호출 이름
            <input
              maxLength={100}
              value={component.name}
              spellCheck={false}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          <label className="field">
            모델에 전달할 사용 방법
            <textarea
              rows={2}
              maxLength={100000}
              value={component.description}
              placeholder="예시 · 매 답변 끝에 신뢰도를 표시합니다."
              onChange={(e) => update({ description: e.target.value })}
            />
          </label>
          <TupleEditor
            key={component.id + '-tuple'}
            name={component.name}
            tuple={component.tuple}
            change={(tuple) => update({ tuple })}
          />
          {textEditor('JSX 코드', component.code, (code) => update({ code }), 8, true)}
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
              {sceneTitle || '기본 장면'}에 삽입
            </button>
          </div>
        </>
      )}
    </Collection>
  )
}
