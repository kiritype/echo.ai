import type { Express } from 'express'
import type { DatabaseSync } from 'node:sqlite'
import { richBlocks } from '../../shared/chat/replyMarkdown.ts'
import { fetchRemoteImage } from './remoteImage.ts'

// Only an existing answer can supply the URL. Keep URL parameters (including
// signed CDN URLs) out of the HTTP path, logs and browser's image src.
export function savedImage(db: DatabaseSync, id: string, slot: number) {
  const row = db
    .prepare(
      `
    SELECT a.content, (SELECT json_group_array(json_extract(value,'$.name'))
      FROM json_each(b.body, '$.components')) AS names
    FROM turns a
    JOIN turns q ON q.room_id=a.room_id AND q.position=a.position-1 AND q.role='user'
    JOIN rooms r ON r.id=a.room_id
    JOIN bots b ON b.id=r.bot_id
    WHERE a.id=? AND a.role='assistant' AND json_extract(r.prefs,'$.externalImages') IS NOT 0
  `,
    )
    .get(id)
  if (!row) return
  const names = JSON.parse(String(row.names)) as string[]
  let found: string | undefined
  let next = 0
  richBlocks(
    String(row.content),
    names.map((name) => ({ name })),
    (href) => {
      if (next++ === slot) found = href
      return 'asset:placeholder'
    },
  )
  return found
}

export function registerReplyImages(app: Express, db: DatabaseSync, load = fetchRemoteImage) {
  // Bound simultaneous downloads and decoding even on a long transcript.
  const queue = new Set<() => void>()
  let active = 0
  app.get('/api/reply-images/:id/:slot', async (req, res) => {
    const { id, slot } = req.params
    if (req.method !== 'GET' || !/^(0|[1-9]\d{0,5})$/.test(slot)) return res.sendStatus(404)
    const stop = new AbortController()
    res.once('close', () => stop.abort())
    if (active >= 4) {
      if (queue.size >= 64) return res.sendStatus(429)
      await new Promise<void>((resolve) => {
        function resume() {
          queue.delete(resume)
          stop.signal.removeEventListener('abort', resume)
          resolve()
        }
        queue.add(resume)
        stop.signal.addEventListener('abort', resume, { once: true })
      })
    }
    if (stop.signal.aborted) return
    active++
    try {
      const source = savedImage(db, id, Number(slot))
      if (!source) return res.sendStatus(404)
      const { type, data } = await load(source, stop.signal)
      if (stop.signal.aborted) return
      if (savedImage(db, id, Number(slot)) !== source) return res.sendStatus(404)
      res
        .set({
          'Content-Type': type,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        })
        .end(data)
    } catch {
      if (!stop.signal.aborted) res.status(502).end()
    } finally {
      active--
      queue.values().next().value?.()
    }
  })
}
