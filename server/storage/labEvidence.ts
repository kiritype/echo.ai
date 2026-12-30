import type { DatabaseSync } from 'node:sqlite'
import { summarizeCache } from '../../shared/chat/cacheUsage.ts'
import type { TokenReceipt } from '../../shared/chat/tokenReceipt.ts'
import type { LabEvidence } from '../../shared/models/labEvidence.ts'
import { catalogModelId } from '../../shared/models/modelCatalog.ts'
import { connectedSettings } from '../../shared/models/modelRoutes.ts'
import { featureProvider } from '../../shared/models/reference.ts'
import { roomModelsValid } from '../../shared/models/roomModels.ts'
import type { Settings } from '../../shared/types.ts'
import { prefsSchema } from './schema.ts'

function verifiedFeature(receipt: TokenReceipt): LabEvidence['feature'] | undefined {
  const { provider, requestedTier, serviceTier, kind, cacheOptimization } = receipt
  if (
    (provider === 'google' || provider === 'openai' || provider === 'openrouter') &&
    requestedTier === 'flex' &&
    serviceTier === 'flex'
  )
    return 'flex'
  if (
    provider === 'vertex' &&
    kind !== 'memory' &&
    cacheOptimization === 'interactions' &&
    receipt.usage &&
    summarizeCache([receipt]).hit.requestsWithRead
  )
    return 'cacheOptimization'
}

export function recordEvidence(db: DatabaseSync, settings: Settings, receipt: TokenReceipt) {
  const { connectionId, provider, at, kind } = receipt
  if (
    !connectionId ||
    receipt.failed ||
    receipt.memoryFailure ||
    !['chat', 'retry', 'memory'].includes(kind) ||
    !Number.isSafeInteger(at) ||
    at <= 0 ||
    typeof receipt.model !== 'string'
  )
    return
  const feature = verifiedFeature(receipt)
  if (!feature) return
  const connection = connectedSettings(settings).connections.find((c) => c.id === connectionId)
  if (!connection || featureProvider(connection) !== provider) return
  const model = catalogModelId(receipt)
  if (!model || model.length > 200 || /\s/.test(model)) return
  db.prepare(
    `INSERT INTO lab_evidence(connection_id,provider,model,feature,first_at,last_at)
    VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET
    first_at=min(first_at,excluded.first_at), last_at=max(last_at,excluded.last_at)`,
  ).run(connectionId, provider, model, feature, at, at)
}

export function readEvidence(db: DatabaseSync): LabEvidence[] {
  return db
    .prepare(
      `SELECT feature, connection_id AS connectionId, provider, model,
      first_at AS firstAt, last_at AS lastAt FROM lab_evidence
      ORDER BY connection_id,provider,model,feature`,
    )
    .all()
    .map((row) => ({ ...row }) as LabEvidence)
}

// Only server-generated usage records live in token_receipts. Older records
// have no route ID, so require a matching, pre-existing room binding.
export function recoverEvidence(db: DatabaseSync, settings: Settings) {
  const rows = db.prepare(`SELECT t.body, r.prefs -> '$.models' AS models
    FROM token_receipts t JOIN rooms r ON t.room_id=r.id
    WHERE json_valid(t.body) AND (json_extract(t.body,'$.serviceTier')='flex'
      OR json_extract(t.body,'$.cacheOptimization')='interactions')`)
  for (const row of rows.iterate()) {
    if (!row.models) continue
    const models = prefsSchema.shape.models.safeParse(JSON.parse(String(row.models))).data
    if (!models || !roomModelsValid(settings, models)) continue
    const receipt = JSON.parse(String(row.body)) as TokenReceipt
    const role = receipt.kind === 'memory' && models.separate ? models.memory : models.chat
    if (role.connectionId === receipt.connectionId) recordEvidence(db, settings, receipt)
  }
}

// A connection name or key can change in place. A replacement destination or
// a recycled connection ID must start without the former route's evidence.
export function forgetReplacedRoutes(db: DatabaseSync, prior: Settings, next: Settings) {
  const connections = new Map(connectedSettings(next).connections.map((c) => [c.id, c]))
  for (const old of connectedSettings(prior).connections) {
    const current = connections.get(old.id)
    if (
      current?.provider !== old.provider ||
      current.baseUrl !== old.baseUrl ||
      current.routeId !== old.routeId
    )
      db.prepare('DELETE FROM lab_evidence WHERE connection_id=?').run(old.id)
  }
}
