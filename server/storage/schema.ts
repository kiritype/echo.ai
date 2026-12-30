import { z } from 'zod'
import { costDisplayError } from '../../shared/models/costDisplay.ts'
import { routerBudgetIssue, routerSettings } from '../../shared/models/openRouterReasoning.ts'
import { effortLevels } from '../../shared/models/reasoning.ts'
import { vertexTarget } from '../../shared/models/vertexTarget.ts'
import { routerSearchEngines } from '../../shared/models/searchChat.ts'
import { featureCatalogSchema, savedReferenceSchema } from '../models/referenceSchema.ts'
import { galleryKey, imageFile, pathIssue } from '../../shared/works/gallery.ts'
import { loreDependencyIssue } from '../../shared/works/lore.ts'
import { conditionalLoreSchema, roomVariablesSchema } from '../../shared/works/conditionalLore.ts'
import { widgetTupleSchema } from '../../shared/widgets/widgetTuple.ts'
import { relationPair, sameEndpoint } from '../../shared/characters/characterNames.ts'
import { defaultPrompts } from '../../shared/types.ts'
import { isSpeakerFormat, speakerFormatHint } from '../../shared/chat/speakers.ts'
import { maxRecallTurns } from '../../shared/defaults.ts'
import { labIds, roomLabIds } from '../../labs/registry.ts'
import { sessionVariableSchema } from './sessionVariableSchema.ts'
import type { Bot, MemorySnapshot, ModelConfig, Prefs, Settings } from '../../shared/types.ts'

import { asset, portrait, titleSchema, uuidSchema } from '../../shared/validation.ts'
export { asset, portrait, titleSchema, uuidSchema }
export { vaultCommandSchema } from '../../shared/vault.ts'

export const idSchema = z.string().regex(/^[\w-]{1,100}$/, '유효하지 않은 ID입니다.')
const text = z.string().max(100000)
const speakerFormat = z.string().refine(isSpeakerFormat, speakerFormatHint).optional()
export const speakerAliases = z
  .array(titleSchema.regex(/^[^\r\n]+$/))
  .max(50)
  .optional()
const uniqueIds = (items: { id: string }[]) => new Set(items.map((i) => i.id)).size === items.length
const uniqueNames = (items: { name: string }[]) => new Set(items.map((i) => i.name)).size === items.length
const duplicateId = '중복된 항목 ID가 있습니다.'
const componentName = titleSchema.regex(
  /^[A-Z][a-zA-Z0-9_]*$/,
  '컴포넌트 이름은 영문 대문자로 시작해야 합니다.',
)
const roomDefaults = z.object({
  loreBudget: z.int().min(0).max(32000),
  summaryGuide: z.string().max(2000),
})

const source = z.object({ id: uuidSchema, version: z.int().positive() })
export const imagePath = z
  .string()
  .max(512)
  .refine((value) => !pathIssue(value) && imageFile.test(value), '이미지 경로와 확장자를 확인하세요.')
export const bindings = z
  .array(z.object({ path: imagePath, url: asset }))
  .max(20000)
  .refine(
    (rows) => new Set(rows.map((row) => galleryKey(row.path))).size === rows.length,
    '이미지 경로가 중복됩니다.',
  )
const importedBotSchema = z
  .object({
    id: idSchema,
    sourceId: idSchema.optional(),
    assets: bindings.optional(),
    imagePack: uuidSchema.optional(),
    autoImageKeys: z.boolean().optional(),
    title: titleSchema,
    description: text,
    prompt: text,
    speakerFormat,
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
          includeName: z.boolean().optional(),
          keywords: z.array(titleSchema).optional(),
          speakerAliases,
          scanTurns: z.int().min(1).max(20).optional(),
          includeOpening: z.boolean().optional(),
        }),
      )
      .refine(uniqueIds, duplicateId),
    initialRelations: z
      .array(z.object({ fromId: idSchema, toId: idSchema, label: titleSchema, detail: z.string().max(3000) }))
      .optional(),
    lore: z
      .array(
        z.object({
          id: idSchema,
          title: titleSchema,
          characterId: idSchema.optional(),
          keywords: z.array(titleSchema),
          content: text,
          always: z.boolean(),
          enabled: z.boolean(),
          includeOpening: z.boolean().optional(),
          scanTurns: z.int().min(1).max(20).optional(),
          inverse: z.boolean().optional(),
          group: titleSchema.optional(),
          dependsOn: z.array(idSchema).optional(),
          conditional: conditionalLoreSchema.optional(),
        }),
      )
      .refine(uniqueIds, duplicateId)
      .superRefine((items, ctx) => {
        const issue = loreDependencyIssue(items)
        if (issue) ctx.addIssue({ code: 'custom', message: issue })
      }),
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
          tuple: widgetTupleSchema.optional(),
        }),
      )
      .refine(uniqueIds, duplicateId)
      .refine(uniqueNames, '컴포넌트 이름이 중복됩니다.'),
  })
  .superRefine(({ characters, initialRelations, images, lore, components, stateWidget }, ctx) => {
    if (stateWidget && !components.some((component) => component.name === stateWidget.name)) {
      ctx.addIssue({ code: 'custom', message: '상태창 컴포넌트를 찾을 수 없습니다.', path: ['stateWidget'] })
    }
    const ids = new Set(characters.map((c) => c.id))
    lore.forEach((entry, index) => {
      if (entry.conditional && entry.content !== '')
        ctx.addIssue({
          code: 'custom',
          message: '조건부 로어는 조각에만 본문을 저장하세요.',
          path: ['lore', index, 'content'],
        })
      if (entry.characterId && !ids.has(entry.characterId)) {
        ctx.addIssue({
          code: 'custom',
          message: '로어북에 연결된 등장인물을 찾을 수 없습니다.',
          path: ['lore', index, 'characterId'],
        })
      }
    })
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
const maxTokens = z.int().min(128)
const temperature = z.number().min(0).max(2).multipleOf(0.01)
const contextSize = z.int().min(1024)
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
  reasoningEffort: z.enum(effortLevels).optional(),
  routerReasoning: z.union([z.enum(routerSettings), z.int().min(1)]).optional(),
}) satisfies z.ZodType<ModelConfig>

const connectionSchema = modelSchema.pick({ provider: true, baseUrl: true, apiKey: true }).extend({
  id: idSchema,
  name: titleSchema,
  requiresKey: z.boolean().optional(),
})

const modelRefSchema = z.object({ connectionId: idSchema, model: z.string().trim().min(1).max(200) })
const flexProvider = z.enum(['google', 'openrouter', 'openai'])
const flexTargetSchema = modelRefSchema.extend({ provider: flexProvider }).strict()
const rate = z.number().nonnegative().max(1e12).optional()
const prices = z
  .object({
    input: rate,
    output: rate,
    cacheRead: rate,
    cacheWrite: rate,
    reasoning: rate,
    request: rate,
    variable: z.boolean().optional(),
  })
  .optional()
const catalogInfo = z.object({
  reference: savedReferenceSchema.optional(),
  thinking: z.boolean().optional(),
  routerOptions: z.array(z.enum(routerSettings)).max(routerSettings.length).optional(),
  contextWindow: z.int().positive().optional(),
  maxInput: z.int().positive().optional(),
  maxOutput: z.int().positive().optional(),
  checkedAt: z.iso.date().optional(),
  rates: prices,
  flex: z
    .object({
      provider: flexProvider,
      checkedAt: z.iso.date(),
      supported: z.boolean(),
      rates: prices,
      standard: prices,
      validUntil: z.iso.date().optional(),
      nextRates: prices,
      nextStandard: prices,
    })
    .optional(),
})
export const settingsSchema = z
  .object({
    ...profile,
    costDisplay: z
      .strictObject({
        currency: z.enum(['KRW', 'USD']),
        exchangeRate: z.number(),
        extraPercent: z.number(),
      })
      .superRefine((display, ctx) => {
        const message = costDisplayError(display)
        if (message) ctx.addIssue({ code: 'custom', message })
      })
      .optional(),
    labs: z.partialRecord(z.enum(labIds), z.boolean()).optional(),
    distinguishNamesakes: z.boolean().optional(), // Clients predating the registry.
    platformPrompt: z.string().max(30000).default(defaultPrompts.platformPrompt),
    memoryPrompt: z.string().max(30000).default(defaultPrompts.memoryPrompt),
    relationPrompt: z.string().max(30000).default(defaultPrompts.relationPrompt),
    chat: modelSchema,
    memory: modelSchema,
    connections: z.array(connectionSchema).min(1).max(100).refine(uniqueIds, duplicateId).optional(),
    modelFavorites: z.array(modelRefSchema).max(500).optional(),
    modelBudgets: z
      .array(
        modelRefSchema.extend({ role: z.enum(['chat', 'memory']), input: contextSize, output: maxTokens }),
      )
      .max(1000)
      .optional(),
    modelCatalog: z
      .array(modelRefSchema.extend({ info: catalogInfo }))
      .max(3000)
      .optional(),
    featureCatalog: featureCatalogSchema.optional(),
    recentModels: z.array(modelRefSchema).max(12).optional(),
    externalConsent: z.string().max(12000).optional(),
    separate: z.boolean(),
    interval: z.int().min(0).max(100),
    contextSize,
    memorySize: contextSize,
  })
  .superRefine((settings, ctx) => {
    const issue = routerBudgetIssue(settings)
    if (issue) ctx.addIssue({ code: 'custom', path: [issue.role, 'routerReasoning'], message: issue.message })
  }) satisfies z.ZodType<Settings>

export const roomSelectionSchema = z.object({
  workUpdated: z.int().optional(),
  openingId: idSchema.optional(),
  personaId: uuidSchema.optional(),
  noteIds: z
    .array(uuidSchema)
    .refine((ids) => new Set(ids).size === ids.length, '중복된 유저노트입니다.')
    .optional(),
  vaultRevision: z.int().positive().optional(),
})

export const castChangeSchema = z.object({
  ids: z.array(idSchema).min(1),
  enabled: z.boolean(),
  baseUpdated: z.int(),
})

const readingColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .optional()

const roomModelSchema = modelSchema
  .omit({ apiKey: true, provider: true, baseUrl: true })
  .extend({ connectionId: idSchema })
  .strict()

export const prefsSchema = z.object({
  sessionVariables: sessionVariableSchema.optional(),
  ...profile,
  models: z
    .strictObject({
      chat: roomModelSchema,
      memory: roomModelSchema,
      separate: z.boolean(),
      contextSize,
      memorySize: contextSize,
      binding: z.string().max(12000),
      externalConsent: z.string().max(12000).optional(),
    })
    .optional(),
  autoRegisterCharacters: z.boolean().optional(),
  useWorkTitle: z.boolean().optional(),
  labs: z.partialRecord(z.enum(roomLabIds), z.boolean().nullable()).optional(),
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
      const refs = notes.flatMap((item) => (item.source ? [item.source] : []))
      return uniqueIds(refs)
    }, '같은 유저노트를 중복해서 추가할 수 없습니다.'),
  guidance: text,
  noImpersonation: z.boolean(),
  inputLimit: modelRefSchema.extend({ tokens: contextSize }).optional(),
  flex: z.strictObject({ chat: flexTargetSchema.optional(), memory: flexTargetSchema.optional() }).optional(),
  searchChat: z.boolean().optional(),
  continuePrompt: z.string().trim().min(1).max(1000).nullish(),
  openRouterSearchChat: z
    .union([
      z.strictObject({ connectionId: idSchema, engine: z.enum(routerSearchEngines) }),
      z.literal(false),
    ])
    .optional(),
  vertexSearchChat: z
    .union([
      z.strictObject({
        connectionId: idSchema,
        baseUrl: z
          .string()
          .max(512)
          .refine((url) => !!vertexTarget(url)),
      }),
      z.literal(false),
    ])
    .optional(),
  cacheOptimization: modelRefSchema
    .extend({
      provider: z.literal('vertex'),
      baseUrl: z
        .string()
        .max(512)
        .refine((url) => vertexTarget(url)?.location === 'global'),
      mode: z.literal('interactions'),
    })
    .strict()
    .optional(),
  promptCache: modelRefSchema
    .extend({ provider: z.enum(['google', 'anthropic', 'openrouter']), mode: z.enum(['no-write', 'prefix']) })
    .optional(),
  reasoning: modelRefSchema
    .extend({ provider: modelSchema.shape.provider, level: z.enum(routerSettings).exclude(['provider']) })
    .optional(),
  maxTokens,
  temperature,
  loreBudget: roomDefaults.shape.loreBudget,
  loreVariables: roomVariablesSchema.optional(),
  historyTurns: z.int().min(0).max(100),
  chunkTurns: z.int().min(0).max(100).optional(),
  sensitivity: z.int().min(0).max(100).optional(),
  searchMode: z.enum(['keyword', 'hybrid']).optional(),
  factLimit: z.int().min(0).max(100),
  recall: z
    .object({
      enabled: z.boolean(),
      limit: z.int().min(1).max(maxRecallTurns),
      budget: z.int().min(256).max(16384),
    })
    .optional(),
  memoryInterval: z.int().min(0).max(100).optional(),
  summaryLength: z.literal([200, 300, 500, 1000]),
  summaryGuide: roomDefaults.shape.summaryGuide,
  memoryPromptOverride: z.string().max(30000).nullable().default(null),
  relationPromptOverride: z.string().max(30000).nullable().default(null),
  fontSize: z.int().min(12).max(24),
  lineHeight: z.number().min(1.4).max(2.6).multipleOf(0.05),
  fontFamily: z.enum(['pretendard', 'system', 'serif']).optional(),
  paragraphSpacing: z.number().min(0.4).max(2).multipleOf(0.2).optional(),
  textColors: z.object({ text: readingColor, dialogue: readingColor, thought: readingColor }).optional(),
  dialogue: z.boolean(),
  speakerFormat,
  showMessageImages: z.boolean().optional(),
  externalImages: z.boolean().optional(),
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
          subject: z.string().trim().max(80).optional(),
          attribute: z.string().trim().max(80).optional(),
          validFrom: z.int().nonnegative().optional(),
          validUntil: z.int().nonnegative().optional(),
          manual: z.boolean().optional(),
          pending: z.boolean().optional(),
          replaces: uuidSchema.optional(),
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
            fromId: idSchema.optional(),
            toId: idSchema.optional(),
            label: titleSchema,
            detail: z.string().max(3000),
          })
          .refine((r) => !sameEndpoint(r), '서로 다른 두 인물을 선택하세요.'),
      )
      .refine(uniqueIds, duplicateId)
      .refine(
        (items) => new Set(items.map(relationPair)).size === items.length,
        '같은 방향의 관계가 중복됩니다.',
      ),
  }),
}) satisfies z.ZodType<MemorySnapshot>
