import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { seal } from '../security/cryptoBox.ts'
import type { Store } from '../storage/store.ts'
import { readMedia } from './media.ts'

const ownFile = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.png$/

// Images stay outside the serialized database. Only the authenticated, room-scoped
// route may return their bytes. Keep the same relative path across key changes.
export function sceneFiles(store: Store, root: string, key?: Buffer) {
  const folder = join(root, 'illustrations')
  function checkFolder() {
    if (!lstatSync(folder).isDirectory()) throw Error('그림 저장 폴더를 확인하세요.')
  }
  function discard(name: string) {
    if (!ownFile.test(name)) return
    try {
      checkFolder()
      unlinkSync(join(folder, name))
    } catch {
      // Locked or interrupted files can be collected on next open.
    }
  }
  const db = store.db
  if (existsSync(folder)) {
    checkFolder()
    const used = db.prepare('SELECT 1 FROM scene_illustrations WHERE image=?')
    for (const name of readdirSync(folder))
      if (ownFile.test(name) && !used.get(name.slice(0, -4))) discard(name)
  }
  // Rollback also rolls back this list. Defer removal until protected storage
  // has durably committed. A reopened DB without these temp objects is safe.
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS old_scenes (image TEXT PRIMARY KEY);
    CREATE TEMP TRIGGER IF NOT EXISTS drop_scene AFTER DELETE ON scene_illustrations
    WHEN OLD.image IS NOT NULL BEGIN INSERT OR IGNORE INTO old_scenes VALUES(OLD.image); END;
    CREATE TEMP TRIGGER IF NOT EXISTS replace_scene AFTER UPDATE OF image ON scene_illustrations
    WHEN OLD.image IS NOT NULL AND OLD.image IS NOT NEW.image
    BEGIN INSERT OR IGNORE INTO old_scenes VALUES(OLD.image); END;`)
  const garbage = db.prepare('SELECT image FROM old_scenes')
  const retained = db.prepare('SELECT 1 FROM scene_illustrations WHERE image=?')
  store.afterCommit = () => {
    if (!db.isOpen) return
    const items = garbage.all()
    if (!items.length) return
    db.exec('DELETE FROM old_scenes')
    for (const row of items) if (!retained.get(row.image)) discard(row.image + '.png')
  }
  return {
    read(image: string) {
      if (!ownFile.test(image + '.png')) throw Error('저장된 그림을 확인하세요.')
      checkFolder()
      return readMedia(root, 'illustrations/' + image + '.png', key)
    },
    save(bytes: Buffer, link: (image: string) => void) {
      mkdirSync(folder, { recursive: true })
      checkFolder()
      const image = randomUUID()
      const name = 'illustrations/' + image + '.png'
      writeFileSync(join(root, name), key ? seal(key, bytes, name) : bytes, { flag: 'wx', mode: 0o600 })
      try {
        store.transaction(() => link(image))
      } catch (error) {
        discard(image + '.png')
        throw error
      }
    },
  }
}
