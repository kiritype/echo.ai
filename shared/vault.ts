import { z } from 'zod'
import { portrait, titleSchema, uuidSchema } from './validation.ts'

export const vaultCommandSchema = z.object({ revision: z.int().positive() }).and(
  z.discriminatedUnion('op', [
    z.object({
      op: z.literal('folder'),
      id: uuidSchema.optional(),
      kind: z.enum(['persona', 'note']),
      name: titleSchema.max(20),
    }),
    z.object({ op: z.literal('dropFolder'), id: uuidSchema }),
    z.object({ op: z.literal('remove'), id: uuidSchema, replacement: uuidSchema.optional() }),
    z.object({ op: z.literal('primary'), id: uuidSchema }),
    z.object({
      op: z.literal('save'),
      id: uuidSchema.optional(),
      folderId: uuidSchema.nullable(),
      title: titleSchema,
      content: z.string().max(10000),
      kind: z.enum(['persona', 'note']),
      userName: z.string().trim().max(100).default(''),
      avatar: portrait,
    }),
  ]),
)

export type VaultCommand = z.infer<typeof vaultCommandSchema>
