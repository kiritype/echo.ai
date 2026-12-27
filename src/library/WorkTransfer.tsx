import { t, locale, localizeMessage } from '../i18n/index.ts'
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
    get label() {
      return t('library.echoArchive')
    },
    get details() {
      return t('library.echoArchiveContents')
    },
  },
  {
    id: 'atelier',
    get label() {
      return t('library.manuscriptArchive')
    },
    get details() {
      return t('library.manuscriptContents')
    },
  },
] as const

function selectZip(file: File): Selection {
  if (!/\.zip$/i.test(file.name) || !file.size) throw new Error(t('library.emptyArchive'))
  if (file.size > 2 * 1024 ** 3) throw new Error(t('library.archiveTooLarge'))
  return { kind: 'zip', title: file.name.replace(/(?:\.(?:echo|atelier))?\.zip$/i, ''), file }
}

function selectFolder(input: File[]): Selection {
  const files = input.filter((file) => /\.(md|jsx)$/i.test(file.name))
  if (!files.length) throw new Error(t('library.noManuscriptFiles'))
  const [title, child] = files[0].webkitRelativePath.split('/')
  if (!title || !child) throw new Error(t('library.folderPickerUnsupported'))
  if (files.reduce((size, file) => size + file.size, 0) > 32 * 1024 ** 2)
    throw new Error(t('library.manuscriptTooLarge'))
  return { kind: 'folder', title, files }
}

function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  const unit = bytes < 1024 ** 2 ? 'KiB' : 'MiB'
  const value = bytes / (unit === 'KiB' ? 1024 : 1024 ** 2)
  return value.toLocaleString(locale(), { maximumFractionDigits: 2 }) + ' ' + unit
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
    if (!response.ok || !data.id) throw new Error(localizeMessage(data.error) || t('library.importFailed'))
    return data
  }

  const decoder = new TextDecoder('utf-8', { fatal: true })
  const files = []
  for (const file of selection.files) {
    const path = file.webkitRelativePath
    try {
      files.push({ path, text: decoder.decode(await file.arrayBuffer()) })
    } catch {
      throw new Error(path + t('library.unreadableFileSuffix'))
    }
  }
  return request('works/manuscript', { title, files })
}

async function downloadWork(id: string, format: Format) {
  const path = 'bots/' + encodeURIComponent(id)
  const check = await request<{ ok: boolean }>(path + '/export-check', { format })
  if (!check.ok) throw new Error(t('library.exportFailed'))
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
        setBusy(t('library.checkingExport'))
        await downloadWork(work.id, format)
        setRequested(true)
      } else if (selection) {
        // If only the library refresh fails, retry it without creating a second work.
        let id = saved
        if (!id) {
          setBusy(t('library.importing'))
          id = (await importWork(selection)).id
          setSaved(id)
        }
        setBusy(t('library.refreshingWorkspace'))
        await imported(id)
      }
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  return (
    <Modal
      title={importing ? t('library.importStory') : t('library.exportStory')}
      width={510}
      close={() => !busy && close()}
    >
      <div className="work-transfer stack">
        {importing ? (
          <>
            <p>{t('library.saveAsNewStoryHint')}</p>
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
                <strong>{t('library.chooseArchive')}</strong>
                <small>
                  Echo · AtelierX
                  <br />
                  {t('library.archiveSizeLimit')}
                </small>
              </button>
              <button
                disabled={!!busy || !!saved}
                onClick={() => folder.current?.click()}
                className={selection?.kind === 'folder' ? 'chosen' : ''}
              >
                <FolderOpen size={22} />
                <strong>{t('library.chooseManuscriptFolder')}</strong>
                <small>
                  AtelierX
                  <br />
                  {t('library.manuscriptSizeLimit')}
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
                    : t('library.manuscriptCount', selection.files.length.toLocaleString(locale()))}
                </small>
              </div>
            )}
            <p className="hint">{t('library.manuscriptSafetyHint')}</p>
          </>
        ) : (
          <>
            <p>
              <strong>{work.title}</strong>
              {t('library.exportLatestSuffix')}
            </p>
            <div className="transfer-formats" role="radiogroup" aria-label={t('library.exportFormat')}>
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
            <p className="hint">{t('library.exportPrivacy')}</p>
          </>
        )}
        {error && (
          <div role="alert" className="error">
            {saved && t('library.storySavedPrefix')}
            {error}
          </div>
        )}
        {requested && (
          <p role="status" className="transfer-selection">
            {t('library.downloadRequested')}
          </p>
        )}
        <div className="actions">
          <button className="secondary" disabled={!!busy} onClick={close}>
            {requested || saved ? t('common.close') : t('common.cancel')}
          </button>
          {!requested && (
            <button className="primary" disabled={!!busy || (importing && !selection)} onClick={submit}>
              {!busy && (importing ? <Upload size={16} /> : <Download size={16} />)}
              <span aria-live="polite">
                {busy ||
                  (saved
                    ? t('common.reloadList')
                    : importing
                      ? t('common.import')
                      : t('library.downloadArchive'))}
              </span>
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
