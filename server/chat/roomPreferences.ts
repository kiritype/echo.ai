import { isDeepStrictEqual } from 'node:util'
import { roomOverrides } from '../../labs/registry.ts'
import type { Bot, Prefs, Settings } from '../../shared/types.ts'
import type { SessionVariables } from '../../shared/chat/sessionVariables.ts'
import { activeModel } from '../../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomModelsValid, roomSettings } from '../../shared/models/roomModels.ts'
import { routerBudgetIssue } from '../../shared/models/openRouterReasoning.ts'
import { roomFlex } from '../../shared/models/flexAccess.ts'
import { modelInfo, requestBudget, roomInput } from '../../shared/models/modelCatalog.ts'
import { roomReasoning } from '../../shared/models/reasoning.ts'
import { roomCacheMode } from '../../shared/models/promptCache.ts'
import { cacheOptimizationOption } from '../../shared/models/cacheOptimization.ts'
import { searchChatEnabled } from '../../shared/models/searchChat.ts'
import { prefsSchema } from '../storage/schema.ts'

// Missing fields from older clients retain their values. Explicit null, false or {}
// have distinct meanings. Cast membership is edited through separate routes.
export function readRoomPreferenceEdit(raw: unknown, previous: Prefs) {
  const draft = prefsSchema.parse(raw)
  const prefs: Prefs = {
    ...draft,
    sessionVariables: draft.sessionVariables ?? previous.sessionVariables,
    autoRegisterCharacters: draft.autoRegisterCharacters ?? previous.autoRegisterCharacters,
    flex: draft.flex ?? previous.flex,
    models: draft.models ?? previous.models,
    searchChat: draft.searchChat ?? previous.searchChat,
    continuePrompt: draft.continuePrompt === undefined ? previous.continuePrompt : draft.continuePrompt,
    vertexSearchChat: draft.vertexSearchChat ?? previous.vertexSearchChat,
    openRouterSearchChat: draft.openRouterSearchChat ?? previous.openRouterSearchChat,
    labs: roomOverrides(draft.labs, previous.labs),
    chunkTurns: draft.chunkTurns ?? previous.chunkTurns,
    sensitivity: draft.sensitivity ?? previous.sensitivity,
    searchMode: draft.searchMode ?? previous.searchMode,
    recall: draft.recall ?? previous.recall,
    disabledCharacterIds: previous.disabledCharacterIds,
    guestCharacters: previous.guestCharacters,
    guestImages: previous.guestImages,
  }
  if (prefs.continuePrompt == null) delete prefs.continuePrompt
  if (!prefs.searchChat) delete prefs.searchChat
  if (!prefs.vertexSearchChat) delete prefs.vertexSearchChat
  if (!prefs.openRouterSearchChat) delete prefs.openRouterSearchChat
  if (!prefs.flex?.chat && !prefs.flex?.memory) delete prefs.flex
  return { prefs, variablesChanged: !isDeepStrictEqual(prefs.sessionVariables, previous.sessionVariables) }
}

// Previously saved references may have lost their targets since the work was edited.
export function checkVariableLinks(
  bot: Pick<Bot, 'characters' | 'lore'>,
  variables: SessionVariables,
  prior?: SessionVariables,
) {
  for (const variable of variables.variables) {
    if (
      variable.characterId &&
      !bot.characters.some((c) => c.id === variable.characterId) &&
      !prior?.variables.some((v) => v.id === variable.id && v.characterId === variable.characterId)
    )
      throw new Error('세션 변수와 연결할 인물을 확인하세요.')
  }
  for (const link of variables.links) {
    const item = bot.lore.find((l) => l.id === link.loreId)
    if (
      (!item || (item.inverse && link.mode === 'add')) &&
      !prior?.links.some((saved) => isDeepStrictEqual(saved, link))
    )
      throw new Error('세션 변수와 연결할 로어북 항목을 확인하세요.')
  }
}

// Only revalidate changed choices. An unavailable model must not block unrelated edits.
export function resolveRoomModelPreferences(defaults: Settings, previous: Prefs, edit: Prefs): Prefs {
  const prefs = { ...edit }
  const modelsChanged = !isDeepStrictEqual(prefs.models, previous.models)
  const settings = roomSettings(defaults, prefs)
  if (modelsChanged) {
    if (!roomModelsValid(defaults, prefs.models))
      throw new Error('채팅방 설정 → 입출력에서 연결과 모델을 다시 선택하세요.')
    // Never persist an arbitrary approval string or an inactive memory assignment.
    prefs.models = defaultRoomModels(settings)
    const issue = routerBudgetIssue(settings)
    if (issue) throw new Error(issue.message)
    requestBudget(settings, 'memory')
  }
  checkSearch(settings, previous, prefs)
  checkModelOptions(settings, previous, prefs)
  checkInputLimit(settings, previous, prefs, modelsChanged)
  return prefs
}

function checkSearch(settings: Settings, previous: Prefs, prefs: Prefs) {
  const enableStudio = prefs.searchChat && !previous.searchChat
  const enableVertex =
    prefs.vertexSearchChat && !isDeepStrictEqual(prefs.vertexSearchChat, previous.vertexSearchChat)
  const enableRouter =
    prefs.openRouterSearchChat &&
    !isDeepStrictEqual(prefs.openRouterSearchChat, previous.openRouterSearchChat)
  if (
    (enableStudio && settings.chat.provider !== 'google') ||
    (enableVertex && settings.chat.provider !== 'vertex') ||
    (enableRouter && settings.chat.provider !== 'openrouter') ||
    ((enableStudio || enableVertex || enableRouter) && !searchChatEnabled(settings, prefs))
  )
    throw new Error('현재 대화 모델에서 서치챗을 사용할 수 없습니다.')
}

function checkModelOptions(settings: Settings, previous: Prefs, prefs: Prefs) {
  for (const role of ['chat', 'memory'] as const) {
    const target = prefs.flex?.[role]
    const model = activeModel(settings, role)
    if (
      target &&
      !isDeepStrictEqual(target, previous.flex?.[role]) &&
      !roomFlex(settings, model, target, modelInfo(settings, model).flex).selected
    )
      throw new Error('현재 모델에서 사용할 수 있는 처리 등급을 다시 선택하세요.')
  }
  if (
    prefs.cacheOptimization &&
    !isDeepStrictEqual(prefs.cacheOptimization, previous.cacheOptimization) &&
    !isDeepStrictEqual(prefs.cacheOptimization, cacheOptimizationOption(settings))
  )
    throw new Error('현재 대화 모델에서 사용할 수 있는 입력 캐싱 방식을 다시 선택하세요.')
  if (
    prefs.promptCache &&
    !isDeepStrictEqual(prefs.promptCache, previous.promptCache) &&
    !roomCacheMode(settings.chat, prefs.promptCache)
  )
    throw new Error('현재 대화 모델에서 사용할 수 있는 입력 캐싱 방식을 다시 선택하세요.')
  if (
    prefs.reasoning &&
    !isDeepStrictEqual(prefs.reasoning, previous.reasoning) &&
    !roomReasoning(settings, prefs.reasoning)
  )
    throw new Error('현재 대화 모델에서 사용할 수 있는 추론 강도를 다시 선택하세요.')
}

function checkInputLimit(settings: Settings, previous: Prefs, prefs: Prefs, modelsChanged: boolean) {
  const limit = prefs.inputLimit
  const old = previous.inputLimit
  const inputChanged =
    limit?.connectionId !== old?.connectionId || limit?.model !== old?.model || limit?.tokens !== old?.tokens
  if (modelsChanged || inputChanged || prefs.maxTokens !== previous.maxTokens) {
    const { input } = requestBudget(settings, 'chat', prefs.maxTokens, limit)
    if (inputChanged && limit && roomInput(settings, limit) === undefined)
      throw new Error('대화 모델이 바뀌었습니다. 채팅방 설정을 다시 열어 주세요.')
    if (inputChanged && limit && limit.tokens > input)
      throw new Error('입력 한도를 ' + input.toLocaleString('ko-KR') + '토큰 이하로 조정하세요.')
  }
}
