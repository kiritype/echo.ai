import { useRef, useState } from 'react'
import { Check, Download, FileArchive, FolderOpen, Upload } from 'lucide-react'
import type { Bot } from '../../shared/types.ts'
import { Modal } from '../shared/ui/Modal.tsx'
import { errorText, localFetch, request } from '../shared/api/api.ts'

type Selection = { kind: 'zip'; title: string; file: File } | { kind: 'folder'; title: string; files: File[] }

type Format = 'echo' | 'atelier'
const formats = [
  {
    id: 'echo',
    label: 'Echo 작품 ZIP',
    details: '현재 작품 전체를 담습니다. 비활성 항목과 초기 관계, 커버와 내부 이미지, JSX 소스도 포함됩니다.',
  },
  {
    id: 'atelier',
    label: 'AtelierX 원고 ZIP',
    details:
      '사용 중인 인물과 로어북, 프롬프트, 장면, JSX, _keywords.md를 텍스트로만 담습니다. 이미지는 제외됩니다.',
  },
] as const

function selectZip(file: File): Selection {
  if (!/\.zip$/i.test(file.name) || !file.size) throw new Error('내용이 있는 ZIP 파일을 선택하세요.')
  if (file.size > 2 * 1024 ** 3) throw new Error('ZIP 파일은 2GiB까지 가져올 수 있습니다.')
  return { kind: 'zip', title: file.name.replace(/(?:\.(?:echo|atelier))?\.zip$/i, ''), file }
}

function selectFolder(input: File[]): Selection {
  const files = input.filter((file) => /\.(md|jsx)$/i.test(file.name))
  if (!files.length) throw new Error('이 폴더에서 MD 또는 JSX 원고 파일을 찾을 수 없습니다.')
  const [title, child] = files[0].webkitRelativePath.split('/')
  if (!title || !child) throw new Error('원고 폴더를 선택할 수 없는 브라우저입니다. ZIP 파일을 사용하세요.')
  if (files.reduce((size, file) => size + file.size, 0) > 32 * 1024 ** 2)
    throw new Error('원고 폴더의 텍스트 파일은 합계 32MiB까지 가져올 수 있습니다.')
  return { kind: 'folder', title, files }
}

function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  const unit = bytes < 1024 ** 2 ? 'KiB' : 'MiB'
  const value = bytes / (unit === 'KiB' ? 1024 : 1024 ** 2)
  return value.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) + ' ' + unit
}

async function importWork(selection: Selection): Promise<{ id: string }> {
  const { title } = selection
  if (selection.kind === 'zip') {
    const response = await localFetch('/api/works/import?title=' + encodeURIComponent(title), {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: selection.file,
    })
    const data = await response.json()
    if (!response.ok || !data.id) throw new Error(data.error || 'ZIP 파일을 가져오지 못했습니다.')
    return data
  }

  const decoder = new TextDecoder('utf-8', { fatal: true })
  const files = []
  for (const file of selection.files) {
    const path = file.webkitRelativePath
    try {
      files.push({ path, text: decoder.decode(await file.arrayBuffer()) })
    } catch {
      throw new Error(path + ' 파일을 읽을 수 없습니다. UTF-8로 저장했는지 확인하세요.')
    }
  }
  return request('works/manuscript', { title, files })
}

async function downloadWork(id: string, format: Format) {
  const path = 'bots/' + encodeURIComponent(id)
  const check = await request<{ ok: boolean }>(path + '/export-check', { format })
  if (!check.ok) throw new Error('작품을 내보낼 수 없습니다.')
  const link = document.createElement('a')
  link.href = '/api/' + path + '/export?format=' + format
  link.download = ''
  link.click()
}

type Props = {
  work: Bot | 'import'
  close: () => void
  imported: (id: string) => Promise<void>
}

export function WorkTransfer({ work, close, imported }: Props) {
  const zip = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const [selection, setSelection] = useState<Selection>()
  const [format, setFormat] = useState<Format>('echo')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [requested, setRequested] = useState(false)
  const importing = work === 'import'

  function choose(input: HTMLInputElement) {
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (!files.length) return
    setError('')
    try {
      setSelection(input === zip.current ? selectZip(files[0]) : selectFolder(files))
    } catch (e) {
      setSelection(undefined)
      setError(errorText(e))
    }
  }

  async function submit() {
    if (busy) return
    setError('')
    try {
      if (!importing) {
        setBusy('내보낼 파일 확인 중…')
        await downloadWork(work.id, format)
        setRequested(true)
      } else if (selection) {
        // If only the library refresh fails, retry it without creating a second work.
        let id = saved
        if (!id) {
          setBusy('작품 가져오는 중…')
          id = (await importWork(selection)).id
          setSaved(id)
        }
        setBusy('작업실 새로고침 중…')
        await imported(id)
      }
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  return (
    <Modal title={importing ? '작품 가져오기' : '작품 내보내기'} width={510} close={() => !busy && close()}>
      <div className="work-transfer stack">
        {importing ? (
          <>
            <p>새 작품으로 저장합니다. 같은 제목의 기존 작품도 그대로 유지됩니다.</p>
            <input
              hidden
              ref={zip}
              type="file"
              accept=".zip,application/zip"
              onChange={(e) => choose(e.currentTarget)}
            />
            <input
              hidden
              ref={folder}
              type="file"
              webkitdirectory=""
              multiple
              onChange={(e) => choose(e.currentTarget)}
            />
            <div className="transfer-pickers">
              <button
                disabled={!!busy || !!saved}
                onClick={() => zip.current?.click()}
                className={selection?.kind === 'zip' ? 'chosen' : ''}
              >
                <FileArchive size={22} />
                <strong>ZIP 파일 선택</strong>
                <small>
                  Echo · AtelierX
                  <br />
                  최대 2GiB
                </small>
              </button>
              <button
                disabled={!!busy || !!saved}
                onClick={() => folder.current?.click()}
                className={selection?.kind === 'folder' ? 'chosen' : ''}
              >
                <FolderOpen size={22} />
                <strong>원고 폴더 선택</strong>
                <small>
                  AtelierX
                  <br />
                  합계 32MiB
                </small>
              </button>
            </div>
            {selection && (
              <div className="transfer-selection row" role="status">
                <Check size={16} />
                <strong>{selection.kind === 'zip' ? selection.file.name : selection.title}</strong>
                <small>
                  {selection.kind === 'zip'
                    ? fileSize(selection.file.size)
                    : '원고 ' + selection.files.length.toLocaleString('ko-KR') + '개'}
                </small>
              </div>
            )}
            <p className="hint">
              원고 폴더에서는 UTF-8로 저장된 MD와 JSX 파일만 읽습니다. JSX 소스를 가져와도 실행 권한은
              이전되지 않습니다.
            </p>
          </>
        ) : (
          <>
            <p>
              <strong>{work.title}</strong>의 마지막 저장본을 내보냅니다.
            </p>
            <div className="transfer-formats" role="radiogroup" aria-label="내보내기 형식">
              {formats.map(({ id, label, details }) => (
                <label key={id} className={format === id ? 'chosen' : ''}>
                  <input
                    type="radio"
                    name="format"
                    aria-label={label}
                    value={id}
                    checked={format === id}
                    disabled={!!busy}
                    onChange={() => {
                      setFormat(id)
                      setError('')
                      setRequested(false)
                    }}
                  />
                  <span>
                    <strong>{label}</strong>
                    <small>{details}</small>
                  </span>
                </label>
              ))}
            </div>
            <p className="hint">
              두 형식 모두 채팅방과 대화, 기억, 대화 중 기록한 관계, 편집 이력, 설정, 실행 승인된 JSX 번들을
              제외합니다. 내보낸 ZIP에는 앱의 암호화가 적용되지 않습니다.
            </p>
          </>
        )}
        {error && (
          <div role="alert" className="error">
            {saved && '작품은 저장되었습니다. '}
            {error}
          </div>
        )}
        {requested && (
          <p role="status" className="transfer-selection">
            다운로드를 요청했습니다. 브라우저의 다운로드 목록을 확인하세요.
          </p>
        )}
        <div className="actions">
          <button className="secondary" disabled={!!busy} onClick={close}>
            {requested || saved ? '닫기' : '취소'}
          </button>
          {!requested && (
            <button className="primary" disabled={!!busy || (importing && !selection)} onClick={submit}>
              {!busy && (importing ? <Upload size={16} /> : <Download size={16} />)}
              <span aria-live="polite">
                {busy || (saved ? '목록 다시 불러오기' : importing ? '가져오기' : 'ZIP 다운로드')}
              </span>
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
