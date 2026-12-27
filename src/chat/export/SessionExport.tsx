import { t, locale, localizeMessage, type MessageKey } from '../../i18n/index.ts'
import { useEffect, useRef, useState } from 'react'
import { BookOpen, Check, Download, FileText, ImageOff, RotateCw, Share2 } from 'lucide-react'
import type { Bot, Room } from '../../../shared/types.ts'
import type { BookImage, Transcript } from './book.ts'
import type { MissingImage } from './images.ts'
import { prepareBook, StaleExport, type Format, type Progress } from './prepare.ts'

type Props = {
  room: Room
  bot: Bot
  workUpdated?: number
  initial: Format
  close: () => void
}
const formats = [
  { id: 'pdf', icon: FileText, description: 'chat.fixedPagesHint' },
  { id: 'epub', icon: BookOpen, description: 'chat.reflowableTextHint' },
] as const

function SaveFile({ file, format }: { file: File; format: Format }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => {
    const href = URL.createObjectURL(file)
    setUrl(href)
    return () => URL.revokeObjectURL(href)
  }, [file])
  const files = [file]
  return (
    <>
      <div className="book-ready" role="status">
        <Check size={17} /> <span>{file.name}</span>
        <small>
          {file.size < 1024 ** 2
            ? Math.ceil(file.size / 1024) + ' KB'
            : (file.size / 1024 ** 2).toFixed(1) + ' MB'}
        </small>
      </div>
      {error && <small role="alert">{t('chat.shareFailed')}</small>}
      <div className="book-actions">
        {navigator.canShare?.({ files }) && (
          <button
            className="secondary"
            onClick={async () => {
              try {
                await navigator.share({ files })
              } catch (e) {
                if (!(e instanceof DOMException && e.name === 'AbortError')) setError(true)
              }
            }}
          >
            <Share2 size={16} />
            {t('common.share')}
          </button>
        )}
        {url && (
          <a className="primary" download={file.name} href={url}>
            <Download size={17} />
            {t('chat.saveExport', format.toUpperCase())}
          </a>
        )}
      </div>
    </>
  )
}

export function SessionExport({ room, bot, workUpdated, initial, close }: Props) {
  const [format, choose] = useState(initial)
  const [snapshot] = useState(() => ({ room, bot, workUpdated }))
  const [source, setSource] = useState<Transcript>()
  const [progress, report] = useState<Progress>()
  const [file, setFile] = useState<File>()
  const [missing, setMissing] = useState<MissingImage[]>([])
  const [error, setError] = useState<MessageKey | ''>('')
  const [changed, setChanged] = useState(false)
  const images = useRef(new Map<string, BookImage>())
  const running = useRef<AbortController | undefined>(undefined)
  const stale =
    changed ||
    room.id !== snapshot.room.id ||
    room.updated !== snapshot.room.updated ||
    workUpdated !== snapshot.workUpdated

  useEffect(() => {
    let active = true
    import('./transcript.ts')
      .then(({ transcript }) => {
        if (active) setSource(transcript(snapshot.room, snapshot.bot))
      })
      .catch(() => {
        if (active) setError('chat.exportReadFailed')
      })
    return () => {
      active = false
      running.current?.abort()
    }
  }, [snapshot])
  useEffect(() => {
    if (stale) running.current?.abort()
  }, [stale])

  async function prepare(acceptMissing = false) {
    if (running.current || stale || !source) return
    const task = new AbortController()
    running.current = task
    setError('')
    report({ label: 'chat.checkingSavedChat' })
    try {
      const result = await prepareBook({
        transcript: source,
        revision: { id: room.id, updated: room.updated, botId: room.botId, workUpdated },
        images: images.current,
        allowExternal: room.prefs.externalImages !== false,
        format,
        acceptMissing,
        signal: task.signal,
        report,
      })
      if (task.signal.aborted) return
      if (result.missing) setMissing(result.missing)
      else {
        if (!acceptMissing) setMissing([])
        setFile(result.file)
      }
    } catch (e) {
      if (task.signal.aborted) return
      task.abort()
      if (e instanceof StaleExport) setChanged(true)
      else setError('chat.exportCreationFailed')
    } finally {
      if (running.current === task) {
        running.current = undefined
        report(undefined)
      }
    }
  }

  if (stale)
    return (
      <div className="stack">
        <p role="alert">{t('chat.exportOutdated')}</p>
        <button className="secondary" onClick={close}>
          {t('common.close')}
        </button>
      </div>
    )
  const external = source && [...source.sources.values()].some((s) => s.external && s.path)
  const count = source?.sources.size
  const progressLabel = progress && t(progress.label, format.toUpperCase())
  return (
    <div className="book-export stack">
      <div className="book-info">
        <b>{room.title}</b>
        <small>
          {room.messages[0]?.role === 'assistant'
            ? t('chat.exportFromOpening', room.messages.length.toLocaleString(locale()))
            : t('chat.exportFromFirstInput', room.messages.length.toLocaleString(locale()))}
          {count !== undefined && t('chat.exportImageCount', count.toLocaleString(locale()))}
        </small>
      </div>
      <div className="book-formats" role="group" aria-label={t('chat.exportFormat')}>
        {formats.map(({ id, icon: Icon, description }) => (
          <button
            key={id}
            aria-pressed={format === id}
            disabled={!!progress}
            onClick={() => {
              if (format !== id) {
                choose(id)
                setFile(undefined)
                if (source) setError('')
              }
            }}
          >
            <span>
              <Icon size={20} />
              {id.toUpperCase()}
              {format === id && <Check size={16} />}
            </span>
            <small>{t(description)}</small>
          </button>
        ))}
      </div>
      <div className="book-note">
        {external && <p>{t('chat.exportExternalImagesNotice')}</p>}
        <p>{t('chat.exportedFilePrivacy')}</p>
      </div>
      {error && (
        <div className="error" role="alert">
          {t(error)}
        </div>
      )}
      {progress ? (
        <div className="book-progress">
          <div role="status">
            {progressLabel}
            {!!progress.total && ' · ' + progress.current + ' / ' + progress.total}
          </div>
          <progress aria-label={progressLabel} value={progress.current} max={progress.total || 1} />
          <button className="secondary" onClick={close}>
            {t('common.cancel')}
          </button>
        </div>
      ) : file ? (
        <>
          {!!missing.length && <small>{t('chat.missingImagesMarked', missing.length)}</small>}
          <SaveFile file={file} format={format} />
        </>
      ) : missing.length ? (
        <>
          <div className="book-missing">
            <strong role="alert">
              <ImageOff size={16} />
              {t('chat.missingImageCount', missing.length)}
            </strong>
            <ul>
              {missing.map(({ position, reason }, i) => (
                <li key={i}>
                  {position === 1 && room.messages[0]?.role === 'assistant'
                    ? t('chat.openingMessage')
                    : t('chat.messageNumber', position)}{' '}
                  · {localizeMessage(reason)}
                </li>
              ))}
            </ul>
            <small>{t('chat.missingImagesHint')}</small>
          </div>
          <div className="book-actions">
            {missing.some((item) => item.retry) && (
              <button className="secondary" onClick={() => prepare()}>
                <RotateCw size={15} />
                {t('common.retry')}
              </button>
            )}
            <button className="primary" onClick={() => prepare(true)}>
              {t('chat.continueWithPlaceholders')}
            </button>
          </div>
        </>
      ) : (
        <div className="book-actions">
          <button className="secondary" onClick={close}>
            {t('common.cancel')}
          </button>
          <button className="primary" disabled={!source?.messages.length} onClick={() => prepare()}>
            {source
              ? t('chat.createExport', format.toUpperCase())
              : error
                ? t('chat.exportPreparationFailed')
                : t('chat.checkingConversation')}
          </button>
        </div>
      )}
    </div>
  )
}
