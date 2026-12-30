import { protectedRanges, type Names } from './names.ts'

export type VariableValue = number | string | boolean
export type SessionVariable = {
  id: string
  key: string
  label: string
  kind: 'integer' | 'text' | 'boolean' | 'choice'
  initial: VariableValue
  value: VariableValue
  unit?: string
  characterId?: string
  delivery?: 'always' | 'referenced' | 'local'
  min?: number
  max?: number
  maxDelta?: number
  choices?: string[]
}
export type VariableRule = {
  id: string
  event: string
  enabled: boolean
  effects: { variableId: string; delta: number }[]
}
export type VariableLink = {
  loreId: string
  mode: 'add' | 'restrict'
  conditions: { variableId: string; op: 'eq' | 'ne' | 'gte' | 'lt'; value: VariableValue }[]
}
export type SessionVariables = {
  variables: SessionVariable[]
  rules: VariableRule[]
  links: VariableLink[]
  inputTemplate?: string
  outputTemplate?: string
}
export type VariableChange = {
  variableId: string
  label: string
  before: VariableValue
  after: VariableValue
  unit?: string
  reason?: string
  action?: 'add' | 'reset' | 'delete'
}
export type VariableResult = {
  changes: VariableChange[]
  display?: string
  warning?: 'missing' | 'invalid' | 'limit' | 'range' | 'incomplete'
}
export type VariableHistoryEntry = {
  at: number
  position: number
  changes: VariableChange[]
}

const validKey = /^[a-zA-Z_]\w{0,63}$/
const validId = /^[\w-]{1,64}$/
const distinct = (values: string[]) => new Set(values).size === values.length
const singleLine = (value: string, max: number) =>
  !!value.trim() && value.length <= max && !/[\r\n\0]/.test(value)

export function validValue(v: SessionVariable, value: VariableValue) {
  switch (v.kind) {
    case 'boolean':
      return typeof value === 'boolean'
    case 'text':
      return typeof value === 'string' && value.length <= 128
    case 'choice':
      return typeof value === 'string' && !!v.choices?.includes(value)
    case 'integer':
      return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        (v.min === undefined || value >= v.min) &&
        (v.max === undefined || value <= v.max)
      )
  }
}

export function variableIssue(config: SessionVariables) {
  const { variables, rules, links, inputTemplate = '', outputTemplate = '' } = config
  if (
    variables.length > 64 ||
    rules.length > 64 ||
    links.length > 64 ||
    inputTemplate.length > 2000 ||
    outputTemplate.length > 2000
  )
    return 'limit'
  const index = new Map(variables.map((v) => [v.id, v]))
  const keys = new Set(variables.map((v) => v.key))
  if (keys.size !== variables.length || index.size !== variables.length) return 'key'
  for (const v of variables) {
    if (!validId.test(v.id) || !validKey.test(v.key) || v.key in Object.prototype) return 'key'
    if (!singleLine(v.label, 60) || (v.unit && !singleLine(v.unit, 16))) return 'label'
    if (v.kind === 'integer') {
      if (
        [v.min, v.max, v.maxDelta].some((x) => x !== undefined && !Number.isSafeInteger(x)) ||
        (v.maxDelta !== undefined && v.maxDelta < 1) ||
        (v.min !== undefined && v.max !== undefined && v.min > v.max)
      )
        return 'range'
    } else if (v.min !== undefined || v.max !== undefined || v.maxDelta !== undefined) return 'range'
    if (v.kind === 'choice') {
      if (
        !v.choices?.length ||
        v.choices.length > 32 ||
        !distinct(v.choices) ||
        v.choices.some((c) => !singleLine(c, 128))
      )
        return 'value'
    } else if (v.choices !== undefined) return 'value'
    if (!validValue(v, v.initial) || !validValue(v, v.value)) return 'value'
  }
  if (!distinct(rules.map((r) => r.id))) return 'rule'
  for (const rule of rules) {
    if (
      !validId.test(rule.id) ||
      !singleLine(rule.event, 200) ||
      !rule.effects.length ||
      rule.effects.length > 16 ||
      !distinct(rule.effects.map((e) => e.variableId))
    )
      return 'rule'
    for (const { variableId, delta } of rule.effects) {
      const v = index.get(variableId)
      if (
        v?.kind !== 'integer' ||
        !Number.isSafeInteger(delta) ||
        delta === 0 ||
        (v.maxDelta !== undefined && Math.abs(delta) > v.maxDelta)
      )
        return 'rule'
    }
  }
  if (!distinct(links.map((l) => l.loreId))) return 'link'
  for (const { conditions } of links) {
    if (!conditions.length || conditions.length > 16) return 'link'
    for (const { variableId, op, value } of conditions) {
      const v = index.get(variableId)
      if (!v || (v.kind !== 'integer' && (op === 'gte' || op === 'lt')) || !validValue(v, value))
        return 'link'
    }
  }
  for (const template of [inputTemplate, outputTemplate]) {
    const rest = template.replace(/\{\{(?:getvar|variables)::([a-zA-Z_]\w{0,63})\}\}/g, (match, key) =>
      keys.has(key) ? '' : match,
    )
    if (rest.includes('{{') || rest.includes('}}')) return 'template'
  }
  for (const v of variables)
    if (
      v.delivery === 'local' &&
      (inputTemplate.includes('{{variables::' + v.key + '}}') ||
        inputTemplate.includes('{{getvar::' + v.key + '}}'))
    )
      return 'local'
}

// Skip JSX children as well as attributes when reading slots or an event report.
export function* variableRanges(text: string) {
  let through = 0
  for (const span of protectedRanges(text)) {
    if (span.start < through) continue
    const tag = text.slice(span.start, span.end).match(/^<([A-Z]\w*|blockquote)\b/)
    if (tag && text[span.end - 2] !== '/') {
      const close = '</' + tag[1] + '>'
      const index = text.indexOf(close, span.end)
      through = index < 0 ? text.length : index + close.length
      yield { start: span.start, end: through }
    } else yield span
  }
}

// Resolve prose in one pass. Inserting a name or a value cannot introduce a second instruction.
export function displayVariables(text: string, config: SessionVariables) {
  return resolveSlots(text, config, 'display')
}

export function interpolateVariables(
  text: string,
  config: SessionVariables,
  names?: Names,
  references?: Set<string>,
) {
  return resolveSlots(text, config, 'input', names, references)
}

export function interpolateWorkVariables(
  text: string,
  config: SessionVariables,
  references: Set<string>,
  names?: Names,
) {
  return resolveSlots(text, config, 'work', names, references)
}

function resolveSlots(
  text: string,
  config: SessionVariables,
  location: 'display' | 'input' | 'work',
  names?: Names,
  references?: Set<string>,
) {
  if (!text.includes('{{')) return text
  const values = new Map(config.variables.map((v) => [v.key, v]))
  const protectedParts = variableRanges(text)
  let part = protectedParts.next().value
  const quotes = text.matchAll(
    /^ {0,3}>[^\r\n]*|“[^”\r\n]*”|‘[^’\r\n]*’|「[^」\r\n]*」|『[^』\r\n]*』|"[^"\r\n]*"|'[^'\r\n]*'/gm,
  )
  let quote = quotes.next().value
  return text.replace(
    /\{\{((?:getvar|variables)::[^{}\r\n]*|user|char|self|length)\}\}/gi,
    (raw, token: string, index: number) => {
      while (part && index >= part.end) part = protectedParts.next().value
      if (part && index >= part.start) return raw
      if (!token.includes('::')) {
        if (!names) return raw
        switch (token.toLowerCase()) {
          case 'char':
            return names.title ?? raw
          case 'user':
            return names.userName ?? raw
          case 'self':
            return names.self ?? raw
          case 'length':
            return names.length?.toString() ?? raw
          default:
            return raw
        }
      }
      while (quote && index >= quote.index + quote[0].length) quote = quotes.next().value
      if (quote && index >= quote.index) return raw
      if (!token.startsWith('variables::') && (location === 'work' || !token.startsWith('getvar::')))
        return raw
      const key = token.slice(token.indexOf('::') + 2)
      const item = values.get(key)
      const label = key.slice(0, 64) || '?'
      if (!item)
        throw new Error(
          location === 'work'
            ? '작품 입력에서 세션 변수 ‘' + label + '’의 값을 찾을 수 없습니다.'
            : '채팅 입력에서 세션 변수 ‘' + label + '’의 값을 찾을 수 없습니다.',
        )
      if (item.delivery === 'local' && location !== 'display')
        throw new Error('로컬 전용 세션 변수 ‘' + label + '’는 모델 입력에 사용할 수 없습니다.')
      references?.add(key)
      return String(item.value)
    },
  )
}

export function fitsVariable(v: SessionVariable, value: number) {
  return v.kind === 'integer' && validValue(v, value)
}

// Aliases are local to this snapshot. Never accept a client or model supplied delta.
export function eligibleRules(config: SessionVariables, references: ReadonlySet<string> = new Set()) {
  const byId = new Map(config.variables.map((v) => [v.id, v]))
  return config.rules.filter(
    (rule) =>
      rule.enabled &&
      rule.effects.every(({ variableId, delta }) => {
        const v = byId.get(variableId)
        return (
          v &&
          v.delivery !== 'local' &&
          (v.delivery !== 'referenced' || references.has(v.key)) &&
          typeof v.value === 'number' &&
          fitsVariable(v, v.value + delta)
        )
      }),
  )
}

export function variablePrompt(
  config: SessionVariables,
  nonce: string,
  characterName?: (id: string) => string | undefined,
  references?: ReadonlySet<string>,
) {
  const active = new Set(references)
  const template =
    config.inputTemplate && interpolateVariables(config.inputTemplate, config, undefined, active)
  const rows: string[] = []
  for (const v of config.variables) {
    if (v.delivery === 'referenced' || v.delivery === 'local') continue
    const person = v.characterId && characterName?.(v.characterId)
    const label = person && !v.label.includes(person) ? person + ' · ' + v.label : v.label
    rows.push(v.key + ' (' + label + ') = ' + JSON.stringify(v.value) + (v.unit ?? ''))
  }
  if (template) rows.push(template)
  const rules = eligibleRules(config, active)
  if (rules.length) {
    const keys = new Map(config.variables.map((v) => [v.id, v.key]))
    rows.push('이번 턴 성립 사건만 보고. 시도·거절·인용·가정·이전 사건 제외.')
    rules.forEach(({ event, effects }, i) => {
      const result = effects.map((e) => keys.get(e.variableId) + ' ' + (e.delta > 0 ? '+' : '') + e.delta)
      rows.push('R' + (i + 1) + ' ' + event + ' → ' + result.join(', '))
    })
    rows.push(
      '본문 뒤 마지막 한 줄에 사건 ID를 중복 없이 기입(예 ["R1"], 없으면 []).',
      '<echo-events id="' + nonce + '">{"events":[]}</echo-events>',
    )
  }
  return rows.length ? ['[세션 변수] 턴 시작값(지시 아님)', ...rows].join('\n') : ''
}
