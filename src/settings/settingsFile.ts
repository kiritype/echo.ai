import { t, locale } from '../i18n/index.ts'
import { z } from 'zod'
import { labValues } from '../../labs/registry.ts'
import { defaultParagraphSpacing } from '../../shared/chat/reading.ts'
import { isSpeakerFormat } from '../../shared/chat/speakers.ts'
import {
  chatDefaults,
  defaultChunkTurns,
  defaultFactLimit,
  defaultHistoryTurns,
  defaultLoreBudget,
  defaultRecall,
  defaultSearchMode,
  defaultSensitivity,
  defaultSummaryLength,
  maxRecallTurns,
  memoryDefaults,
  readingDefaults,
} from '../../shared/defaults.ts'
import { defaultCostDisplay } from '../../shared/models/costDisplay.ts'
import { requestBudget, roomInput } from '../../shared/models/modelCatalog.ts'
import { routerBudgetIssue } from '../../shared/models/openRouterReasoning.ts'
import { roomReasoning } from '../../shared/models/reasoning.ts'
import type { Bot, Prefs, Settings } from '../../shared/types.ts'

// A file contains only independent, portable values. Never serialize an entire
// Settings, ModelConfig, Prefs or work, even when the user selects everything.
const input = z.int().min(1024)
const output = z.int().min(128)
const temperature = z.number().min(0).max(2).multipleOf(0.01)
const count = z.int().min(0).max(100)
const color = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i)
  .nullable()
const globalSchema = z
  .strictObject({
    contextSize: input,
    maxTokens: output,
    temperature,
    memorySize: input,
    memoryMaxTokens: output,
    memoryTemperature: temperature,
    interval: count,
    currency: z.enum(['KRW', 'USD']),
    exchangeRate: z.number().min(0.01).max(1_000_000).multipleOf(0.01),
    extraPercent: z.number().min(0).max(1000).multipleOf(0.01),
    namesakes: z.boolean(),
  })
  .partial()

const roomSchema = z
  .strictObject({
    inputLimit: input.nullable(),
    maxTokens: output,
    temperature,
    loreBudget: z.int().min(0).max(32000),
    memoryInterval: count.nullable(),
    historyTurns: count,
    chunkTurns: count,
    sensitivity: count,
    searchMode: z.enum(['keyword', 'hybrid']),
    factLimit: count,
    recallEnabled: z.boolean(),
    recallLimit: z.int().min(1).max(maxRecallTurns),
    recallBudget: z.int().min(256).max(16384),
    summaryLength: z.int().refine((value) => [200, 300, 500, 1000].includes(value)),
    fontSize: z.int().min(12).max(24),
    lineHeight: z.number().min(1.4).max(2.6).multipleOf(0.05),
    fontFamily: z.enum(['pretendard', 'system', 'serif']),
    paragraphSpacing: z.number().min(0.4).max(2).multipleOf(0.2),
    textColor: color,
    dialogueColor: color,
    thoughtColor: color,
    dialogue: z.boolean(),
    speakerFormat: z.string().refine(isSpeakerFormat).nullable(),
  })
  .partial()

export type SettingsValues = z.infer<typeof globalSchema> & z.infer<typeof roomSchema>
export type SettingKey = keyof SettingsValues
const header = z.strictObject({
  format: z.literal('echo.ai/settings'),
  version: z.int(),
  scope: z.enum(['global', 'room']),
  values: z.unknown(),
})
const version = 1
export const settingsFileLimit = 64 * 1024
type Scope = z.infer<typeof header>['scope']

function validate(scope: Scope, values: unknown): SettingsValues {
  const result = (scope === 'global' ? globalSchema : roomSchema).safeParse(values)
  if (!result.success) {
    const key = result.error.issues[0].path[0]
    throw new Error(key ? t('settings.file.invalidValue', String(key)) : t('settings.file.invalidFormat'))
  }
  if (Object.values(result.data).every((value) => value === undefined))
    throw new Error(t('settings.file.selectItems'))
  return result.data
}

export function parseSettingsFile(scope: Scope, text: string) {
  if (text.length > settingsFileLimit) throw new Error(t('settings.transfer.fileTooLarge'))
  let file: unknown
  try {
    file = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error(t('settings.file.invalidJson'))
  }
  const parsed = header.safeParse(file)
  if (!parsed.success) throw new Error(t('settings.file.invalidHeader'))
  if (parsed.data.version !== version) throw new Error(t('settings.file.unsupportedVersion'))
  if (parsed.data.scope !== scope)
    throw new Error(
      t('settings.file.wrongScope', scope === 'global' ? t('common.all') : t('settings.file.chatScope')),
    )
  return validate(scope, parsed.data.values)
}

export function selectValues(values: SettingsValues, keys: SettingKey[]) {
  return Object.fromEntries(keys.filter((key) => values[key] !== undefined).map((key) => [key, values[key]]))
}

export function writeSettingsFile(scope: Scope, values: SettingsValues) {
  return JSON.stringify(
    { format: 'echo.ai/settings', version, scope, values: validate(scope, values) },
    null,
    2,
  )
}

export function globalValues(settings: Settings, reset = false): SettingsValues {
  const cost = reset ? defaultCostDisplay : (settings.costDisplay ?? defaultCostDisplay)
  return {
    contextSize: reset ? chatDefaults.input : settings.contextSize,
    maxTokens: reset ? chatDefaults.output : settings.chat.maxTokens,
    temperature: reset ? chatDefaults.temperature : settings.chat.temperature,
    memorySize: reset ? memoryDefaults.input : settings.memorySize,
    ...(settings.separate && {
      memoryMaxTokens: reset ? memoryDefaults.output : settings.memory.maxTokens,
      memoryTemperature: reset ? memoryDefaults.temperature : settings.memory.temperature,
    }),
    interval: reset ? memoryDefaults.interval : settings.interval,
    currency: cost.currency,
    exchangeRate: cost.exchangeRate,
    extraPercent: cost.extraPercent,
    namesakes: labValues(reset ? undefined : settings).namesakes,
  }
}

// Saving the shared draft from another section bypasses native validation on unmounted fields.
export function generationIssue(settings: Settings) {
  for (const role of ['chat', 'memory'] as const) {
    const size = role === 'chat' ? settings.contextSize : settings.memorySize
    if (!input.safeParse(size).success || !output.safeParse(settings[role].maxTokens).success)
      return t('model.limits.invalidLimits')
    if (!temperature.safeParse(settings[role].temperature).success)
      return t('settings.file.invalidValue', t('session.output.temperature'))
  }
}

export function roomValues(
  settings: Settings,
  prefs: Prefs,
  work: Bot['roomDefaults'],
  reset = false,
): SettingsValues {
  const recall = reset ? defaultRecall : (prefs.recall ?? defaultRecall)
  const colors = reset ? undefined : prefs.textColors
  return {
    // Omit an override belonging to an inactive route from exported files.
    inputLimit: reset || !prefs.inputLimit ? null : roomInput(settings, prefs.inputLimit),
    maxTokens: reset ? settings.chat.maxTokens : prefs.maxTokens,
    temperature: reset ? settings.chat.temperature : prefs.temperature,
    loreBudget: reset ? (work?.loreBudget ?? defaultLoreBudget) : prefs.loreBudget,
    memoryInterval: reset ? null : (prefs.memoryInterval ?? null),
    historyTurns: reset ? defaultHistoryTurns : prefs.historyTurns,
    chunkTurns: reset ? defaultChunkTurns : (prefs.chunkTurns ?? defaultChunkTurns),
    sensitivity: reset ? defaultSensitivity : (prefs.sensitivity ?? defaultSensitivity),
    searchMode: reset ? defaultSearchMode : (prefs.searchMode ?? defaultSearchMode),
    factLimit: reset ? defaultFactLimit : prefs.factLimit,
    recallEnabled: recall.enabled,
    recallLimit: recall.limit,
    recallBudget: recall.budget,
    summaryLength: reset ? defaultSummaryLength : prefs.summaryLength,
    fontSize: reset ? readingDefaults.fontSize : prefs.fontSize,
    lineHeight: reset ? readingDefaults.lineHeight : prefs.lineHeight,
    fontFamily: reset ? 'pretendard' : (prefs.fontFamily ?? 'pretendard'),
    paragraphSpacing: reset ? defaultParagraphSpacing : (prefs.paragraphSpacing ?? defaultParagraphSpacing),
    textColor: colors?.text ?? null,
    dialogueColor: colors?.dialogue ?? null,
    thoughtColor: colors?.thought ?? null,
    dialogue: reset ? readingDefaults.dialogue : prefs.dialogue,
    speakerFormat: reset ? null : (prefs.speakerFormat ?? null),
  }
}

type GlobalPatch = Partial<
  Pick<Settings, 'chat' | 'memory' | 'contextSize' | 'memorySize' | 'interval' | 'costDisplay' | 'labs'>
>

// Build the whole patch and validate the resulting budget before changing either draft.
export function globalPatch(settings: Settings, values: SettingsValues): GlobalPatch {
  const v = validate('global', values)
  const patch: GlobalPatch = {}
  if (v.maxTokens !== undefined || v.temperature !== undefined)
    patch.chat = {
      ...settings.chat,
      maxTokens: v.maxTokens ?? settings.chat.maxTokens,
      temperature: v.temperature ?? settings.chat.temperature,
    }
  if (v.memoryMaxTokens !== undefined || v.memoryTemperature !== undefined) {
    if (!settings.separate) throw new Error(t('settings.file.memoryModelShared'))
    patch.memory = {
      ...settings.memory,
      maxTokens: v.memoryMaxTokens ?? settings.memory.maxTokens,
      temperature: v.memoryTemperature ?? settings.memory.temperature,
    }
  }
  if (v.contextSize !== undefined) patch.contextSize = v.contextSize
  if (v.memorySize !== undefined) patch.memorySize = v.memorySize
  if (v.interval !== undefined) patch.interval = v.interval
  if (v.namesakes !== undefined) patch.labs = { ...settings.labs, namesakes: v.namesakes }
  if (v.currency !== undefined || v.exchangeRate !== undefined || v.extraPercent !== undefined) {
    const cost = settings.costDisplay ?? defaultCostDisplay
    patch.costDisplay = {
      currency: v.currency ?? cost.currency,
      exchangeRate: v.exchangeRate ?? cost.exchangeRate,
      extraPercent: v.extraPercent ?? cost.extraPercent,
    }
  }
  const next = { ...settings, ...patch }
  const issue = routerBudgetIssue(next)
  if (issue)
    throw new Error(
      t(
        'usage.invalidReasoningBudget',
        issue.role === 'chat' ? t('common.chat') : t('common.memoryAndRelationships'),
      ),
    )
  for (const role of ['chat', 'memory'] as const) {
    const budget = requestBudget(next, role)
    if (budget.input < (role === 'chat' ? next.contextSize : next.memorySize))
      throw new Error(
        t(
          'settings.validation.inputLimitExceeded',
          role === 'chat' ? t('common.chat') : t('common.memory'),
          budget.input.toLocaleString(locale()),
        ),
      )
  }
  return patch
}

export function roomPatch(settings: Settings, prefs: Prefs, values: SettingsValues): Partial<Prefs> {
  const {
    inputLimit,
    memoryInterval,
    speakerFormat,
    recallEnabled,
    recallLimit,
    recallBudget,
    textColor,
    dialogueColor,
    thoughtColor,
    ...plain
  } = validate('room', values)
  const patch: Partial<Prefs> = plain
  if (inputLimit !== undefined) {
    const { connectionId, model } = settings.chat
    if (inputLimit !== null && !model.trim()) throw new Error(t('settings.file.chooseChatFirst'))
    patch.inputLimit =
      inputLimit === null
        ? undefined
        : { connectionId: connectionId ?? 'legacy-chat', model, tokens: inputLimit }
  }
  if (memoryInterval !== undefined) patch.memoryInterval = memoryInterval ?? undefined
  if (speakerFormat !== undefined) patch.speakerFormat = speakerFormat ?? undefined
  if (recallEnabled !== undefined || recallLimit !== undefined || recallBudget !== undefined) {
    const old = prefs.recall ?? defaultRecall
    patch.recall = {
      enabled: recallEnabled ?? old.enabled,
      limit: recallLimit ?? old.limit,
      budget: recallBudget ?? old.budget,
    }
  }
  if (textColor !== undefined || dialogueColor !== undefined || thoughtColor !== undefined) {
    const colors = { ...prefs.textColors }
    if (textColor !== undefined) colors.text = textColor ?? undefined
    if (dialogueColor !== undefined) colors.dialogue = dialogueColor ?? undefined
    if (thoughtColor !== undefined) colors.thought = thoughtColor ?? undefined
    patch.textColors = Object.values(colors).some(Boolean) ? colors : undefined
  }
  const next = { ...prefs, ...patch }
  const { input } = requestBudget(settings, 'chat', next.maxTokens, next.inputLimit)
  if ((roomInput(settings, next.inputLimit) ?? 0) > input)
    throw new Error(t('settings.file.roomInputExceeded', input.toLocaleString(locale())))
  const reasoning = settings.chat.routerReasoning
  if (
    settings.chat.provider === 'openrouter' &&
    typeof reasoning === 'number' &&
    !roomReasoning(settings, prefs.reasoning) &&
    reasoning >= next.maxTokens
  )
    throw new Error(t('settings.file.reasoningBudgetExceeded'))
  return patch
}
