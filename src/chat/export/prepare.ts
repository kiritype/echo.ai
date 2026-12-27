import type { LibraryVersions } from '../../../shared/types.ts'
import type { MessageKey } from '../../i18n/index.ts'
import { request } from '../../shared/api/api.ts'
import type { Book, BookImage, Transcript } from './book.ts'
import { collectImages } from './images.ts'

export type Format = 'pdf' | 'epub'
export type Progress = { label: MessageKey; current?: number; total?: number }
export type Revision = { id: string; botId: string; updated: number; workUpdated?: number }

export function matchesRevision({ rooms, bots }: LibraryVersions, snapshot: Revision) {
  const room = rooms.find((item) => item.id === snapshot.id)
  const work = bots.find((item) => item.id === snapshot.botId)
  return (
    !!room &&
    room.botId === snapshot.botId &&
    room.updated === snapshot.updated &&
    !!work &&
    work.updated === snapshot.workUpdated
  )
}

export function bookName(title: string, format: Format) {
  const stem =
    Array.from(title.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_'))
      .slice(0, 60)
      .join('')
      .replace(/[. ]+$/, '') || '대화'
  return (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem) ? '_' : '') + stem + '.' + format
}

export class StaleExport extends Error {}

async function checkRevision(revision: Revision, signal: AbortSignal) {
  const latest = await request<LibraryVersions>(
    'library?view=versions&room=' + revision.id,
    undefined,
    signal,
  )
  if (!matchesRevision(latest, revision)) throw new StaleExport()
}

export async function prepareBook({
  transcript,
  revision,
  images,
  allowExternal,
  format,
  acceptMissing,
  signal,
  report,
}: {
  transcript: Transcript
  revision: Revision
  images: Map<string, BookImage>
  allowExternal: boolean
  format: Format
  acceptMissing: boolean
  signal: AbortSignal
  report: (progress: Progress) => void
}) {
  await checkRevision(revision, signal)
  if (!acceptMissing) {
    const label = 'chat.preparingImages'
    report({ label })
    const missing = await collectImages(transcript, images, allowExternal, signal, (current, total) =>
      report({ label, current, total }),
    )
    if (missing.length) return { missing }
  }

  signal.throwIfAborted()
  const label = 'chat.creatingExport'
  report({ label })
  const { title, work, updated, messages } = transcript
  const book: Book = { title, work, updated, messages, images }
  const render =
    format === 'pdf' ? (await import('./pdf.ts')).renderPdf : (await import('./epub.ts')).renderEpub
  signal.throwIfAborted()
  const blob = await render(book, signal, (current, total) => report({ label, current, total }))
  signal.throwIfAborted()
  await checkRevision(revision, signal)
  return { file: new File([blob], bookName(title, format), { type: blob.type }) }
}
