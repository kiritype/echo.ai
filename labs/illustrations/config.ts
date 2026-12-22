import type { Prefs, Settings } from '../../shared/types.ts'

// Only references and limits are saved here. Credentials belong to the connection.
export type ScenePromptModel = {
  source: 'chat' | 'memory' | 'custom'
  connectionId?: string
  model?: string
  maxInput: number
  maxOutput: number
  consent?: string
}

export const defaultPromptModel: ScenePromptModel = {
  source: 'chat',
  maxInput: 500,
  maxOutput: 150,
}

export type IllustrationConfig = {
  port: number
  checkpoint: string
  width: number
  height: number
  positive: string
  negative: string
  steps: number
  cfg: number
  lora: string
  loraStrength: number
  sampler: string
  scheduler: string
  mode: 'manual' | 'always' | 'ai'
  promptModel?: ScenePromptModel
  minTurns?: number
  rememberAppearance?: boolean
  denoise: number
}

export function usesSceneModel(config?: IllustrationConfig) {
  const source = config?.promptModel?.source
  return source === 'memory' || source === 'custom'
}

export const defaultIllustration: IllustrationConfig = {
  port: 8188,
  checkpoint: '',
  width: 1216,
  height: 832,
  positive: 'illustration, detailed background, cinematic lighting',
  negative: 'blurry, low quality, text, watermark',
  steps: 28,
  cfg: 5.5,
  lora: '',
  loraStrength: 0.8,
  sampler: 'euler',
  scheduler: 'normal',
  mode: 'manual',
  denoise: 0.55,
}

export type ComfyCatalog = {
  checkpoints: string[]
  loras: string[]
  samplers: string[]
  schedulers: string[]
}

export type Illustration = {
  turnId: string
  image?: string
  width?: number
  height?: number
  prompt?: string
  status?: 'queued' | 'running' | 'failed'
  error?: string
}

export function illustrationMode(s: Settings, p: Prefs) {
  if (!s.labs?.illustrations || !p.illustrations || !s.illustration?.checkpoint) return 'manual'
  return s.illustration.mode
}
