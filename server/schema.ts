import { z } from 'zod'
import { routerSettings } from '../openRouterReasoning.ts'
import { galleryKey, imageFile, pathIssue } from '../gallery.ts'
import { characterNameKey, defaultPrompts } from '../shared.ts'
import type { Bot, MemorySnapshot, ModelConfig, Prefs, Settings } from '../shared.ts'

export const idSchema = z.string().regex(/^[\w-]{1,100}$/, '유효하지 않은 ID입니다.')
export const titleSchema = z.string().trim().min(1, '이름이나 제목이 비어 있습니다.').max(100)
const text = z.string().max(100000)
export const asset = z.string().regex(/^\/(uploads|art)\/[\w-]+\.webp$/, '로컬에 저장된 이미지를 선택하세요.')
export const portrait = asset.or(z.literal('')).default('')
const uniqueIds = (items: { id: string }[]) => new Set(items.map((i) => i.id)).size === items.length
const uniqueNames = (items: { name: string }[]) => new Set(items.map((i) => i.name)).size === items.length
const duplicateId = '중복된 항목 ID가 있습니다.'
const componentName = titleSchema.regex(/^[A-Z][a-zA-Z0-9_]*$/, '컴포넌트 이름은 영문 대문자로 시작해야 합니다.')
const roomDefaults = z.object({
  loreBudget: z.int().min(0).max(32000),
  summaryGuide: z.string().max(2000),
})

export const uuidSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    '유효한 UUID를 입력하세요.',
  )

const source = z.object({ id: uuidSchema, version: z.int().positive() })
export const imagePath = z.string().max(512).refine(
  value => !pathIssue(value) && imageFile.test(value), '이미지 경로와 확장자를 확인하세요.',
)
export const bindings = z.array(z.object({path:imagePath,url:asset})).max(20000)
  .refine(rows=>new Set(rows.map(row=>galleryKey(row.path))).size===rows.length,'이미지 경로가 중복됩니다.')
const importedBotSchema = z
  .object({
    id: idSchema,
    sourceId: idSchema.optional(),
    assets: bindings.optional(),
    title: titleSchema,
    description: text,
    prompt: text,
    roomDefaults: roomDefaults.optional(),
    loreIncludeOpening: z.boolean().optional(),
    preferLongerNames: z.boolean().optional(),
    stateWidget: z
      .object({
        name: componentName,
        keywordProps: z.array(titleSchema.regex(/^[a-zA-Z_]\w*$/)).max(32),
      })
      .optional(),
    greeting: text,
    openings: z
      .array(z.object({ id: idSchema, title: titleSchema, content: text }))
      .refine(uniqueIds, duplicateId)
      .optional(),
    cover: portrait,
    tags: z.array(titleSchema),
    characters: z
      .array(
        z.object({
          id: idSchema,
          name: titleSchema,
          group: z.string().trim().min(1).max(40).optional(),
          portable: z.boolean().optional(),
          assets: bindings.optional(),
          actorSource: source.optional(),
          role: z.string().max(3000).optional(),
          expressionMode: z.enum(['auto', 'off']).optional(),
          description: text,
          avatar: portrait,
          enabled: z.boolean().optional(),
          always: z.boolean().optional(),
          keywords: z.array(titleSchema).optional(),
          scanTurns: z.int().min(1).max(20).optional(),
          includeOpening: z.boolean().optional(),
        }),
      )
      .refine(uniqueIds, duplicateId)
      .refine(
        (items) => new Set(items.map((c) => characterNameKey(c.name))).size === items.length,
        '등장인물 이름이 중복됩니다.',
      ),
    initialRelations: z
      .array(z.object({ fromId: idSchema, toId: idSchema, label: titleSchema, detail: z.string().max(3000) }))
      .optional(),
    lore: z
      .array(
        z.object({
          id: idSchema,
          title: titleSchema,
          keywords: z.array(titleSchema),
          content: text,
          always: z.boolean(),
          enabled: z.boolean(),
        }),
      )
      .refine(uniqueIds, duplicateId),
    images: z
      .array(
        z.object({
          id: idSchema,
          url: asset,
          expressionId: uuidSchema.optional(),
          retired: z.boolean().optional(),
          characterId: z.preprocess((id) => (id === '' ? undefined : id), idSchema.optional()),
          description: z.string().max(2000).optional(),
          name: titleSchema.regex(
            /^[가-힣a-zA-Z0-9_-]+$/,
            '이미지 이름에는 한글, 영문, 숫자, 밑줄, 하이픈만 사용할 수 있습니다.',
          ),
        }),
      )
      .refine(uniqueIds, duplicateId)
      .refine(uniqueNames, '이미지 이름이 중복됩니다.'),
    components: z
      .array(
        z.object({
          id: idSchema,
          name: componentName,
          code: text.refine((code) => !!code.trim(), '컴포넌트 코드를 입력하세요.'),
          description: text,
        }),
      )
      .refine(uniqueIds, duplicateId)
      .refine(uniqueNames, '컴포넌트 이름이 중복됩니다.'),
  })
  .superRefine(({ characters, initialRelations, images, components, stateWidget }, ctx) => {
    if (stateWidget && !components.some((component) => component.name === stateWidget.name)) {
      ctx.addIssue({ code: 'custom', message: '상태창 컴포넌트를 찾을 수 없습니다.', path: ['stateWidget'] })
    }
    const ids = new Set(characters.map((c) => c.id))
    const pairs = new Set<string>()
    initialRelations?.forEach(({ fromId, toId }, index) => {
      const pair = fromId + ':' + toId
      let message = ''
      if (!ids.has(fromId) || !ids.has(toId)) message = '초기 관계의 등장인물을 찾을 수 없습니다.'
      else if (fromId === toId) message = '서로 다른 두 인물을 선택하세요.'
      else if (pairs.has(pair)) message = '이미 같은 방향의 초기 관계가 있습니다.'
      if (message) ctx.addIssue({ code: 'custom', message, path: ['initialRelations', index] })
      pairs.add(pair)
    })
    images.forEach((image, index) => {
      if (image.characterId && !ids.has(image.characterId)) {
        ctx.addIssue({
          code: 'custom',
          message: '이미지에 연결된 등장인물을 찾을 수 없습니다.',
          path: ['images', index, 'characterId'],
        })
      }
    })
  }) satisfies z.ZodType<Bot>

export const botSchema = importedBotSchema.safeExtend({ id: uuidSchema })
export const initialLibrarySchema = z.array(importedBotSchema).refine(uniqueIds, duplicateId)

function validBaseUrl(value: string) {
  if (!value) return true
  if (!/^https?:\/\//i.test(value) || /[\\\s?#]/.test(value)) return false
  const url = URL.parse(value)
  if (!url || url.username || url.password) return false
  return url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
}

const modelId = z.string().trim().max(200).default('')
const maxTokens = z.int().min(128).max(32768)
const temperature = z.number().min(0).max(2).multipleOf(0.01)
const contextSize = z.int().min(1024).max(131072)
const profile = { userName: titleSchema, persona: z.string().max(10000) }

export const modelSchema = z.object({
  connectionId: idSchema.optional(),
  provider: z.enum(['lmstudio', 'strata', 'openrouter', 'vertex', 'openai', 'google', 'anthropic', 'custom']),
  baseUrl: z
    .string()
    .trim()
    .max(2048)
    .refine(
      validBaseUrl,
      '인증 정보, 쿼리, 해시가 없는 HTTPS 주소를 입력하세요. 이 컴퓨터의 서버는 HTTP도 지원합니다.',
    )
    .default(''),
  model: modelId,
  apiKey: z
    .string()
    .trim()
    .max(8192)
    .regex(/^[^\r\n\0]*$/, 'API 키에 잘못된 문자가 있습니다.'),
  temperature,
  maxTokens,
  disableReasoning: z.boolean().optional(),
  routerReasoning: z.enum(routerSettings).optional(),
}) satisfies z.ZodType<ModelConfig>

const connectionSchema = modelSchema.pick({ provider: true, baseUrl: true, apiKey: true }).extend({
  id: idSchema,
  name: titleSchema,
  requiresKey: z.boolean().optional(),
})

const modelRefSchema = z.object({connectionId:idSchema,model:z.string().trim().min(1).max(200)})
export const settingsSchema = z.object({
  ...profile,
  platformPrompt: z.string().max(30000).default(defaultPrompts.platformPrompt),
  memoryPrompt: z.string().max(30000).default(defaultPrompts.memoryPrompt),
  relationPrompt: z.string().max(30000).default(defaultPrompts.relationPrompt),
  chat: modelSchema,
  memory: modelSchema,
  connections: z.array(connectionSchema).min(1).max(100).refine(uniqueIds, duplicateId).optional(),
  modelFavorites:z.array(modelRefSchema).max(500).optional(),
  recentModels:z.array(modelRefSchema).max(12).optional(),
  externalConsent: z.string().max(12000).optional(),
  separate: z.boolean(),
  interval: z.int().min(0).max(100),
  contextSize,
  memorySize: contextSize,
}) satisfies z.ZodType<Settings>

export const roomSelectionSchema = z.object({
  openingId: idSchema.optional(),
  personaId: uuidSchema.optional(),
  noteIds: z.array(uuidSchema).refine((ids) => new Set(ids).size === ids.length, '중복된 유저노트입니다.').optional(),
  vaultRevision: z.int().positive().optional(),
})

export const vaultCommandSchema = z.object({revision: z.int().positive()}).and(z.discriminatedUnion('op', [
  z.object({op:z.literal('folder'), id:uuidSchema.optional(), kind:z.enum(['persona','note']), name:titleSchema.max(20)}),
  z.object({op:z.literal('dropFolder'), id:uuidSchema}),
  z.object({op:z.literal('remove'), id:uuidSchema, replacement:uuidSchema.optional()}),
  z.object({op:z.literal('primary'), id:uuidSchema}),
  z.object({op:z.literal('save'), id:uuidSchema.optional(), folderId:uuidSchema.nullable(), title:titleSchema,
    content:z.string().max(10000),kind:z.enum(['persona','note']),userName:z.string().trim().max(100).default(''), avatar:portrait}),
]))

export const castChangeSchema = z.object({
  ids: z.array(idSchema).min(1),
  enabled: z.boolean(),
  baseUpdated: z.int(),
})

export const prefsSchema = z.object({
  ...profile,
  avatar: portrait,
  personaSource: source.optional(),
  note: text,
  notes: z
    .array(
      z.object({
        id: idSchema,
        title: titleSchema,
        content: text,
        enabled: z.boolean(),
        source: source.optional(),
      }),
    )
    .refine(uniqueIds, duplicateId)
    .refine((notes) => {
      const refs = notes.flatMap((item)=>item.source ? [item.source] : [])
      return uniqueIds(refs)
    }, '같은 유저노트를 중복해서 추가할 수 없습니다.'),
  guidance: text,
  noImpersonation: z.boolean(),
  maxTokens,
  temperature,
  loreBudget: roomDefaults.shape.loreBudget,
  historyTurns: z.int().min(0).max(100),
  factLimit: z.int().min(0).max(100),
  summaryLength: z.literal([200, 500, 1000]),
  summaryGuide: roomDefaults.shape.summaryGuide,
  memoryPromptOverride: z.string().max(30000).nullable().default(null),
  relationPromptOverride: z.string().max(30000).nullable().default(null),
  fontSize: z.int().min(12).max(24),
  lineHeight: z.number().min(1.4).max(2.6).multipleOf(0.05),
  dialogue: z.boolean(),
}) satisfies z.ZodType<Prefs>

export const snapshotSchema = z.object({
  processed: z.int().nonnegative(),
  memory: z.object({
    summary: z.string().max(10000),
    facts: z
      .array(
        z.object({
          id: uuidSchema,
          content: z.string().trim().min(1).max(3000),
          keywords: z.array(titleSchema),
          pinned: z.boolean(),
        }),
      )
      .refine(uniqueIds, duplicateId),
    relations: z
      .array(
        z
          .object({
            id: uuidSchema,
            from: titleSchema,
            to: titleSchema,
            label: titleSchema,
            detail: z.string().max(3000),
          })
          .refine((r) => r.from !== r.to, '서로 다른 두 인물을 선택하세요.'),
      )
      .refine(uniqueIds, duplicateId)
      .refine(
        (items) =>
          new Set(items.map((r) => JSON.stringify([r.from, r.to]).normalize('NFKC').toLowerCase())).size ===
          items.length,
        '같은 방향의 관계가 중복됩니다.',
      ),
  }),
}) satisfies z.ZodType<MemorySnapshot>
