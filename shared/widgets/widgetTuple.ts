import { z } from 'zod'
import { maxWidgetValues } from './widgetCall.ts'

const key = z
  .string()
  .regex(/^[A-Za-z_]\w{0,99}$/)
  .refine(
    (name) =>
      !['__proto__', 'prototype', 'constructor', 'ref', 'key', 'dangerouslySetInnerHTML'].includes(name),
    '속성에 사용할 수 없는 이름입니다.',
  )
const scalar = z.enum(['string', 'number', 'boolean', 'uint'])
const unique = (fields: { name: string }[]) => new Set(fields.map((f) => f.name)).size === fields.length
const row = z
  .array(z.strictObject({ name: key, type: scalar }))
  .min(1)
  .max(32)
  .refine(unique, '목록의 열 이름이 중복됩니다.')
// Position zero is the format version. All other positions are explicit, in order.
export const widgetTupleSchema = z.strictObject({
  prop: key,
  version: z.int().positive(),
  fields: z
    .array(z.strictObject({ name: key, type: scalar.or(row) }))
    .min(1)
    .max(32)
    .refine((fields) => unique([{ name: 'version' }, ...fields]), '튜플 필드 이름이 중복됩니다.'),
})
export type WidgetTuple = z.infer<typeof widgetTupleSchema>
export type TupleScalar = z.infer<typeof scalar>

export function tupleExample(name: string, tuple: WidgetTuple) {
  const sample = (type: TupleScalar) => (type === 'string' ? '' : type === 'boolean' ? false : 0)
  // Count the outer array, version and fields before adding optional example rows.
  let remaining = maxWidgetValues - 2 - tuple.fields.length
  const values = tuple.fields.map(({ type }) => {
    if (!Array.isArray(type)) return sample(type)
    if (remaining < type.length + 1) return []
    remaining -= type.length + 1
    return [type.map((cell) => sample(cell.type))]
  })
  return '<' + name + ' ' + tuple.prop + '={' + JSON.stringify([tuple.version, ...values]) + '} />'
}

export function tupleGuide(name: string, tuple: WidgetTuple, instructions: string[] = []) {
  const fields = tuple.fields.map(
    ({ name, type }) =>
      name +
      ':' +
      (Array.isArray(type) ? '[[' + type.map((c) => c.name + ':' + c.type).join(',') + ']]' : type),
  )
  const order = '순서 [버전=' + tuple.version + ',' + fields.join(',') + ']'
  // Both identifiers are validated before a work is saved. Preserve authored
  // examples and append only the schema if the call syntax is already present.
  if (instructions.length) {
    const call = new RegExp('<' + name + '\\s+' + tuple.prop + '\\s*=')
    if (instructions.some((line) => call.test(line))) {
      return instructions.some((line) => line.includes(order)) ? '' : name + ' · ' + order
    }
  }
  return tupleExample(name, tuple) + ' · ' + order
}
