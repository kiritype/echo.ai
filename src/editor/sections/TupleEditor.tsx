import { t } from '../../i18n/index.ts'
import { ArrowUp, Plus, Trash2 } from 'lucide-react'
import { tupleGuide, type TupleScalar, type WidgetTuple } from '../../../shared/widgets/widgetTuple.ts'

type Field = WidgetTuple['fields'][number]
type Column = Exclude<Field['type'], TupleScalar>[number]

function Fields({
  fields,
  change,
  parent,
}: {
  fields: Field[]
  change: (fields: Field[]) => void
  parent?: string
}) {
  const nested = parent !== undefined
  function update(i: number, patch: Partial<Field>) {
    change(fields.with(i, { ...fields[i], ...patch }))
  }
  return (
    <div className="field tuple-fields">
      {fields.map(({ name, type }, i) => {
        const label = nested
          ? t('editor.tuple.columnNumber', parent, i + 1)
          : t('editor.tuple.fieldNumber', i + 1)
        return (
          <div key={i} className="field">
            <div className="row tuple-row">
              <small>{i + 1}</small>
              <input
                aria-label={t('editor.tuple.itemName', label)}
                maxLength={100}
                value={name}
                spellCheck={false}
                placeholder={nested ? t('editor.tuple.columnName') : t('editor.tuple.fieldName')}
                onChange={(e) => update(i, { name: e.target.value })}
              />
              <select
                aria-label={t('editor.tuple.itemType', label)}
                value={Array.isArray(type) ? 'list' : type}
                onChange={(e) =>
                  update(i, {
                    type:
                      e.target.value === 'list'
                        ? [{ name: 'id', type: 'uint' }]
                        : (e.target.value as TupleScalar),
                  })
                }
              >
                <option value="string">{t('editor.tuple.string')}</option>
                <option value="number">{t('editor.tuple.number')}</option>
                <option value="uint">{t('editor.tuple.nonnegativeInteger')}</option>
                <option value="boolean">{t('editor.tuple.boolean')}</option>
                {!nested && <option value="list">{t('common.list')}</option>}
              </select>
              <button
                className="icon"
                type="button"
                aria-label={t('editor.tuple.moveUp', label)}
                disabled={!i}
                onClick={() => change(fields.with(i - 1, fields[i]).with(i, fields[i - 1]))}
              >
                <ArrowUp size={16} />
              </button>
              <button
                className="icon"
                type="button"
                aria-label={t('common.deleteNamed', label)}
                disabled={fields.length === 1}
                onClick={() => change(fields.toSpliced(i, 1))}
              >
                <Trash2 size={16} />
              </button>
            </div>
            {Array.isArray(type) && (
              <div className="panel field">
                {t('editor.tuple.row', name || label)}
                <Fields
                  fields={type}
                  parent={name}
                  change={(next) => update(i, { type: next as Column[] })}
                />
              </div>
            )}
          </div>
        )
      })}
      <button
        className="secondary"
        type="button"
        disabled={fields.length >= 32}
        onClick={() => change([...fields, { name: '', type: 'string' }])}
      >
        <Plus size={16} />
        {nested ? t('editor.tuple.addColumn') : t('editor.tuple.addField')}
      </button>
    </div>
  )
}

export function TupleEditor({
  name,
  tuple,
  change,
}: {
  name: string
  tuple?: WidgetTuple
  change: (value?: WidgetTuple) => void
}) {
  return (
    <details className="editor-settings">
      <summary>
        {t('editor.tuple.passArray')}
        {tuple && t('editor.tuple.versionSummary', tuple.prop, tuple.version)}
      </summary>
      <div className="stack">
        <label className="row">
          <input
            type="checkbox"
            checked={!!tuple}
            onChange={(e) =>
              change(
                e.target.checked
                  ? {
                      prop: 'd',
                      version: 1,
                      fields: ['date', 'time', 'location'].map((name) => ({
                        name,
                        type: 'string',
                      })),
                    }
                  : undefined,
              )
            }
          />
          {t('editor.tuple.enable')}
        </label>
        {tuple && (
          <>
            <div className="fields">
              <label className="field">
                {t('editor.tuple.property')}
                <input
                  maxLength={100}
                  spellCheck={false}
                  value={tuple.prop}
                  onChange={(e) => change({ ...tuple, prop: e.target.value })}
                />
              </label>
              <label className="field">
                {t('editor.tuple.version')}
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={tuple.version || ''}
                  onChange={(e) => change({ ...tuple, version: Number(e.target.value) })}
                />
              </label>
            </div>
            <div className="hint">{t('editor.tuple.schemaHint')}</div>
            <Fields fields={tuple.fields} change={(fields) => change({ ...tuple, fields })} />
            <div className="field">
              {t('editor.tuple.invocationHint')}
              <code className="hint">{tupleGuide(name, tuple)}</code>
              <span className="hint">{t('editor.tuple.displayHint')}</span>
            </div>
          </>
        )}
      </div>
    </details>
  )
}
