import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { Room } from '../../shared/types.ts'
import {
  validValue,
  type SessionVariables,
  type VariableChange,
  type VariableHistoryEntry,
  type VariableResult,
} from '../../shared/chat/sessionVariables.ts'

// The first version uses the answer ID, even before a candidate row exists.
// Its snapshot is shared by every retry. Branches take a copy for their own first version.
const firstVersion = 'JOIN variable_results first ON first.answer_id=a.id AND first.version_id=a.id'
const selection = (preview: boolean) => `FROM turns a
  LEFT JOIN answer_versions v ON v.answer_id=a.id AND v.selected=1
  JOIN variable_results r ON r.answer_id=a.id AND r.version_id=${preview ? 'CASE WHEN a.id=? THEN ? ELSE coalesce(v.id,a.id) END' : 'coalesce(v.id,a.id)'}`
const selected = selection(false)

export function variablePage(
  db: DatabaseSync,
  id: string,
  start: number,
  end: number,
): Pick<Room, 'variableResults' | 'variableInputs'> {
  const results = db
    .prepare(
      `SELECT a.id, r.body ${selected}
       WHERE a.room_id=? AND a.position>=? AND a.position<?`,
    )
    .all(id, start, end)
  // Retries share the user message even if a particular answer has no variable result.
  // Editing it invalidates that expansion until the matching wording is used again.
  const inputs = db
    .prepare(
      `SELECT q.id,i.sent_input FROM turns q
       JOIN variable_inputs i ON i.input_id=q.id AND i.raw_input=q.content
       WHERE q.room_id=? AND q.position>=? AND q.position<?`,
    )
    .all(id, start, end)
  return {
    ...(results.length && {
      variableResults: Object.fromEntries(results.map((r) => [r.id, JSON.parse(String(r.body))])),
    }),
    ...(inputs.length && {
      variableInputs: Object.fromEntries(inputs.map((i) => [i.id, String(i.sent_input)])),
    }),
  }
}

export function variableStart(db: DatabaseSync, id: string, pos: number): SessionVariables | undefined {
  const row = db
    .prepare(
      `SELECT first.before_state FROM turns a ${firstVersion}
    WHERE a.room_id=? AND a.position=?`,
    )
    .get(id, pos)
  return row && JSON.parse(String(row.before_state))
}

function applyResult(before: SessionVariables, result: VariableResult): SessionVariables {
  const changes = new Map(result.changes.map((c) => [c.variableId, c.after]))
  return {
    ...before,
    variables: before.variables.map((v) => ({ ...v, value: changes.get(v.id) ?? v.value })),
  }
}

export function recordResult(
  db: DatabaseSync,
  id: string,
  before: SessionVariables,
  result: VariableResult,
  sentInput?: string,
) {
  const row = db
    .prepare(
      `SELECT a.id, a.position, coalesce(v.id,a.id) AS version, q.id AS input, q.content, m.prefs
    FROM rooms m JOIN turns a ON a.room_id=m.id AND a.position=m.count-1 AND a.role='assistant'
    JOIN turns q ON q.room_id=a.room_id AND q.position=a.position-1 AND q.role='user'
    LEFT JOIN answer_versions v ON v.answer_id=a.id AND v.selected=1
    WHERE m.id=?`,
    )
    .get(id)
  if (!row) throw new Error('마지막 입력과 답변을 확인하세요.')
  const expected =
    row.id === row.version
      ? JSON.parse(String(row.prefs)).sessionVariables
      : variableStart(db, id, Number(row.position))
  if (!isDeepStrictEqual(expected, before)) throw new Error('세션 변수가 변경되었습니다. 다시 확인해 주세요.')
  if (sentInput !== undefined && sentInput !== row.content)
    db.prepare(
      `INSERT INTO variable_inputs(input_id,raw_input,sent_input) VALUES(?,?,?)
       ON CONFLICT(input_id,raw_input) DO NOTHING`,
    ).run(row.input, row.content, sentInput)
  db.prepare(
    `INSERT INTO variable_results(answer_id,version_id,before_state,body)
    VALUES(?,?,?,?)`,
  ).run(row.id, row.version, row.id === row.version ? JSON.stringify(before) : null, JSON.stringify(result))
  restoreVariables(db, id)
}

export function recordEdit(
  db: DatabaseSync,
  id: string,
  at: number,
  before: SessionVariables | undefined,
  next: SessionVariables,
) {
  const prior = new Map(before?.variables.map((v) => [v.id, v]))
  const variables = new Map(prior)
  for (const v of next.variables) variables.set(v.id, v)
  const changes: VariableChange[] = []
  for (const [variableId, { label, unit }] of variables) {
    const old = prior.get(variableId)
    const value = next.variables.find((v) => v.id === variableId)
    if (old?.kind === value?.kind && old?.value === value?.value) continue
    const action = !old ? 'add' : !value ? 'delete' : value.value === value.initial ? 'reset' : undefined
    changes.push({ variableId, label, unit, before: old?.value ?? '—', after: value?.value ?? '—', action })
  }
  db.prepare(
    `INSERT INTO variable_edits(room_id,position,at,config,changes)
    SELECT id,count,?,?,? FROM rooms WHERE id=?`,
  ).run(at, JSON.stringify(next), JSON.stringify(changes), id)
}

export function variableHistory(db: DatabaseSync, id: string): VariableHistoryEntry[] {
  const rows = db
    .prepare(
      `SELECT at,position,changes FROM variable_edits
    WHERE room_id=? AND changes<>'[]' ORDER BY id`,
    )
    .all(id)
  return rows.map((row) => ({
    at: Number(row.at),
    position: Number(row.position),
    changes: JSON.parse(String(row.changes)),
  }))
}

// An edit replaces definitions, but only explicitly corrected values are absolute.
function replayEdit(
  current: SessionVariables | undefined,
  next: SessionVariables,
  changes: VariableChange[],
) {
  if (!current) return next
  const prior = new Map(current.variables.map((v) => [v.id, v.value]))
  for (const change of changes) prior.delete(change.variableId)
  return {
    ...next,
    variables: next.variables.map((v) => {
      const value = prior.get(v.id)
      return value !== undefined && validValue(v, value) ? { ...v, value } : v
    }),
  }
}

// Apply the exact same edits for a pending version and for the committed path.
export function projectedVariables(
  db: DatabaseSync,
  id: string,
  preview?: { answerId: string; versionId: string },
): SessionVariables | undefined {
  const row = db
    .prepare(
      `SELECT a.position, first.before_state, r.body ${selection(!!preview)} ${firstVersion}
    WHERE a.room_id=? ORDER BY a.position DESC LIMIT 1`,
    )
    .get(...(preview ? [preview.answerId, preview.versionId, id] : [id]))
  let current = row && applyResult(JSON.parse(String(row.before_state)), JSON.parse(String(row.body)))
  const edits = db
    .prepare(
      `SELECT config,changes FROM variable_edits
    WHERE room_id=? AND position>? ORDER BY id`,
    )
    .iterate(id, row?.position ?? -1)
  for (const edit of edits)
    current = replayEdit(current, JSON.parse(String(edit.config)), JSON.parse(String(edit.changes)))
  return current
}

export function restoreVariables(db: DatabaseSync, id: string) {
  const current = projectedVariables(db, id)
  if (current)
    db.prepare("UPDATE rooms SET prefs=json_set(prefs,'$.sessionVariables',json(?)) WHERE id=?").run(
      JSON.stringify(current),
      id,
    )
}

// Each copied answer starts its own version history with the new message ID.
const copyResult = `INSERT INTO variable_results(answer_id,version_id,before_state,body)
  SELECT dst.id,dst.id,first.before_state,r.body`

export function copyVariables(db: DatabaseSync, source: string, id: string, count: number) {
  db.prepare(
    `INSERT INTO variable_inputs(input_id,raw_input,sent_input)
     SELECT dst.id,i.raw_input,i.sent_input FROM turns q
     JOIN variable_inputs i ON i.input_id=q.id AND i.raw_input=q.content
     JOIN turns dst ON dst.room_id=? AND dst.position=q.position
     WHERE q.room_id=?`,
  ).run(id, source)
  db.prepare(
    `${copyResult} ${selected} ${firstVersion}
    JOIN turns dst ON dst.room_id=? AND dst.position=a.position
    WHERE a.room_id=?`,
  ).run(id, source)
  // Edits made after the branch answer belong to the parent's next turn.
  db.prepare(
    `INSERT INTO variable_edits(room_id,position,at,config,changes)
    SELECT ?,position,at,config,changes FROM variable_edits
    WHERE room_id=? AND position<? ORDER BY id`,
  ).run(id, source, count)
  restoreVariables(db, id)
}

export function copyAlternative(
  db: DatabaseSync,
  source: string,
  id: string,
  position: number,
  version: string,
) {
  db.prepare(
    `${copyResult} FROM turns a ${firstVersion} JOIN variable_results r ON r.answer_id=a.id
    JOIN turns dst ON dst.room_id=? AND dst.position=a.position
    WHERE a.room_id=? AND a.position=? AND r.version_id=?`,
  ).run(id, source, position, version)
  restoreVariables(db, id)
}
