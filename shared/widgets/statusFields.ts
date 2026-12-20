import type { DisplayValue } from './widgetParser.ts'
import type { TupleScalar, WidgetTuple } from './widgetTuple.ts'

function scalar(value: DisplayValue, type: TupleScalar) {
  if (type === 'uint') return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  return typeof value === type && (type !== 'number' || Number.isFinite(value))
}

// widgetInputs enforces literal-only data, size and depth before this projection.
// Reject the entire call if even one nested row is incomplete or malformed.
function tupleFields(props: Map<string, DisplayValue>, tuple: WidgetTuple) {
  const data = props.get(tuple.prop)
  if (!Array.isArray(data) || data.length !== tuple.fields.length + 1 || data[0] !== tuple.version)
    throw Error('튜플 속성, 버전과 필드 수를 확인하세요.')
  const fields = new Map<string, DisplayValue>([['version', tuple.version]])
  tuple.fields.forEach(({ name, type }, i) => {
    const value = data[i + 1]
    const invalid = () => Error(name + ' 필드의 자료형과 목록 순서를 확인하세요.')
    if (!Array.isArray(type)) {
      if (!scalar(value, type)) throw invalid()
      fields.set(name, value)
      return
    }
    if (!Array.isArray(value)) throw invalid()
    fields.set(
      name,
      value.map((row) => {
        if (!Array.isArray(row) || row.length !== type.length) throw invalid()
        return Object.fromEntries(
          type.map((column, j) => {
            if (!scalar(row[j], column.type)) throw invalid()
            return [column.name, row[j]]
          }),
        )
      }),
    )
  })
  return fields
}

// The current scene and lore both accept direct props and a JSON data object.
export function statusFields(props: Map<string, DisplayValue>, tuple?: WidgetTuple) {
  if (tuple) return tupleFields(props, tuple)
  const data = props.get('data')
  if (!data || typeof data !== 'object' || Array.isArray(data)) return props
  const fields = new Map(props)
  for (const [key, value] of Object.entries(data)) fields.set(key, value)
  return fields
}
