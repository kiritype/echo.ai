import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { characterNameKey as key, newActivation } from '../../shared/types.ts'
import { titleSchema } from '../../shared/validation.ts'
import { isUnnamed } from '../memory/mentions.ts'
import { linkHistory } from '../storage/personHistory.ts'
import { SaveConflict } from '../storage/saveConflict.ts'
import type { Store } from '../storage/store.ts'
import { roster } from './people.ts'
import { checkRoomCast, readActors, saveActors } from './actors.ts'

const fields = {
  subject: z.string().min(1).max(2048),
  name: titleSchema,
  description: z.string().max(70000).default(''),
  baseUpdated: z.int(),
}
const command = z.discriminatedUnion('target', [
  z.strictObject({ ...fields, target: z.literal('room'), role: z.string().max(3000).default('') }),
  z.strictObject({ ...fields, target: z.literal('vault'), role: z.literal('').optional() }),
])

// The caller holds the write transaction across validation, registration and refresh.
export function promotePerson(store: Store, roomId: string, input: unknown) {
  const cmd = command.parse(input)
  const { name, description, subject, target, baseUpdated } = cmd
  if (!store.roomUnchanged({ id: roomId, updated: baseUpdated }))
    throw new SaveConflict('채팅방이 변경되거나 삭제되었습니다. 인물 목록을 다시 확인하세요.')
  const room = store.roomSettings(roomId)
  const person = roster(store, roomId).find((p) => p.subject === subject)
  if (!person?.active || person.kind !== 'npc' || person.name !== name || isUnnamed(name))
    throw new SaveConflict('등록할 인물을 확인할 수 없습니다. 인물 목록을 다시 확인하세요.')
  const bot = store.bot(room.botId)
  if (key(name) === key(bot.title) && !bot.characters.some((c) => !c.portable))
    throw new SaveConflict('작품 제목을 대신 사용하는 인물은 등록할 수 없습니다.')

  const id = randomUUID()
  const profile = { id, name, description, avatar: '', ...newActivation() }
  if (target === 'vault') {
    // Copy only the confirmed public profile, never memory, images or room metadata.
    const library = readActors(store.db)
    if (library.items.some((item) => key(item.name) === key(name) && item.description === description))
      throw new SaveConflict('같은 이름과 설명의 캐릭터가 이미 보관함에 있습니다.')
    library.items.push({
      ...profile,
      version: 1,
      folderId: null,
      appearance: '',
      personality: '',
      speech: '',
      examples: '',
      expressions: [],
    })
    saveActors(store.db, library)
    return { target, id }
  }

  const guest = { ...profile, role: cmd.role, enabled: true, portable: true }
  const prefs = { ...room.prefs, guestCharacters: [...(room.prefs.guestCharacters ?? []), guest] }
  checkRoomCast(bot, prefs)
  linkHistory(store.db, roomId, new Map([[key(name), id]]))
  store.savePrefs(room, room.title, prefs)
  return { target, id, room: store.room(roomId) }
}
