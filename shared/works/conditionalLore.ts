import { z } from 'zod'
import type { Bot } from '../types.ts'
import { assembleLore } from './lore.ts'

// The order table uses zero-based UTF-16 offsets. Each part is consumed once,
// in order, so a hostile table cannot expand a small file by repeated slices.
const name = z
  .string()
  .regex(/^[A-Za-z_]\w{0,63}$/)
  .refine((v) => !(v in Object.prototype))
const scalar = z.string().max(128)
const variable = z.strictObject({
  name,
  label: z.string().min(1).max(100).optional(),
  kind: z.enum(['toggle', 'choice', 'text', 'date', 'schoolYear']),
  value: scalar.optional(),
  choices: z.array(scalar.min(1)).min(1).max(64).optional(),
  field: name.optional(),
  fromDate: name.optional(),
  startMonth: z.int().min(1).max(12).optional(),
})
export const roomVariablesSchema = z.record(name, scalar).refine((v) => Object.keys(v).length <= 256)
export const conditionalLoreSchema = z
  .strictObject({
    parts: z.array(z.string().min(1).max(100000)).min(1).max(64),
    order: z
      .array(z.tuple([z.int().nonnegative(), z.int().nonnegative(), z.int().positive()]))
      .min(1)
      .max(20000),
    variables: z.array(variable).max(256),
  })
  .superRefine(({ parts, order, variables }, ctx) => {
    const next = parts.map(() => 0)
    for (const [id, start, size] of order) {
      if (start !== next[id] || start + size > parts[id].length) {
        ctx.addIssue({ code: 'custom', message: '조건부 로어의 조각 번호, 시작 위치와 길이를 확인하세요.' })
        return
      }
      next[id] += size
    }
    if (parts.some((part, id) => next[id] !== part.length))
      ctx.addIssue({ code: 'custom', message: '순서표에서 빠진 조각이나 구간이 있습니다.' })
    const kinds = new Map(variables.map((v) => [v.name, v.kind]))
    if (
      kinds.size !== variables.length ||
      variables.some(
        (v) =>
          (v.kind === 'choice') !== !!v.choices ||
          (v.choices && new Set(v.choices).size !== v.choices.length) ||
          (v.kind !== 'schoolYear' && (v.fromDate || v.startMonth)) ||
          (v.kind === 'schoolYear' &&
            (v.value !== undefined || v.field || !v.fromDate || kinds.get(v.fromDate) !== 'date')),
      )
    )
      ctx.addIssue({ code: 'custom', message: '조건 변수의 중복, 선택지와 학년도 기준 날짜를 확인하세요.' })
    try {
      resolveVariables(variables, {})
    } catch {
      ctx.addIssue({ code: 'custom', message: '조건 변수의 기본값을 확인하세요.' })
    }
  })
export type ConditionalLore = z.infer<typeof conditionalLoreSchema>
type Variable = ConditionalLore['variables'][number]
type Variables = Record<string, string>
type Fields = ReadonlyMap<string, unknown>

function variableValue(v: Variable, overrides: Variables, fields?: Fields) {
  const field = v.field && fields?.get(v.field)
  if (Object.hasOwn(overrides, v.name)) return overrides[v.name]
  if (typeof field === 'string' || typeof field === 'number') return String(field)
  if (typeof field === 'boolean') return field ? '1' : '0'
  return v.value ?? (v.kind === 'toggle' ? '0' : undefined)
}

function resolveVariables(variables: Variable[], overrides: Variables, fields?: Fields) {
  const values = new Map<string, string>()
  for (const v of variables) {
    let value = variableValue(v, overrides, fields)
    if (value === undefined) continue
    if (v.kind === 'toggle' && value !== '0' && value !== '1') throw missing
    if (v.kind === 'choice' && !v.choices?.includes(value)) throw missing
    if (v.kind === 'date') {
      const match = /^(\d{4})(-?)(\d{2})\2(\d{2})$/.exec(value)
      if (!match) throw missing
      const iso = match[1] + '-' + match[3] + '-' + match[4]
      const date = new Date(iso)
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) throw missing
      value = iso.replaceAll('-', '')
    }
    if (v.kind === 'schoolYear' && !/^\d{4}$/.test(value)) throw missing
    values.set(v.name, value)
  }
  for (const v of variables) {
    if (v.kind !== 'schoolYear' || values.has(v.name)) continue
    const date = values.get(v.fromDate!)
    if (date) {
      const before = Number(date.slice(4, 6)) < (v.startMonth ?? 4)
      values.set(v.name, String(Number(date.slice(0, 4)) - Number(before)))
    }
  }
  return values
}

const invalid = new Error('지원하지 않는 로어 조건입니다.')
const missing = new Error('조건 변수 값을 확인하세요.')
type Value = string | boolean | { value: string }
function scalarValue(v: Value) {
  if (typeof v === 'string') return v
  if (typeof v === 'object') return v.value
  throw invalid
}

// Parse only nested scalar comparisons. Values from the room or widget remain
// opaque scalars and can never become operators, source text or executable code.
function renderConditions(source: string, values: Map<string, string | undefined>) {
  const token = /\{\{|\}\}|::/g
  function expression(depth: number): Value {
    if (depth > 16) throw invalid
    const args: Value[] = []
    for (;;) {
      const start = token.lastIndex
      const match = token.exec(source)
      if (!match || args.length >= 4) throw invalid
      if (match[0] === '{{') {
        if (match.index !== start) throw invalid
        args.push(expression(depth + 1))
        const end = token.lastIndex
        const next = token.exec(source)
        if (!next || next.index !== end || next[0] === '{{') throw invalid
        if (next[0] === '}}') break
      } else {
        const literal = source.slice(start, match.index)
        if (!literal || literal.length > 128 || /[{}\r\n]/.test(literal)) throw invalid
        args.push(literal)
        if (match[0] === '}}') break
      }
    }
    const [op, a, b, c] = args
    if (depth === 0) {
      // Preserve visible room slots as literal text. They cannot act as conditional operands.
      if (op === 'variables' && args.length === 2 && typeof a === 'string' && /^[A-Za-z_]\w{0,63}$/.test(a))
        return 'variables::' + a
      if (args.length === 1 && (op === ':else' || op === '/when')) return op
      if (args.length === 1 && typeof op === 'string' && /^(?:user|char|self)$/i.test(op)) return op
      if (op !== '#when') throw invalid
      if (args.length === 2 && typeof a === 'boolean') return a
      if (args.length !== 4) throw invalid
      if (b === 'is' || b === 'isnot') return (scalarValue(a) === scalarValue(c)) === (b === 'is')
      if (typeof a === 'boolean' && typeof c === 'boolean') {
        if (b === 'and') return a && c
        if (b === 'or') return a || c
      }
      throw invalid
    }
    if (op === 'getvar' && typeof a === 'string' && args.length === 2) {
      const value = values.get(a)
      if (value === undefined) throw missing
      return { value }
    }
    if (args.length !== 3) throw invalid
    if (typeof a === 'boolean' && typeof b === 'boolean') {
      if (op === 'and') return a && b
      if (op === 'or') return a || b
    }
    const left = scalarValue(a)
    const right = scalarValue(b)
    if (op === 'equal') return left === right
    if (!/^-?\d{1,15}$/.test(left) || !/^-?\d{1,15}$/.test(right)) throw invalid
    if (op === 'less') return Number(left) < Number(right)
    if (op === 'greaterequal') return Number(left) >= Number(right)
    throw invalid
  }

  const stack: { parent: boolean; alternate: boolean }[] = []
  const output: string[] = []
  let visible = true
  let cursor = 0
  for (;;) {
    const start = source.indexOf('{{', cursor)
    const text = source.slice(cursor, start < 0 ? source.length : start)
    if (text.includes('}}') || /(?:^|\n)[ \t]*@@/.test(text)) throw invalid
    if (visible) output.push(text)
    if (start < 0) break
    token.lastIndex = start + 2
    const result = expression(0)
    cursor = token.lastIndex
    if (typeof result === 'string' && result !== ':else' && result !== '/when') {
      if (visible) output.push('{{' + result + '}}')
    } else if (typeof result === 'boolean') {
      if (stack.length >= 64) throw invalid
      stack.push({ parent: visible, alternate: false })
      visible = visible && result
    } else {
      const current = stack.at(-1)
      if (!current) throw invalid
      if (result === ':else' && !current.alternate) {
        visible = current.parent && !visible
        current.alternate = true
      } else if (result === '/when') {
        visible = current.parent
        stack.pop()
      } else throw invalid
    }
  }
  if (stack.length) throw invalid
  const result = output.join('')
  const plain = result.replace(/\{\{(?:user|char|self|variables::[a-z_]\w{0,63})\}\}/gi, '')
  if (plain.includes('{{') || plain.includes('}}') || /(?:^|\n)[ \t]*@@/.test(result)) throw invalid
  return result
}

type Evaluation = {
  content: string
  reason?: 'condition' | 'variable' | 'position'
  last?: boolean
}

export function evaluateLore(data: ConditionalLore, overrides: Variables = {}, fields?: Fields): Evaluation {
  const source = assembleLore(data)
  const depth = /^@@depth[ \t]+0[ \t]*(?:\r?\n|$)/.exec(source)
  if (!depth && source.startsWith('@@depth')) return { content: '', reason: 'position' }
  try {
    const values = resolveVariables(data.variables, overrides, fields)
    return { content: renderConditions(source.slice(depth?.[0].length ?? 0), values), last: !!depth }
  } catch (error) {
    return { content: '', reason: error === missing ? 'variable' : 'condition' }
  }
}

// The original rule table stays in the work prompt. Reuse room controls from
// conditional entries and expose any additional named inputs as text fields.
export function promptVariables(prompt: string) {
  const names = new Set<string>()
  for (const [, key] of prompt.matchAll(/\{\{getvar::([A-Za-z_]\w{0,63})\}\}/g))
    if (!(key in Object.prototype)) names.add(key)
  return [...names].map((name): Variable => ({ name, kind: 'text' }))
}

export function workInstructions(bot: Bot, overrides?: Variables, fields?: Fields): Evaluation {
  const source = bot.prompt
  if (
    (!bot.imagePack && bot.autoImageKeys === undefined) ||
    !/\{\{\s*(?:[#/:]|(?!img::|variables::)[a-z]+::)|^@@depth\b/im.test(source)
  )
    return { content: source }
  const variables = new Map(promptVariables(source).map((v) => [v.name, v]))
  for (const entry of bot.lore) {
    if (entry.enabled) for (const v of entry.conditional?.variables ?? []) variables.set(v.name, v)
  }
  const result = evaluateLore(
    {
      parts: [source],
      order: [[0, 0, source.length]],
      variables: [...variables.values()],
    },
    overrides,
    fields,
  )
  if (result.reason === 'variable')
    throw Error('작품 메인 프롬프트의 조건 변수 값을 방 설정에서 확인하세요. 전송을 중단했습니다.')
  if (result.reason)
    throw Error('작품 메인 프롬프트에 지원하지 않는 조건이나 삽입 위치가 있어 전송을 중단했습니다.')
  return result
}

export function prepareLore(entries: Bot['lore'], overrides?: Variables, fields?: Fields) {
  const results = new Map<string, Evaluation>()
  const lore = entries.map((entry) => {
    if (!entry.enabled) return entry
    if (
      !entry.conditional &&
      !/\{\{\s*(?:[#/:](?:when|if|else|unless)\b|(?:getvar|setvar)::)|^@@depth\b/im.test(entry.content)
    )
      return entry
    const result: Evaluation = entry.conditional
      ? evaluateLore(entry.conditional, overrides, fields)
      : { content: '', reason: 'condition' }
    results.set(entry.id, result)
    return { ...entry, content: result.content }
  })
  return { lore, results }
}
