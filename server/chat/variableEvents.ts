import {
  variableRanges,
  eligibleRules,
  fitsVariable,
  displayVariables,
  type SessionVariables,
  type VariableResult,
  type VariableRule,
} from '../../shared/chat/sessionVariables.ts'
import type { Context } from '../../shared/types.ts'

const marker = '<echo-events'
const end = '</echo-events>'
const maxReport = 4096
function partial(raw: string) {
  const at = raw.lastIndexOf('<')
  if (at < 0 || raw.length - at >= marker.length || !marker.startsWith(raw.slice(at))) return -1
  return at === 0 || raw[at - 1] === '\n' || raw.length - at >= 5 ? at : -1
}

function apply(config: SessionVariables, rules: VariableRule[], aliases: string[]): VariableResult {
  const totals = new Map<string, { delta: number; spent: number; reasons: string[] }>()
  for (const alias of aliases) {
    const rule = rules[Number(alias.slice(1)) - 1]
    if (!rule) return { changes: [], warning: 'invalid' }
    for (const { variableId, delta } of rule.effects) {
      const total = totals.get(variableId) ?? { delta: 0, spent: 0, reasons: [] }
      total.delta += delta
      total.spent += Math.abs(delta)
      total.reasons.push(rule.event)
      totals.set(variableId, total)
    }
  }
  const changes: VariableResult['changes'] = []
  for (const v of config.variables) {
    const total = totals.get(v.id)
    if (!total) continue
    const after = Number(v.value) + total.delta
    if (
      !Number.isSafeInteger(total.spent) ||
      total.spent > (v.maxDelta ?? Infinity) ||
      !fitsVariable(v, after)
    )
      return { changes: [], warning: 'range' }
    changes.push({
      variableId: v.id,
      label: v.label,
      unit: v.unit,
      before: v.value,
      after,
      reason: total.reasons.join(' · '),
    })
  }
  return { changes }
}

// No markup may own the final line, even when the model has left a fence open.
function inExample(raw: string, at: number) {
  for (const span of variableRanges(raw)) {
    if (span.start >= at) break
    if (span.end > at) return true
  }
  return false
}

function readReport(
  raw: string,
  nonce: string,
  rules: VariableRule[],
  config: SessionVariables,
): VariableResult {
  const at = raw.indexOf(marker)
  if (at < 0) return { changes: [], warning: partial(raw) >= 0 ? 'invalid' : 'missing' }
  const invalid: VariableResult = { changes: [], warning: 'invalid' }
  if (raw[at - 1] !== '\n' || raw.length - at > maxReport || inExample(raw, at)) return invalid
  const tag = marker + ' id="' + nonce + '">'
  if (!raw.startsWith(tag, at)) return invalid
  const tail = raw.slice(at + tag.length).trimEnd()
  if (!tail.endsWith(end)) return invalid
  const data = tail.slice(0, -end.length)
  // Accept exactly one events field. JSON.parse alone would swallow duplicate keys.
  if (
    /[^\S \t\n\r]/.test(data) ||
    !/^\s*\{\s*"events"\s*:\s*\[\s*(?:"R[1-9]\d?"(?:\s*,\s*"R[1-9]\d?")*)?\s*\]\s*\}\s*$/.test(data)
  )
    return invalid
  const { events } = JSON.parse(data) as { events: string[] }
  if (new Set(events).size !== events.length) return invalid
  return apply(config, rules, events)
}

export function variableResponse(
  { config, nonce, references }: NonNullable<Context['variableRequest']>,
  emit: (text: string) => void,
) {
  const rules = eligibleRules(config, references)
  // A previous report may be echoed even when all enabled rules were filtered out this turn.
  const watchReports = config.rules.some((rule) => rule.enabled)
  let pending = ''
  let held = false
  let sent = 0

  // The provider already accumulates the raw reply. Keep just the ambiguous suffix here.
  function push(chunk: string) {
    if (!watchReports) return emit(chunk)
    if (held) return
    const text = pending + chunk
    let i = text.indexOf(marker)
    held = i >= 0
    if (!held) {
      i = text.length
      const last = text.lastIndexOf('<')
      if (last >= 0 && text.length - last < marker.length && marker.startsWith(text.slice(last))) i = last
    }
    if (text[i - 1] === '\n') i--
    if (text[i - 1] === '\r') i--
    if (i > 0) emit(text.slice(0, i))
    sent += i
    pending = held ? '' : text.slice(i)
  }

  function finish(raw: string, interruption?: 'limit' | 'incomplete') {
    let text = raw
    let result: VariableResult = { changes: [] }
    if (rules.length || held) {
      result = !rules.length
        ? { changes: [], warning: 'invalid' }
        : interruption
          ? { changes: [], warning: interruption }
          : readReport(raw, nonce, rules, config)
      // Drop broken or repeated control blocks too. Keep any ordinary prose after a bad report.
      const cut = partial(raw)
      const rest = raw
        .slice(sent, cut < 0 ? undefined : cut)
        .replace(/\r?\n?<echo-events[\s\S]*?(?:<\/echo-events>|$)/g, '')
        .trimEnd()
      if (rest) emit(rest)
      text = raw.slice(0, sent) + rest
    } else if (pending) emit(pending)
    if (config.outputTemplate) {
      const after = new Map(result.changes.map((c) => [c.variableId, c.after]))
      const variables = config.variables.map((v) => ({ ...v, value: after.get(v.id) ?? v.value }))
      result.display = displayVariables(config.outputTemplate, { ...config, variables })
    }
    return { text, result }
  }
  return { push, finish }
}
