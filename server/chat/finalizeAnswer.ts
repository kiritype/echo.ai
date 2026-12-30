import { isDeepStrictEqual } from 'node:util'
import type { AnswerPreview, Bot, Context, Memory, Room, Turn } from '../../shared/types.ts'
import type { TokenReceipt } from '../../shared/chat/tokenReceipt.ts'
import type { VariableResult } from '../../shared/chat/sessionVariables.ts'
import { allowsExpressions } from '../../shared/characters/actors.ts'
import { displayAssets } from '../../shared/works/gallery.ts'
import type { Store } from '../storage/store.ts'
import type { Work } from './jobs.ts'
import type { SavedEdits } from './pendingMemory.ts'
import { roomInstructions } from './context.ts'
import { setStatusTurn } from './statusTurn.ts'

// Keep the original room for conflict checks, even when the request was
// composed from an unconfirmed candidate or a rewound answer.
export type AnswerPlan = { room: Room; bot: Bot; spec: Context } & (
  | { kind: 'retry' }
  | {
      kind: 'chat'
      input: Turn
      continuation?: true
      pending?: { answerId: string; version: AnswerPreview['version'] }
      memory: Memory
    }
)

export function finalizeAnswer(
  db: Store,
  work: Work,
  plan: AnswerPlan,
  text: string,
  receipt: TokenReceipt,
  result?: VariableResult,
) {
  const { room, bot, spec } = plan
  const answer: Turn = { role: 'assistant', content: setStatusTurn(bot, text, spec.turnNumber) }
  const activated = new Set(spec.activatedCharacters)
  const available = displayAssets(
    { ...bot, characters: bot.characters.filter((c) => activated.has(c.id)) },
    allowsExpressions({
      ...bot,
      prompt: [bot.prompt || bot.title, roomInstructions(room)].filter(Boolean).join('\n\n'),
    }),
  )

  let edited: SavedEdits | undefined
  let answerId: string | undefined
  // commitAnswer records the job's saved flag in this same transaction.
  work.commitAnswer(() => {
    if (plan.kind === 'retry') {
      // Only edits that survived the rewind may override the new recording.
      edited = db.replaceAnswer(room, answer, { available })
    } else {
      const changed = !db.roomUnchanged(room)
      if (plan.pending) db.selectAnswer(room, plan.pending.version)
      if (changed) {
        const current = db.room(room.id)
        if (!isDeepStrictEqual(plan.memory, current.memory))
          edited = { base: plan.memory, saved: current.memory }
      }
      db.replaceAfter(room.id, room.count, [plan.input, answer], {
        available,
        continuations: plan.continuation ? { [room.count]: true } : undefined,
      })
    }
    // Both records bind to the version just selected by the transcript write.
    const variables = spec.variableRequest
    if (variables && result) db.saveVariableResult(room.id, variables.config, result, variables.sentInput)
    answerId = db.saveReceipt(room.id, receipt)
    return answerId
  })
  return { answerId, edited }
}
