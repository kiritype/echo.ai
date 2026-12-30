import { z } from 'zod'
import { variableIssue } from '../../shared/chat/sessionVariables.ts'

const id = z.string().min(1).max(100)
const number = z.int()
const scalar = z.union([number, z.string().max(128), z.boolean()])
const variable = z.strictObject({
  id,
  key: z.string(),
  label: z.string(),
  kind: z.enum(['integer', 'boolean', 'choice', 'text']),
  initial: scalar,
  value: scalar,
  unit: z.string().optional(),
  characterId: id.optional(),
  delivery: z.enum(['always', 'referenced', 'local']).optional(),
  min: number.optional(),
  max: number.optional(),
  maxDelta: number.optional(),
  choices: z.array(z.string()).max(32).optional(),
})
const rule = z.strictObject({
  id,
  event: z.string(),
  enabled: z.boolean(),
  effects: z
    .array(z.strictObject({ variableId: id, delta: number }))
    .min(1)
    .max(16),
})
const link = z.strictObject({
  loreId: id,
  mode: z.enum(['add', 'restrict']),
  conditions: z
    .array(z.strictObject({ variableId: id, op: z.enum(['eq', 'ne', 'gte', 'lt']), value: scalar }))
    .min(1)
    .max(16),
})

export const sessionVariableSchema = z
  .strictObject({
    variables: z.array(variable).max(64),
    rules: z.array(rule).max(64),
    links: z.array(link).max(64),
    inputTemplate: z.string().max(2000).optional(),
    outputTemplate: z.string().max(2000).optional(),
  })
  .refine((config) => !variableIssue(config), '세션 변수의 이름·범위·연결과 변경 규칙을 확인하세요.')
