import type { DatabaseSync } from 'node:sqlite'
import type { TokenUsage } from '../../shared/chat/tokenReceipt.ts'
import type { ModelConfig, Rates } from '../../shared/types.ts'

// These events have a different lifetime from the image shown on a turn.
// Replacing an image retains its usage. Branching does not duplicate it.
export const sceneUsageSchema = `
  CREATE TABLE IF NOT EXISTS scene_usage (
    id INTEGER PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    body TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS scene_usage_by_room ON scene_usage(room_id)
`

function record(db: DatabaseSync, roomId: string, body: object) {
  // An in-flight provider call may finish after the room was deleted.
  db.prepare('INSERT INTO scene_usage(room_id, body) SELECT id, ? FROM rooms WHERE id=?').run(
    JSON.stringify(body),
    roomId,
  )
}

export function recordSceneUsage(
  db: DatabaseSync,
  roomId: string,
  { provider, model, connectionId }: ModelConfig,
  usage: TokenUsage,
  rates: Rates | undefined,
  failed: boolean,
  at: number,
) {
  record(db, roomId, { kind: 'scene', at, provider, model, connectionId, usage, rates, failed })
}

export function recordSceneImage(db: DatabaseSync, roomId: string, at: number, checkpoint?: string) {
  record(db, roomId, { kind: 'image', at, provider: 'comfyui', model: checkpoint || '로컬 이미지 생성' })
}
