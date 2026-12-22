import { modelInfo } from '../../shared/models/modelCatalog.ts'
import { keyRequired } from '../../shared/models/modelChoices.ts'
import { activeModel, connectedSettings, runsLocally } from '../../shared/models/modelRoutes.ts'
import { roomLevels, supportsEffort } from '../../shared/models/reasoning.ts'
import type { ModelConfig, Settings } from '../../shared/types.ts'
import { usesSceneModel } from './config.ts'

// Resolve references against the current connection list, never a saved credential copy.
export function sceneTarget(settings: Settings) {
  const prompt = settings.illustration?.promptModel
  if (!prompt || prompt.source === 'chat') return
  // Only the memory role can inherit a migrated legacy slot. A custom ID must
  // still exist in the saved list, even if it was once called "legacy-chat".
  const current = prompt.source === 'memory' ? connectedSettings(settings) : settings
  const selected = prompt.source === 'memory' ? activeModel(current, 'memory') : prompt
  const connection = current.connections?.find((c) => c.id === selected.connectionId)
  const model = selected.model?.trim()
  if (!connection || !model) return
  if (
    'provider' in selected &&
    (connection.provider !== selected.provider || connection.baseUrl !== selected.baseUrl)
  )
    return
  return { connection, model }
}

// An independent disclosure covers scene excerpts, not chat or memory instructions.
export function sceneConsentScope(settings: Settings) {
  const target = sceneTarget(settings)
  if (!target || runsLocally(target.connection)) return ''
  const { connection: c, model } = target
  return JSON.stringify([
    'scene-v1',
    settings.illustration?.promptModel?.source,
    c.id,
    c.provider,
    c.baseUrl.trim(),
    model,
  ])
}

export function resolveSceneModel(settings: Settings): ModelConfig | undefined {
  const prompt = settings.illustration?.promptModel
  if (!prompt || !usesSceneModel(settings.illustration)) return
  const target = sceneTarget(settings)
  if (!target) throw Error('실험실에서 이미지 프롬프트용 연결과 모델을 확인하세요.')
  const { connection, model } = target
  const scope = sceneConsentScope(settings)
  if (scope && scope !== prompt.consent)
    throw Error('실험실에서 이미지 프롬프트 모델의 외부 전송 대상과 내용을 확인하고 동의하세요.')
  if (keyRequired(connection)) throw Error('연결 관리에서 이미지 프롬프트 모델의 인증 정보를 확인하세요.')
  const config: ModelConfig = {
    connectionId: connection.id,
    provider: connection.provider,
    baseUrl: connection.baseUrl,
    apiKey: connection.apiKey,
    model,
    maxTokens: prompt.maxOutput,
    temperature: 0.2,
  }
  const info = modelInfo(settings, config)
  if (
    (info.maxOutput && prompt.maxOutput > info.maxOutput) ||
    (info.maxInput && prompt.maxInput > info.maxInput) ||
    (info.contextWindow && prompt.maxOutput + prompt.maxInput > info.contextWindow)
  )
    throw Error('실험실에서 이미지 프롬프트 모델의 입력·출력 한도를 낮춰 주세요.')
  if (config.provider === 'openrouter') {
    const levels = roomLevels({ ...settings, chat: config })
    config.routerReasoning = levels.includes('off') ? 'off' : levels[0]
  } else if (supportsEffort(config)) config.reasoningEffort = 'low'
  else if (config.provider === 'lmstudio') config.disableReasoning = true
  return config
}
