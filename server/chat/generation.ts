import { completedTurns, memoryInterval } from '../../shared/types.ts'
import { memoryDefaults } from '../../shared/defaults.ts'
import { labEnabled } from '../../labs/registry.ts'
import type { Bot, MemoryContext, ModelConfig, Room, TurnChunk, Settings } from '../../shared/types.ts'
import type { TokenReceipt } from '../../shared/chat/tokenReceipt.ts'
import { requestRates } from '../../shared/models/promptCache.ts'
import { tierRates } from '../../shared/models/serviceTier.ts'
import { roomFlex } from '../../shared/models/flexAccess.ts'
import type { Store } from '../storage/store.ts'
import { requestBudget } from '../../shared/models/modelCatalog.ts'
import { searchChatPrice } from '../../shared/models/searchChat.ts'
import { snapshotSchema } from '../storage/schema.ts'
import type { Work } from './jobs.ts'
import { assertModelConsent } from '../models/connections.ts'
import { generate } from '../models/providers.ts'
import { SearchChat } from '../models/searchChat.ts'
import type { RecordingOwners } from '../../shared/characters/namesakeMemory.ts'
import { extractionSchema, mergeExtraction } from '../memory/extraction.ts'
import { MemoryOutputError } from '../memory/outputError.ts'
import { participantDirectory } from '../memory/prompt.ts'
import { tokens } from './transcript.ts'
import { recordingContext } from './context.ts'
import { variableResponse } from './variableEvents.ts'
import { finalizeAnswer, type AnswerPlan } from './finalizeAnswer.ts'
import { bindPromotions, preserveEdits, type SavedEdits } from './pendingMemory.ts'

type Generation = {
  settings: Settings
  model: ModelConfig
  budget: ReturnType<typeof requestBudget>
  batchId?: string
} & (
  | AnswerPlan
  | {
      kind: 'memory'
      room: Room
      spec: MemoryContext
      position: number
      saveMemory: (text: string, receipt: TokenReceipt) => void
    }
)

export async function generateForRoom(db: Store, work: Work, request: Generation) {
  const { room, settings, model, spec, kind, budget, batchId } = request
  const roomId = room.id
  const memory = kind === 'memory'
  const position = memory ? request.position : room.count + (kind === 'retry' ? -1 : 1)
  const promptCache = memory ? undefined : room.prefs.promptCache
  const optimize = !memory && spec.route?.cacheOptimization === 'interactions'
  const at = Date.now()
  const requestedTier = spec.route?.requestedTier
  // Automatic memory uses the same settings snapshot as the answer. Verify
  // the route again before starting a request, including unpriced models.
  const access = requestedTier === 'flex' && roomFlex(settings, model, undefined, budget.info.flex)
  if (access && !access.target) throw new Error('현재 모델에서 사용할 수 있는 처리 등급을 다시 선택하세요.')
  const searchPrice = !memory && spec.route?.searchChat ? searchChatPrice(model, budget.info) : undefined
  const engine = !memory && spec.route?.searchChat ? spec.route.routerSearchEngine : undefined
  const search = searchPrice || engine ? new SearchChat(engine) : undefined
  const standardRates = requestRates(model, budget.info.rates, promptCache, at)
  const receipt: TokenReceipt = {
    ...(optimize && { cacheOptimization: 'interactions' }),
    kind,
    batchId,
    connectionId: model.connectionId,
    ...(requestedTier && { requestedTier }),
    rates: tierRates(model, standardRates, requestedTier ?? 'standard', at, budget.info.flex),
    pricedAt:
      requestedTier === 'flex'
        ? (budget.info.flex?.checkedAt ?? budget.info.checkedAt)
        : budget.info.checkedAt,
    inputLimit: budget.input,
    position,
    usage: {},
    at,
    model: model.model,
    provider: model.provider,
    maxTokens: model.maxTokens,
    estimatedInput: spec.estimatedTokens,
    ...(!memory
      ? {
          inputParts: spec.inputParts,
          loreReport: spec.loreReport,
          memoryUsage: spec.memoryUsage,
          recallReport: spec.recallReport,
          turnNumber: spec.turnNumber,
          historyIncluded: spec.historyIncluded,
          historyAvailable: spec.historyAvailable,
        }
      : {}),
  }
  let saved: ReturnType<typeof finalizeAnswer>
  try {
    const variables = memory ? undefined : spec.variableRequest
    const events = variables && variableResponse(variables, work.delta)
    let interruption: 'limit' | 'incomplete' | undefined
    const raw = await work.run(memory ? 'memory' : 'answer', model, () =>
      generate(
        {
          ...model,
          ...(optimize && { featureCatalog: settings.featureCatalog }),
          info: budget.info,
          onIncompleteAnswer: (reason) => {
            interruption = reason
          },
          onMemoryFinish: memory
            ? (reason) => {
                receipt.memoryFinish = reason
              }
            : undefined,
        },
        spec.system,
        spec.messages,
        memory ? () => {} : (events?.push ?? work.delta),
        work.signal,
        memory ? extractionSchema : undefined,
        (counts) => {
          receipt.usage = counts
        },
        optimize
          ? { mode: 'interactions', prefixLength: spec.cachePrefixLength }
          : !memory && promptCache
            ? { preference: promptCache, prefixLength: spec.cachePrefixLength }
            : undefined,
        requestedTier && {
          requested: requestedTier,
          info: access ? access.info : budget.info.flex,
          received(actual) {
            receipt.serviceTier = actual
            receipt.rates = tierRates(model, standardRates, actual, at, budget.info.flex)
            receipt.pricedAt =
              actual === 'flex'
                ? (budget.info.flex?.checkedAt ?? budget.info.checkedAt)
                : budget.info.checkedAt
            receipt.standardRates = actual === 'flex' ? standardRates : undefined
          },
        },
        search,
      ),
    )
    const parsed = events?.finish(raw, interruption)
    const text = parsed?.text ?? raw
    if (parsed && !text.trim()) throw new Error('모델이 답변 본문을 반환하지 않았습니다.')
    receipt.estimatedVisible = tokens(text)
    if (search) receipt.searchChat = search.usage(searchPrice)
    work.signal.throwIfAborted()
    if (request.kind === 'memory') {
      db.transaction(() => {
        request.saveMemory(text, receipt)
        db.saveReceipt(roomId, receipt)
      })
      return
    }
    saved = finalizeAnswer(db, work, request, text, receipt, parsed?.result)
  } catch (error) {
    // A provider can charge for an empty reply or an unusable memory update.
    // Never invent a usage record for a call that may not have left the queue.
    if (search) receipt.searchChat = search.usage(searchPrice)
    if (memory && error instanceof MemoryOutputError) {
      receipt.memoryFailure = error.failure
      error.describe(receipt)
    }
    if (Object.keys(receipt.usage).length || search?.searched || receipt.memoryFailure)
      db.saveReceipt(roomId, { ...receipt, memoryUpdate: undefined, failed: true })
    throw error
  }
  // Update transient sources only after a successful commit, outside failure accounting.
  if (request.kind === 'chat' && request.pending) db.showSources(roomId, request.pending.answerId)
  if (saved.answerId) db.showSources(roomId, saved.answerId, search?.attribution(model.provider))
  return saved.edited
}

export async function summarize(
  db: Store,
  room: Room,
  s: Settings,
  bot: Bot,
  work: Work,
  batchId?: string,
  edited?: SavedEdits,
) {
  assertModelConsent(s, 'memory')
  if (!completedTurns(room.messages, room.messages.length, room.processed))
    throw new Error('새로 요약할 문답이 없습니다.')
  const p = room.prefs
  const previousIds: string[] = []
  const owners: RecordingOwners = new Map()
  const relationEvidence = new Map<number, string>()
  const spec = recordingContext(bot, room, s, { previousIds, owners, relationEvidence })
  const model = s.separate ? s.memory : { ...s.chat, temperature: memoryDefaults.temperature }
  const processed = room.processed + spec.consumed
  const throughTurn = completedTurns(room.messages, processed)
  const pendingTurns = completedTurns(room.messages) - throughTurn
  if (throughTurn === completedTurns(room.messages, room.processed))
    throw new Error('기억 입력 한도에 문답 한 쌍이 들어가지 않습니다. 기억 입력 한도를 늘려 주세요.')
  await generateForRoom(db, work, {
    room,
    settings: s,
    model,
    spec,
    kind: 'memory',
    batchId,
    position: processed - 1,
    budget: requestBudget(s, 'memory'),
    saveMemory(raw, receipt) {
      const chunks: TurnChunk[] = []
      const memory = mergeExtraction(
        room.memory,
        raw,
        participantDirectory(bot, p.userName, undefined, true, p),
        {
          bot,
          prefs: p,
          firstTurn: completedTurns(room.messages, room.processed) + 1,
          throughTurn,
          previousIds,
          owners,
          relationEvidence,
          formerPersonas: db.recordingExclusions(room.id),
          distinguishNamesakes: labEnabled(s, 'namesakes', p),
        },
        (chunk) => chunks.push(chunk),
      )
      const latest = db.roomUnchanged(room) ? room : db.room(room.id)
      if (latest.processed !== room.processed)
        throw new Error(
          '요약 범위가 변경돼 직접 저장한 기억을 유지했습니다. 범위를 확인한 뒤 다시 요약하세요.',
        )
      const proposed = edited ? preserveEdits(edited.base, edited.saved, memory, chunks) : memory
      const linked = latest === room ? proposed : bindPromotions(p, latest.prefs, proposed, chunks)
      const snapshot = snapshotSchema.parse({
        memory: preserveEdits(room.memory, latest.memory, linked, chunks),
        processed,
      })
      const revision = db.saveMemory(
        latest,
        snapshot,
        '모델 요약 · 메시지 ' + snapshot.processed + '개까지',
        'model',
        chunks,
      )
      receipt.memoryUpdate = {
        revision,
        chunkCount: chunks.length,
        localCount: Math.max(0, throughTurn - completedTurns(room.messages, room.processed) - chunks.length),
        throughTurn,
        pendingTurns,
        consumed: spec.consumed,
        remaining: room.count - processed,
        interval: batchId ? memoryInterval(p, s) : undefined,
      }
    },
  })
}
