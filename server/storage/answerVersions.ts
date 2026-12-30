import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { AnswerSelection, AnswerPreview, MemorySnapshot } from '../../shared/types.ts'
import { loreCounts, type TokenReceipt } from '../../shared/chat/tokenReceipt.ts'
import { preserveEdits } from '../chat/pendingMemory.ts'
import { projectedVariables } from './sessionVariables.ts'

// The ordinary transcript always holds the selected text. Materialize the first
// version only when a second one is committed, or a member of the pair is edited.
type Row = { id: string; ordinal: number; total: number; edited_at: number | null; prior_input: number }
const fields = `v.id,v.ordinal,v.edited_at,v.prior_input,
  (SELECT max(ordinal) FROM answer_versions WHERE answer_id=v.answer_id) AS total`

function selection(row: Row): AnswerSelection {
  return {
    id: row.id,
    ordinal: row.ordinal,
    total: row.total,
    ...(row.edited_at !== null && { edited: true }),
    ...(row.prior_input && { priorInput: true }),
  }
}

export function pageSelections(db: DatabaseSync, roomId: string, start: number, end: number) {
  const rows = db
    .prepare(
      `SELECT v.answer_id,${fields}
    FROM turns a JOIN answer_versions v ON v.answer_id=a.id AND v.selected=1
    WHERE a.room_id=? AND a.position>=? AND a.position<?`,
    )
    .all(roomId, start, end) as (Row & { answer_id: string })[]
  return rows.length ? Object.fromEntries(rows.map((row) => [row.answer_id, selection(row)])) : undefined
}

export function answerPreview(
  db: DatabaseSync,
  roomId: string,
  answerId: string,
  target?: number | string,
): AnswerPreview {
  const pair = db
    .prepare(
      `SELECT a.content,a.position,q.id AS input,r.updated,r.count,t.body AS assets
    FROM turns a JOIN turns q ON q.room_id=a.room_id AND q.position=a.position-1 AND q.role='user'
    JOIN rooms r ON r.id=a.room_id LEFT JOIN turn_assets t ON t.turn_id=a.id
    WHERE a.id=? AND a.room_id=? AND a.role='assistant'`,
    )
    .get(answerId, roomId)
  if (!pair) throw new Error('입력과 답변을 다시 선택하세요.')
  const query = `SELECT ${fields},v.content,v.assets FROM answer_versions v WHERE v.answer_id=? AND `
  type Stored = Row & { content: string; assets: string }
  const saved = db.prepare(query + 'v.selected=1').get(answerId) as Stored | undefined
  const assets = JSON.parse(String(pair.assets ?? '[]'))
  if (saved && (saved.content !== pair.content || !isDeepStrictEqual(JSON.parse(saved.assets), assets)))
    throw new Error('저장된 답변과 버전이 다릅니다. 원문을 확인하세요.')
  const current = saved ? selection(saved) : { id: answerId, ordinal: 1, total: 1 }
  let row = saved
  if (target !== undefined && target !== current.ordinal && target !== current.id) {
    row = db
      .prepare(query + (typeof target === 'number' ? 'v.ordinal=?' : 'v.id=?'))
      .get(answerId, target) as Stored | undefined
    if (!row) throw new Error('이 대화에서 해당 답변 버전을 찾을 수 없습니다.')
  }
  const item = row ? selection(row) : current
  const match = db
    .prepare(
      `SELECT body
    FROM token_receipts WHERE room_id=? AND json_extract(body,'$.answerVersionId')=?
    AND json_extract(body,'$.messageId')=? AND json_extract(body,'$.kind') IN ('chat','retry')
    AND json_extract(body,'$.failed') IS NOT TRUE AND json_extract(body,'$.detached') IS NOT TRUE
    ORDER BY id DESC LIMIT 1`,
    )
    .get(roomId, item.id, answerId)
  const receipt: TokenReceipt | undefined = match && JSON.parse(String(match.body))
  const variables = db
    .prepare('SELECT body FROM variable_results WHERE answer_id=? AND version_id=?')
    .get(answerId, item.id)
  const variablePreview =
    item.id !== current.id && Number(pair.position) === Number(pair.count) - 1
      ? projectedVariables(db, roomId, { answerId, versionId: item.id })
      : undefined
  return {
    ...(variablePreview && { variablePreview }),
    updated: Number(pair.updated),
    position: Number(pair.position),
    inputId: String(pair.input),
    current,
    version: {
      ...item,
      content: row?.content ?? String(pair.content),
      assets: row ? JSON.parse(row.assets) : assets,
      ...(receipt && { model: receipt.model, at: receipt.at }),
      ...(receipt?.loreReport && { lore: loreCounts(receipt.loreReport) }),
      ...(variables && { variableResult: JSON.parse(String(variables.body)) }),
    },
  }
}

export function captureAnswer(db: DatabaseSync, roomId: string, answerId: string) {
  const { current, version } = answerPreview(db, roomId, answerId)
  if (current.total === 1)
    db.prepare(
      `INSERT INTO answer_versions(id,answer_id,ordinal,selected,content,assets)
      VALUES(?,?,1,1,?,?) ON CONFLICT(id) DO NOTHING`,
    ).run(answerId, answerId, version.content, JSON.stringify(version.assets))
  return current
}

export function finishAnswer(db: DatabaseSync, answerId: string, versionId?: string) {
  if (
    !db.prepare('UPDATE answer_versions SET selected=0 WHERE answer_id=? AND selected=1').run(answerId)
      .changes
  )
    throw new Error('변경할 답변을 다시 선택하세요.')
  const saved = versionId
    ? db.prepare('UPDATE answer_versions SET selected=1 WHERE answer_id=? AND id=?').run(answerId, versionId)
    : db
        .prepare(
          `INSERT INTO answer_versions(id,answer_id,ordinal,selected,content,assets)
        SELECT ?,t.id,(SELECT max(ordinal)+1 FROM answer_versions WHERE answer_id=t.id),1,t.content,coalesce(a.body,'[]')
        FROM turns t LEFT JOIN turn_assets a ON a.turn_id=t.id WHERE t.id=?`,
        )
        .run(randomUUID(), answerId)
  if (!saved.changes) throw new Error('답변 버전을 저장할 수 없습니다.')
}

// A draft choice is not the recorded turn. Editing it leaves the recorded
// content, memory and search attribution intact until a subsequent send.
export function editAlternative(
  db: DatabaseSync,
  roomId: string,
  answerId: string,
  versionId: string,
  content: string,
  assets: AnswerPreview['version']['assets'],
) {
  const now = Date.now()
  const changed = db
    .prepare(
      'UPDATE answer_versions SET content=?,assets=?,edited_at=? WHERE id=? AND answer_id=? AND selected=0',
    )
    .run(content, JSON.stringify(assets), now, versionId, answerId)
  if (!changed.changes) throw new Error('변경할 답변을 다시 선택하세요.')
  db.prepare('UPDATE rooms SET updated=max(updated+1,?) WHERE id=?').run(now, roomId)
}

export function markEdited(db: DatabaseSync, answerId: string, input: boolean) {
  if (input) db.prepare('UPDATE answer_versions SET prior_input=1 WHERE answer_id=?').run(answerId)
  else
    db.prepare(
      `UPDATE answer_versions SET edited_at=?,content=(SELECT content FROM turns WHERE id=?),
    assets=coalesce((SELECT body FROM turn_assets WHERE turn_id=?),'[]') WHERE answer_id=? AND selected=1`,
    ).run(Date.now(), answerId, answerId, answerId)
}

// Reapply only manually changed fields, never a model's whole snapshot. v0.1.5
// marks direct edits by note. New edits also carry a link to their exact base.
export function manualReplay(db: DatabaseSync, roomId: string, position: number) {
  const rows = db
    .prepare(
      `SELECT v.value,p.value AS prior FROM versions v
    LEFT JOIN manual_memory_edits m ON m.revision=v.id
    LEFT JOIN versions p ON p.owner=v.owner AND p.id=coalesce(m.previous,
      (SELECT max(id) FROM versions WHERE owner=v.owner AND id<v.id AND pos>=0))
    WHERE v.owner=? AND v.pos>? AND (m.revision IS NOT NULL OR v.note='직접 편집') ORDER BY v.id`,
    )
    .all('room:' + roomId, position)
  const changes = rows.map((row) => {
    if (!row.prior) throw new Error('직접 수정한 기억의 이전 기록을 확인할 수 없습니다.')
    return { before: JSON.parse(String(row.prior)).memory, after: JSON.parse(String(row.value)).memory }
  })
  return (base: MemorySnapshot) => {
    let memory = base.memory
    for (const { before, after } of changes) memory = preserveEdits(before, after, memory, [], 'rewind')
    return { memory, processed: base.processed }
  }
}
