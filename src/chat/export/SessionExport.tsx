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
  { id: 'pdf', icon: FileText, description: '고정된 페이지로 읽기' },
  { id: 'epub', icon: BookOpen, description: '글자 크기를 바꿔 읽기' },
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
      {error && <small role="alert">공유할 수 없습니다. 저장 버튼을 사용하세요.</small>}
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
            공유
          </button>
        )}
        {url && (
          <a className="primary" download={file.name} href={url}>
            <Download size={17} />
            {format.toUpperCase()} 저장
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
  const [error, setError] = useState('')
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
        if (active) setError('대화를 읽을 수 없습니다. 새로고침한 뒤 다시 시도하세요.')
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
    report({ label: '저장된 대화 확인 중' })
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
      else setError('파일을 만들지 못했습니다. PC 연결과 기기의 여유 공간을 확인하고 다시 시도하세요.')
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
        <p role="alert">준비 중에 대화나 작품이 바뀌었습니다. 최신 대화를 다시 열고 내보내세요.</p>
        <button className="secondary" onClick={close}>
          닫기
        </button>
      </div>
    )
  const external = source && [...source.sources.values()].some((s) => s.external && s.path)
  const count = source?.sources.size
  return (
    <div className="book-export stack">
      <div className="book-info">
        <b>{room.title}</b>
        <small>
          {room.messages[0]?.role === 'assistant' ? '시작 메시지부터 ' : '첫 입력부터 '}
          전체 {room.messages.length.toLocaleString('ko-KR')}개 메시지
          {count !== undefined && ' · 이미지 ' + count + '종'}
        </small>
      </div>
      <div className="book-formats" role="group" aria-label="파일 형식">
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
            <small>{description}</small>
          </button>
        ))}
      </div>
      <div className="book-note">
        {external && <p>외부 이미지를 다시 불러올 때 이미지 서버에 PC의 IP와 요청 주소가 전달됩니다.</p>}
        <p>저장한 파일은 앱 잠금과 암호화로 보호되지 않습니다.</p>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {progress ? (
        <div className="book-progress">
          <div role="status">
            {progress.label}
            {!!progress.total && ' · ' + progress.current + ' / ' + progress.total}
          </div>
          <progress aria-label={progress.label} value={progress.current} max={progress.total || 1} />
          <button className="secondary" onClick={close}>
            취소
          </button>
        </div>
      ) : file ? (
        <>
          {!!missing.length && <small>이미지가 빠진 {missing.length}곳에 누락 표시를 넣었습니다.</small>}
          <SaveFile file={file} format={format} />
        </>
      ) : missing.length ? (
        <>
          <div className="book-missing">
            <strong role="alert">
              <ImageOff size={16} />
              이미지 {missing.length}개를 넣지 못했습니다.
            </strong>
            <ul>
              {missing.map(({ position, reason }, i) => (
                <li key={i}>
                  {position === 1 && room.messages[0]?.role === 'assistant'
                    ? '시작 메시지'
                    : position + '번째 메시지'}{' '}
                  · {reason}
                </li>
              ))}
            </ul>
            <small>계속하면 해당 위치에 ‘이미지 누락’이 표시됩니다.</small>
          </div>
          <div className="book-actions">
            {missing.some((item) => item.retry) && (
              <button className="secondary" onClick={() => prepare()}>
                <RotateCw size={15} />
                다시 시도
              </button>
            )}
            <button className="primary" onClick={() => prepare(true)}>
              누락 표시 후 계속
            </button>
          </div>
        </>
      ) : (
        <div className="book-actions">
          <button className="secondary" onClick={close}>
            취소
          </button>
          <button className="primary" disabled={!source?.messages.length} onClick={() => prepare()}>
            {source ? format.toUpperCase() + ' 만들기' : error ? '준비 실패' : '대화 확인 중…'}
          </button>
        </div>
      )}
    </div>
  )
}
