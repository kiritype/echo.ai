import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Express, Request } from 'express'
import { z } from 'zod'
import {
  appearanceTagLimit,
  type Appearance,
  type AppearanceChange,
  type AppearancePerson,
  type SavedAppearance,
} from '../../labs/illustrations/appearance.ts'
import { characterNameKey as key, type Character } from '../../shared/types.ts'
import { uuidSchema } from '../../shared/validation.ts'
import { localImageUrl } from '../../shared/works/gallery.ts'
import { evidence, isUnnamed, mentions } from '../memory/mentions.ts'
import { SaveConflict, type Store } from '../storage/store.ts'

export function initAppearances(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS scene_appearances (
    room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    subject TEXT NOT NULL, name TEXT NOT NULL, tags TEXT NOT NULL,
    origin_turn TEXT REFERENCES turns(id) ON DELETE CASCADE,
    revision TEXT NOT NULL,
    PRIMARY KEY(room_id, subject)
  );
  CREATE INDEX IF NOT EXISTS appearance_sources ON scene_appearances(origin_turn);
  CREATE TRIGGER IF NOT EXISTS invalidate_appearance AFTER UPDATE OF content,role ON turns
    WHEN NEW.content IS NOT OLD.content OR NEW.role IS NOT OLD.role
    BEGIN DELETE FROM scene_appearances WHERE origin_turn=OLD.id; END;`)
}

const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^<>\[\]{}|\p{Cc}]+$/u, '인물 이름을 한 줄로 입력하세요.')
  .regex(/[\p{L}\p{N}]/u, '인물 이름을 입력하세요.')
  .refine((value) => !/https?:\/\//i.test(value), '이름에는 주소를 넣을 수 없습니다.')
const tags = z
  .string()
  .trim()
  .min(1)
  .max(appearanceTagLimit)
  .regex(/^[^<>{}\p{Cc}]+$/u, '외형 태그를 한 줄로 입력하세요.')
  .regex(/[\p{L}\p{N}]/u, '외형 태그를 입력하세요.')
  .refine((value) => !/https?:\/\//i.test(value), '태그에는 주소를 넣을 수 없습니다.')
const automatic = z.object({
  name,
  tags: tags.refine((value) => !/^(?:unknown|none|null|n\/a|없음|미상)$/i.test(value)),
})
const change = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), name, tags, subject: z.string().min(1).max(2048).optional() }),
  z.strictObject({ op: z.literal('edit'), revision: uuidSchema, tags }),
  z.strictObject({ op: z.literal('delete'), revision: uuidSchema }),
])

type Owner = Pick<AppearancePerson, 'subject' | 'name' | 'avatar' | 'role'>
type Row = Owner & { tags: string; revision: string; origin_turn: string | null }

function enabled(store: Store, roomId: string) {
  return (
    store.settings.labs?.illustrations &&
    !!store.db
      .prepare("SELECT 1 FROM rooms WHERE id=? AND json_extract(prefs,'$.illustrations')=1")
      .get(roomId)
  )
}

// Keep identities scoped to this room. Disabled names are reserved, as are
// names shared by a character and the persona. Never turn either into an NPC.
function directory(store: Store, roomId: string) {
  const { prefs, botId } = store.roomSettings(roomId)
  const row = store.db
    .prepare(
      "SELECT json_extract(body,'$.characters') AS people,json_extract(body,'$.title') AS title FROM bots WHERE id=?",
    )
    .get(botId)
  const cast: Character[] = JSON.parse(String(row?.people ?? '[]'))
  const disabled = new Set(prefs.disabledCharacterIds)
  const names = new Map<string, Owner | null>()
  const former = store.formerPersonaNames(roomId)
  const byId = new Map<string, Owner>()
  function bind(owner: Owner, active: boolean) {
    const normalized = key(owner.name)
    names.set(normalized, active && !names.has(normalized) ? owner : null)
    byId.set(owner.subject, owner)
  }
  bind(
    {
      subject: 'persona:' + (prefs.personaSource?.id ?? key(prefs.userName)),
      name: prefs.userName,
      avatar: prefs.avatar,
    },
    true,
  )
  const people = [...cast, ...(prefs.guestCharacters ?? [])]
  for (const person of people) {
    bind(
      { subject: 'cast:' + person.id, name: person.name, avatar: person.avatar, role: person.role },
      person.enabled !== false && !disabled.has(person.id),
    )
  }
  function resolve(label: string) {
    const normalized = key(label)
    if (names.has(normalized)) return names.get(normalized)
    if (former.has(normalized)) return null
    return { name: label, subject: 'npc:' + normalized }
  }
  function identify(item: Owner): Pick<SavedAppearance, 'name' | 'kind' | 'active'> {
    const { subject } = item
    const name = byId.get(subject)?.name ?? item.name
    const kind = subject.startsWith('npc:') ? 'npc' : subject.startsWith('persona:') ? 'persona' : 'cast'
    return { name, kind, active: resolve(name)?.subject === subject }
  }
  function describe(item: Row): SavedAppearance {
    return { ...identify(item), tags: item.tags, revision: item.revision, manual: !item.origin_turn }
  }
  // The recorder uses the work title as a participant for stories without a fixed cast.
  const fallback = people.some((person) => !person.portable) ? undefined : key(String(row?.title ?? ''))
  return { resolve, describe, identify, byId, fallback }
}

function stored(store: Store, roomId: string) {
  return store.db
    .prepare(
      'SELECT subject,name,tags,revision,origin_turn FROM scene_appearances WHERE room_id=? ORDER BY name',
    )
    .all(roomId) as Row[]
}

function list(store: Store, roomId: string) {
  const rows = stored(store, roomId)
  if (!rows.length) return []
  return rows.map(directory(store, roomId).describe)
}

export function roster(store: Store, roomId: string, includeLooks = true): AppearancePerson[] {
  const { byId, resolve, describe, identify, fallback } = directory(store, roomId)
  const people = new Map<string, AppearancePerson>()
  for (const owner of byId.values()) {
    const { subject, avatar, role } = owner
    people.set(subject, {
      subject,
      ...identify(owner),
      ...(avatar && localImageUrl.test(avatar) && { avatar }),
      ...(role && { role }),
    })
  }
  const origins = new Map<string, AppearancePerson[]>()
  for (const item of includeLooks ? stored(store, roomId) : []) {
    const { subject, origin_turn } = item
    const person = { ...people.get(subject), subject, ...describe(item) }
    people.set(subject, person)
    if (origin_turn) {
      const sources = origins.get(origin_turn) ?? []
      sources.push(person)
      origins.set(origin_turn, sources)
    }
  }
  // Only name-only relationship endpoints and server-confirmed NPC labels qualify.
  // Neither transcript prose nor unverified recorder suggestions are a directory.
  function addNpc(label: unknown) {
    const result = name.safeParse(label)
    if (!result.success || isUnnamed(result.data) || key(result.data) === fallback) return
    const owner = resolve(result.data)
    if (!owner?.subject.startsWith('npc:') || people.has(owner.subject)) return
    people.set(owner.subject, { ...owner, kind: 'npc', active: true })
  }
  const endpoints = store.db
    .prepare(`SELECT from_name AS name FROM relationships WHERE room_id=? AND from_id IS NULL
    UNION SELECT to_name AS name FROM relationships WHERE room_id=? AND to_id IS NULL`)
  for (const row of endpoints.iterate(roomId, roomId)) addNpc(row.name)
  const turns = store.db.prepare(`SELECT t.id,t.role,json_extract(c.body,'$.unregistered') AS speakers
    FROM turns t LEFT JOIN turn_chunks c ON c.answer_id=t.id
    WHERE t.room_id=? ORDER BY t.position`)
  let turn = 0
  let afterInput = false
  for (const row of turns.iterate(roomId)) {
    if (row.role === 'assistant') {
      if (afterInput) turn++
      for (const person of origins.get(String(row.id)) ?? []) person.turn = turn
      if (row.speakers) for (const label of JSON.parse(String(row.speakers))) addNpc(label)
    }
    afterInput = row.role === 'user'
  }
  return [...people.values()]
}

export function sceneAppearances(store: Store, roomId: string, text: string): Appearance[] {
  if (!text || !enabled(store, roomId)) return []
  const rows = list(store, roomId)
  if (!rows.length) return []
  const source = evidence(text)
  return rows
    .filter((item) => item.active && mentions(source, item.name))
    .map(({ name, tags }) => ({ name, tags }))
}

export function rememberAppearances(store: Store, roomId: string, turnId: string, entries: Appearance[]) {
  if (!entries.length || !enabled(store, roomId)) return
  const turn = store.db
    .prepare("SELECT content FROM turns WHERE id=? AND room_id=? AND role='assistant'")
    .get(turnId, roomId)
  if (!turn) return
  const source = evidence(String(turn.content))
  const { resolve } = directory(store, roomId)
  const candidates = new Map<string, Appearance | null>()
  for (const entry of entries.slice(0, 4)) {
    const result = automatic.safeParse(entry)
    if (!result.success || !mentions(source, result.data.name)) continue
    const person = resolve(result.data.name)
    if (!person) continue
    if (person.subject.startsWith('npc:') && isUnnamed(person.name)) continue
    const prior = candidates.get(person.subject)
    candidates.set(
      person.subject,
      prior !== undefined && prior?.tags !== result.data.tags
        ? null
        : { name: person.name, tags: result.data.tags },
    )
  }
  // The model supplies neither IDs nor overwrite permission. The first confirmed
  // description is stable until the user edits/deletes it or its source changes.
  const insert = store.db
    .prepare(`INSERT INTO scene_appearances(room_id,subject,name,tags,origin_turn,revision)
    VALUES (?,?,?,?,?,?) ON CONFLICT(room_id,subject) DO NOTHING`)
  for (const [subject, candidate] of candidates) {
    if (candidate) insert.run(roomId, subject, candidate.name, candidate.tags, turnId, randomUUID())
  }
}

function applyChange(store: Store, roomId: string, cmd: AppearanceChange) {
  if (cmd.op === 'add') {
    const owner = directory(store, roomId).resolve(cmd.name)
    if (cmd.subject !== undefined && cmd.subject !== owner?.subject)
      throw new SaveConflict('인물 정보가 바뀌었습니다. 목록을 다시 불러오세요.')
    if (!owner) throw Error('이름이 중복되거나 비활성화된 인물입니다. 다른 이름으로 구분하세요.')
    const saved = store.db
      .prepare(
        `INSERT INTO scene_appearances(room_id,subject,name,tags,revision)
      VALUES (?,?,?,?,?) ON CONFLICT(room_id,subject) DO NOTHING`,
      )
      .run(roomId, owner.subject, owner.name, cmd.tags, randomUUID())
    if (!saved.changes)
      throw new SaveConflict('같은 인물의 외형이 이미 있습니다. 목록에서 선택해 수정하세요.')
    return
  }
  const result =
    cmd.op === 'delete'
      ? store.db
          .prepare('DELETE FROM scene_appearances WHERE room_id=? AND revision=?')
          .run(roomId, cmd.revision)
      : store.db
          .prepare(
            'UPDATE scene_appearances SET tags=?,origin_turn=NULL,revision=? WHERE room_id=? AND revision=?',
          )
          .run(cmd.tags, randomUUID(), roomId, cmd.revision)
  if (!result.changes) throw new SaveConflict('저장한 외형이 바뀌었습니다. 목록을 다시 불러오세요.')
}

export function registerAppearances(app: Express, store: Store, paired?: (req: Request) => boolean) {
  const path = '/api/rooms/:id/appearances'
  function authorized(req: Request) {
    const id = uuidSchema.parse(req.params.id)
    if (paired?.(req)) throw Error('외형 태그는 Echo를 실행한 PC에서만 관리할 수 있습니다.')
    if (!enabled(store, id)) throw Error('실험실과 이 방에서 장면 일러스트를 켜세요.')
    return id
  }
  app.get(path, (req, res) => res.json(list(store, authorized(req))))
  // Room participants are also available without the illustration experiment.
  // Only the PC-only, enabled appearance endpoint may return saved image tags.
  app.get('/api/rooms/:id/people', (req, res) =>
    res.json(roster(store, uuidSchema.parse(req.params.id), false)),
  )
  app.get('/api/rooms/:id/appearance-roster', (req, res) => {
    const roomId = authorized(req)
    const rows = roster(store, roomId)
    if (req.query.turnId !== undefined) {
      const turn = store.db
        .prepare("SELECT content FROM turns WHERE room_id=? AND id=? AND role='assistant'")
        .get(roomId, uuidSchema.parse(req.query.turnId))
      if (!turn) throw new SaveConflict('장면이 변경되었습니다. 그리기 창을 다시 열어 주세요.')
      const source = evidence(String(turn.content))
      for (const person of rows) if (person.active && mentions(source, person.name)) person.inScene = true
    }
    res.json(rows)
  })
  app.post(path, (req, res) => {
    const roomId = authorized(req)
    const cmd = change.parse(req.body)
    const result = store.write(() => {
      applyChange(store, roomId, cmd)
      return req.query.view === 'roster' ? roster(store, roomId) : list(store, roomId)
    })
    res.json(result)
  })
}
