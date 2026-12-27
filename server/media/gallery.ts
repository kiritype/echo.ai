import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { galleryKey, pathIssue, type AssetBinding, type Gallery } from '../../shared/works/gallery.ts'
import type { Bot, Prefs } from '../../shared/types.ts'
import { asset, imagePath, uuidSchema } from '../storage/schema.ts'
import { readActors } from '../works/actors.ts'

const schema = z.object({
  revision: z.int().positive(),
  folders: z.array(z.string().max(512)).max(20000),
  items: z.array(z.object({ id: uuidSchema, path: imagePath, url: asset })).max(20000),
})
type Saved = Omit<Gallery, 'usage'>

function saved(db: DatabaseSync): Saved {
  const row = db.prepare('SELECT body FROM image_gallery WHERE id=1').get()
  return row ? JSON.parse(String(row.body)) : { revision: 1, folders: [], items: [] }
}

export function galleryFile(db: DatabaseSync, path: string) {
  const key = galleryKey(path)
  return saved(db).items.find((item) => galleryKey(item.path) === key)?.url
}

export function readGallery(db: DatabaseSync): Gallery {
  const data = saved(db)
  if (!data.items.length) return { ...data, usage: {} }
  // URLs remain stable when a file is moved. A replacement is a different file.
  const usage = new Map(data.items.map((item) => [item.url, new Set<string>()]))
  function mark(assets: AssetBinding[] | undefined, label: string) {
    for (const item of assets ?? []) usage.get(item.url)?.add(label)
  }
  for (const card of readActors(db).items) mark(card.assets, '캐릭터 · ' + card.name)
  for (const row of db.prepare('SELECT body FROM bots WHERE instr(body,\'"assets"\') > 0').iterate()) {
    const bot: Bot = JSON.parse(String(row.body))
    mark(bot.assets, '작품 · ' + bot.title)
    for (const c of bot.characters) mark(c.assets, '작품 · ' + bot.title + ' / ' + c.name)
  }
  for (const row of db
    .prepare('SELECT title,prefs FROM rooms WHERE instr(prefs,\'"assets"\') > 0')
    .iterate()) {
    const prefs: Prefs = JSON.parse(String(row.prefs))
    for (const c of prefs.guestCharacters ?? []) mark(c.assets, '방 · ' + row.title + ' / ' + c.name)
  }
  for (const row of db
    .prepare(
      `SELECT r.title, a.body FROM turn_assets a JOIN turns t ON t.id=a.turn_id JOIN rooms r ON r.id=t.room_id
       UNION ALL
       SELECT r.title, v.assets FROM answer_versions v JOIN turns t ON t.id=v.answer_id
       JOIN rooms r ON r.id=t.room_id WHERE v.selected=0 AND v.assets!='[]'`,
    )
    .iterate()) {
    mark(JSON.parse(String(row.body)), '대화 기록 · ' + row.title)
  }
  return {
    ...data,
    usage: Object.fromEntries(data.items.map((item) => [item.id, [...usage.get(item.url)!]])),
  }
}

export function saveGallery(db: DatabaseSync, root: string, input: unknown): Gallery {
  const next = schema.parse(input)
  const previous = saved(db)
  if (next.revision !== previous.revision)
    throw Error('다른 창에서 이미지를 변경했습니다. 새로고침한 뒤 다시 시도하세요.')
  const occupied = new Set<string>()
  const folders = new Set(next.folders)
  const knownFiles = new Set(previous.items.map((item) => item.url))
  const ids = new Set<string>()
  function reserve(path: string) {
    const issue = pathIssue(path)
    if (issue) throw Error(issue)
    const key = galleryKey(path)
    if (occupied.has(key)) throw Error('이미 사용 중인 경로입니다. ' + path)
    const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')))
    if (parent && !folders.has(parent)) throw Error('상위 폴더를 찾을 수 없습니다. ' + parent)
    occupied.add(key)
  }
  for (const folder of next.folders) reserve(folder)
  for (const item of next.items) {
    reserve(item.path)
    if (ids.has(item.id)) throw Error('이미지 ID가 중복됩니다.')
    ids.add(item.id)
    if (!knownFiles.has(item.url)) {
      if (
        !item.url.startsWith('/uploads/') ||
        !lstatSync(join(root, item.url.slice(1)), { throwIfNoEntry: false })?.isFile()
      )
        throw Error('업로드된 이미지 파일을 확인하세요. ' + item.path)
    }
  }
  // Removing an entry only unlists it. Previous messages and copies keep
  // their original local image and never resolve paths against this live index.
  next.revision++
  db.prepare('INSERT OR REPLACE INTO image_gallery(id,body) VALUES(1,?)').run(JSON.stringify(next))
  return readGallery(db)
}
