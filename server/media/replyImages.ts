import type { Express } from 'express'
import type { DatabaseSync } from 'node:sqlite'
import { richBlocks } from '../../shared/chat/replyMarkdown.ts'
import { fetchRemoteImage } from './remoteImage.ts'
import type { JobManager } from '../chat/jobs.ts'
import type { Job } from '../../shared/jobs.ts'

// Only server-side answer text can supply the URL. Keep signed CDN parameters
// out of request paths, logs and browser image src attributes.
export function savedImage(db: DatabaseSync, id: string, slot: number, version?: string) {
  // Before the first retry the initial version exists only in turns, with the answer's ID.
  const row = db
    .prepare(
      `
    SELECT coalesce(v.content,a.content) AS content, (SELECT json_group_array(json_extract(value,'$.name'))
      FROM json_each(b.body, '$.components')) AS names
    FROM turns a
    JOIN turns q ON q.room_id=a.room_id AND q.position=a.position-1 AND q.role='user'
    JOIN rooms r ON r.id=a.room_id
    JOIN bots b ON b.id=r.bot_id
    LEFT JOIN answer_versions v ON v.answer_id=a.id AND v.id=$version
    WHERE a.id=$id AND a.role='assistant' AND json_extract(r.prefs,'$.externalImages') IS NOT 0
      AND ($version IS NULL OR v.id IS NOT NULL OR
        ($version=a.id AND NOT EXISTS (SELECT 1 FROM answer_versions WHERE answer_id=a.id)))
  `,
    )
    .get({ $id: id, $version: version ?? null })
  if (!row) return
  return markdownImage(String(row.content), String(row.names), slot)
}

function markdownImage(content: string, json: string, slot: number) {
  const names = JSON.parse(json) as string[]
  let found: string | undefined
  let next = 0
  richBlocks(
    content,
    names.map((name) => ({ name })),
    (href) => {
      if (next++ === slot) found = href
      return 'asset:placeholder'
    },
  )
  return found
}

function draftImage(db: DatabaseSync, job: Job, slot: number) {
  // A download can span the commit or even the end of the job. Re-read
  // the corresponding stored answer, never the old answer on a retry.
  if (job.saved) return job.replyId ? savedImage(db, job.replyId, slot) : undefined
  if (!job.text || job.kind === 'summary' || job.stage !== 'answer') return
  const row = db
    .prepare(
      `
    SELECT (SELECT json_group_array(json_extract(value,'$.name'))
        FROM json_each(b.body, '$.components')) AS names
    FROM rooms r JOIN bots b ON b.id=r.bot_id
    WHERE r.id=? AND json_extract(r.prefs,'$.externalImages') IS NOT 0
  `,
    )
    .get(job.roomId)
  return row && markdownImage(job.text, String(row.names), slot)
}

export function registerReplyImages(
  app: Express,
  db: DatabaseSync,
  load = fetchRemoteImage,
  jobs?: Pick<JobManager, 'streamingReply' | 'mediaSignal'>,
) {
  // Bound simultaneous downloads and decoding even on a long transcript.
  const queue = new Set<() => void>()
  let active = 0
  app.get('/api/reply-images/:id/:slot', async (req, res) => {
    const { id, slot } = req.params
    if (req.method !== 'GET' || !/^(0|[1-9]\d{0,5})$/.test(slot)) return res.sendStatus(404)
    const live = jobs?.streamingReply(id)
    const version = req.query.version
    if (version !== undefined && (live || typeof version !== 'string')) return res.sendStatus(404)
    const closed = new AbortController()
    const signal = AbortSignal.any([
      closed.signal,
      ...(jobs ? [jobs.mediaSignal] : []),
      ...(live ? [live.signal] : []),
    ])
    res.once('close', () => closed.abort())
    signal.addEventListener(
      'abort',
      () => {
        if (!res.destroyed && !res.writableEnded) res.status(404).end()
      },
      { once: true },
    )
    const lookup = () =>
      live ? draftImage(db, live.job, Number(slot)) : savedImage(db, id, Number(slot), version)
    if (active >= 4) {
      if (queue.size >= 64) return res.sendStatus(429)
      await new Promise<void>((resolve) => {
        function resume() {
          queue.delete(resume)
          signal.removeEventListener('abort', resume)
          resolve()
        }
        queue.add(resume)
        signal.addEventListener('abort', resume, { once: true })
      })
    }
    if (signal.aborted) return
    active++
    try {
      const source = lookup()
      if (!source) return res.sendStatus(404)
      const { type, data } = await load(source, signal)
      if (signal.aborted) return
      if (lookup() !== source) return res.sendStatus(404)
      res
        .set({
          'Content-Type': type,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        })
        .end(data)
    } catch {
      if (!signal.aborted) res.status(502).end()
    } finally {
      active--
      queue.values().next().value?.()
    }
  })
}
