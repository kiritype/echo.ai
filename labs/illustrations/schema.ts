import { z } from 'zod'

export const comfyPort = z.int().min(1024).max(65535)
const promptModel = z
  .strictObject({
    source: z.enum(['chat', 'memory', 'custom']),
    connectionId: z
      .string()
      .regex(/^[\w-]{1,100}$/)
      .optional(),
    model: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\x00-\x1f]+$/)
      .optional(),
    maxInput: z.int().min(250).max(2000),
    maxOutput: z.int().min(64).max(512),
    consent: z.string().max(5000).optional(),
  })
  .refine(
    (m) => m.source !== 'custom' || (m.connectionId && m.model),
    '이미지 프롬프트용 연결과 모델을 선택하세요.',
  )
const dimension = z.int().min(512).max(1536).multipleOf(64)
const modelName = z
  .string()
  .max(512)
  .regex(/^[^\x00-\x1f]*$/)
export const illustrationConfigSchema = z
  .strictObject({
    port: comfyPort,
    checkpoint: modelName,
    width: dimension,
    height: dimension,
    positive: z.string().max(2000),
    negative: z.string().max(2000),
    steps: z.int().min(1).max(50),
    cfg: z.number().min(1).max(15),
    lora: modelName,
    loraStrength: z.number().min(0).max(2),
    sampler: z.string().min(1).max(100),
    scheduler: z.string().min(1).max(100),
    mode: z.enum(['manual', 'always', 'ai']),
    promptModel: promptModel.optional(),
    minTurns: z.int().min(1).max(20).optional(),
    rememberAppearance: z.boolean().optional(),
    denoise: z.number().min(0.1).max(1),
  })
  .refine((c) => c.width * c.height <= 1600000, '해상도는 160만 화소 이내로 설정하세요.')
