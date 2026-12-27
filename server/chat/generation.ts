import { completedTurns, memoryInterval } from '../../shared/types.ts'
import { memoryDefaults } from '../../shared/defaults.ts'
import { labEnabled } from '../../labs/registry.ts'
import type {
  Bot,
  Context,
  MemoryContext,
  ModelConfig,
  Room,
  TurnChunk,
  Settings,
} from '../../shared/types.ts'
import type { TokenReceipt } from '../../shared/chat/tokenReceipt.ts'
import { requestRates, type PromptCache } from '../../shared/models/promptCache.ts'
import { tierRates } from '../../shared/models/serviceTier.ts'
import type { Store } from '../storage/store.ts'
import { requestBudget } from '../../shared/models/modelCatalog.ts'
import { searchChatPrice } from '../../shared/models/searchChat.ts'
import { snapshotSchema } from '../storage/schema.ts'
import type { Work } from './jobs.ts'
import { assertModelConsent } from '../models/connections.ts'
import { generate } from '../models/providers.ts'
import { SearchChat } from '../models/searchChat.ts'
import type { RecordingOwners } from '../memory/facts.ts'
import { extractionSchema, mergeExtraction } from '../memory/extraction.ts'
import { MemoryOutputError } from '../memory/outputError.ts'
import { participantDirectory } from '../memory/prompt.ts'
import { tokens } from './transcript.ts'
import { recordingContext } from './context.ts'
import { bindPromotions, preserveEdits, type SavedEdits } from './pendingMemory.ts'

export async function generateForRoom(
  db: Store,
  work: Work,
  {
    roomId,
    model,
    spec,
    promptCache,
    kind,
    position,
    budget,
    batchId,
  }: {
    roomId: string
    model: ModelConfig
    spec: Context | MemoryContext
    promptCache?: PromptCache
    kind: TokenReceipt['kind']
    position: number
    budget: ReturnType<typeof requestBudget>
    batchId?: string
  },
  save: (text: string, receipt: TokenReceipt) => void,
) {
  const memory = kind === 'memory'
  const at = Date.now()
  const requestedTier = spec.route?.requestedTier
  const searchPrice = !memory && spec.route?.searchChat ? searchChatPrice(model, budget.info) : undefined
  const engine = !memory && spec.route?.searchChat ? spec.route.routerSearchEngine : undefined
  const search = searchPrice || engine ? new SearchChat(engine) : undefined
  const standardRates = requestRates(model, budget.info.rates, memory ? undefined : promptCache, at)
  const receipt: TokenReceipt = {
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
    ...('inputParts' in spec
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
  try {
    const text = await work.run(memory ? 'memory' : 'answer', model, () =>
      generate(
        {
          ...model,
          info: budget.info,
          onMemoryFinish: memory
            ? (reason) => {
                receipt.memoryFinish = reason
              }
            : undefined,
        },
        spec.system,
        spec.messages,
        memory ? () => {} : work.delta,
        work.signal,
        memory ? extractionSchema : undefined,
        (counts) => {
          receipt.usage = counts
        },
        !memory && promptCache && 'inputParts' in spec
          ? { preference: promptCache, prefixLength: spec.cachePrefixLength }
          : undefined,
        requestedTier && {
          requested: requestedTier,
          info: budget.info.flex,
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
    receipt.estimatedVisible = tokens(text)
    if (search) receipt.searchChat = search.usage(searchPrice)
    work.signal.throwIfAborted()
    let answerId: string | undefined
    const commit = () => {
      save(text, receipt)
      answerId = db.saveReceipt(roomId, receipt)
      return answerId
    }
    if (memory) db.transaction(commit)
    else work.commitAnswer(commit)
    if (answerId) db.showSources(roomId, answerId, search?.attribution())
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
  await generateForRoom(
    db,
    work,
    {
      roomId: room.id,
      model,
      spec,
      kind: 'memory',
      batchId,
      position: processed - 1,
      budget: requestBudget(s, 'memory'),
    },
    (raw, receipt) => {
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
        throw new Error('요약 범위가 변경돼 직접 저장한 기억을 유지했습니다. 범위를 확인한 뒤 다시 요약하세요.')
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
  )
}
