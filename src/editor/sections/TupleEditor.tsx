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
        const label = (nested ? parent + ' 열 ' : '필드 ') + (i + 1)
        return (
          <div key={i} className="field">
            <div className="row tuple-row">
              <small>{i + 1}</small>
              <input
                aria-label={label + ' 이름'}
                maxLength={100}
                value={name}
                spellCheck={false}
                placeholder={nested ? '열 이름' : '필드 이름'}
                onChange={(e) => update(i, { name: e.target.value })}
              />
              <select
                aria-label={label + ' 자료형'}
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
                <option value="string">문자열</option>
                <option value="number">숫자</option>
                <option value="uint">0 이상 정수</option>
                <option value="boolean">참·거짓</option>
                {!nested && <option value="list">목록</option>}
              </select>
              <button
                className="icon"
                type="button"
                aria-label={label + ' 위로 이동'}
                disabled={!i}
                onClick={() => change(fields.with(i - 1, fields[i]).with(i, fields[i - 1]))}
              >
                <ArrowUp size={16} />
              </button>
              <button
                className="icon"
                type="button"
                aria-label={label + ' 삭제'}
                disabled={fields.length === 1}
                onClick={() => change(fields.toSpliced(i, 1))}
              >
                <Trash2 size={16} />
              </button>
            </div>
            {Array.isArray(type) && (
              <div className="panel field">
                {name || label} 목록의 각 행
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
        {nested ? '열 추가' : '필드 추가'}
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
        배열로 상태 전달
        {tuple && ' · ' + tuple.prop + ' · 버전 ' + tuple.version}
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
          이 컴포넌트에서 위치가 정해진 배열(튜플) 사용
        </label>
        {tuple && (
          <>
            <div className="fields">
              <label className="field">
                배열 속성 이름
                <input
                  maxLength={100}
                  spellCheck={false}
                  value={tuple.prop}
                  onChange={(e) => change({ ...tuple, prop: e.target.value })}
                />
              </label>
              <label className="field">
                첫 값 · 버전
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={tuple.version || ''}
                  onChange={(e) => change({ ...tuple, version: Number(e.target.value) })}
                />
              </label>
            </div>
            <div className="hint">
              버전 다음에 올 필드를 순서대로 지정하세요. 로어북에서 이 컴포넌트를 상태창으로 선택하면 필드
              이름으로 검색합니다. 배열의 길이, 버전이나 자료형이 다르면 이전 정상 상태를 유지합니다.
            </div>
            <Fields fields={tuple.fields} change={(fields) => change({ ...tuple, fields })} />
            <div className="field">
              모델에 전달할 호출 안내
              <code className="hint">{tupleGuide(name, tuple)}</code>
              <span className="hint">
                반복되는 이름과 고정 문구는 검토된 React 코드에서 ID에 맞춰 표시하세요.
              </span>
            </div>
          </>
        )}
      </div>
    </details>
  )
}
