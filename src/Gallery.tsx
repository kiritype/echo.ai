import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Copy,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderUp,
  ImagePlus,
  Images,
  Pencil,
  RefreshCw,
  Search,
  SquareCheck,
  Trash2,
  X,
} from 'lucide-react'
import {
  assetPath,
  galleryKey,
  imageMarkdown,
  pathIssue,
  resolveAssets,
  imageFile,
  type AssetBinding,
  type Gallery,
  type GalleryItem,
} from '../gallery.ts'
import { errorText, request } from './api.ts'
import { upload } from './EditorFiles.tsx'
import { Modal } from './Modal.tsx'
import './gallery.css'

type PickImage = (markdown: string, assets: AssetBinding[]) => void
type FileEntry = { file: File; path: string }
type Change = 'create' | 'folder' | 'rename' | 'move' | 'batch' | 'removeFolder' | 'remove' | 'replace'
type Overlay = Change | 'detail' | 'template'
const titles: Record<Overlay, string> = {
  create: '새 폴더',
  folder: '폴더 이름과 위치 변경',
  rename: '파일명 변경',
  move: '다른 폴더로 이동',
  batch: '파일명 일괄 변경',
  removeFolder: '폴더 삭제',
  remove: '이미지 삭제',
  replace: '이미지 교체',
  detail: '이미지 정보',
  template: '폴더 출력 양식',
}
const imageTypes = 'image/jpeg,image/png,image/webp,image/gif,image/avif'
const join = (folder: string, name: string) => (folder ? folder + '/' + name : name)
const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const under = (path: string, folder: string) => !folder || path.startsWith(folder + '/')
const collator = new Intl.Collator('ko', { numeric: true })
const pageSize = 60
const imageURL = (path: string) => window.location.origin + assetPath(path)

function folderTemplates(folder: string, images: GalleryItem[]) {
  const templates = new Set<string>()
  if (!folder) return templates
  for (const item of images) {
    const depth = item.path.slice(folder.length + 1).split('/').length
    if (depth > 2) continue
    const ext = item.path.slice(item.path.lastIndexOf('.'))
    const path = join(folder, (depth === 2 ? '복장코드/' : '') + '상황코드' + ext)
    templates.add(imageMarkdown(path))
  }
  return templates
}

// Read each directory until the browser returns an empty batch, including folders with 100+ files.
async function droppedFiles(data: DataTransfer): Promise<FileEntry[]> {
  const files = Array.from(data.files)
  const entries = Array.from(data.items).map((item) => item.webkitGetAsEntry?.())
  if (!entries.some((e) => e?.isDirectory)) return fileEntries(files)
  const result: FileEntry[] = []
  async function visit(entry: FileSystemEntry, prefix: string) {
    const path = join(prefix, entry.name)
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail))
      result.push({ file, path })
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail))
        if (!batch.length) break
        for (const child of batch) await visit(child, path)
      }
    }
  }
  for (const entry of entries) if (entry) await visit(entry, '')
  return result
}
const fileEntries = (files: File[]) =>
  files.map((file) => ({ file, path: file.webkitRelativePath || file.name }))

// The displayed filename is an application path. File uploads always go through Echo's media API.
function planFiles(gallery: Gallery, folder: string, files: FileEntry[]) {
  const folders = new Map(gallery.folders.map((path) => [galleryKey(path), path]))
  const used = new Set(gallery.items.map((item) => galleryKey(item.path)))
  const accepted: FileEntry[] = []
  const skipped: string[] = []
  for (const { file, path } of files) {
    const reason =
      pathIssue(join(folder, path)) ||
      (!imageFile.test(path) || !imageTypes.split(',').includes(file.type)
        ? '지원하지 않는 형식'
        : !file.size || file.size > 10 * 1024 * 1024
          ? '파일은 비어 있지 않아야 하며 최대 10MB까지 가능합니다.'
          : '')
    if (reason) {
      skipped.push(path + ' · ' + reason)
      continue
    }
    let target = folder
    const parts = path.split('/')
    const name = parts.pop()!
    let conflict = false
    for (const part of parts) {
      const child = join(target, part)
      const key = galleryKey(child)
      if (used.has(key)) {
        conflict = true
        break
      }
      target = folders.get(key) ?? child
      folders.set(key, target)
    }
    const full = join(target, name)
    const key = galleryKey(full)
    if (conflict || used.has(key) || folders.has(key)) {
      skipped.push(path + ' · 같은 경로가 이미 있습니다.')
      continue
    }
    used.add(key)
    accepted.push({ file, path: full })
  }
  if (accepted.length + gallery.items.length > 20000 || folders.size > 20000)
    throw Error('이미지와 폴더는 각각 20,000개까지 보관할 수 있습니다. 업로드할 범위를 줄여 주세요.')
  return { accepted, skipped }
}

function withParents(existing: string[], paths: string[]) {
  const folders = new Set(existing)
  for (const path of paths) {
    let dir = parent(path)
    while (dir && !folders.has(dir)) {
      folders.add(dir)
      dir = parent(dir)
    }
  }
  return [...folders]
}
function validate(folders: string[], items: GalleryItem[]) {
  const used = new Set<string>()
  for (const path of [...folders, ...items.map((i) => i.path)]) {
    const problem = pathIssue(path)
    if (problem) throw Error(problem)
    const key = galleryKey(path)
    if (used.has(key)) throw Error('이미 사용 중인 경로입니다. ' + path)
    used.add(key)
  }
}
function nestedCounts(items: GalleryItem[]) {
  const counts = new Map<string, number>()
  for (const item of items) {
    let dir = parent(item.path)
    while (dir) {
      counts.set(dir, (counts.get(dir) ?? 0) + 1)
      dir = parent(dir)
    }
  }
  return counts
}

function FolderRail({
  folder,
  folders,
  items,
  disabled,
  go,
  create,
}: {
  folder: string
  folders: string[]
  items: GalleryItem[]
  disabled: boolean
  go: (dir: string) => void
  create: () => void
}) {
  const [folded, fold] = useState(new Set<string>())
  const counts = useMemo(() => nestedCounts(items), [items])
  const branches = new Map<string, string[]>()
  for (const path of folders) {
    const key = parent(path)
    const siblings = branches.get(key) ?? []
    siblings.push(path)
    branches.set(key, siblings)
  }
  function render(dir: string, depth: number): React.ReactNode {
    return branches.get(dir)?.map((path) => {
      const hasChildren = branches.has(path)
      const hidden = folded.has(path) && !under(folder, path)
      return (
        <div key={path}>
          <div
            className="gal-branch"
            style={{ paddingLeft: Math.min(6, depth) * 15 }}
            data-active={path === folder}
          >
            {hasChildren ? (
              <button
                type="button"
                aria-label={fileName(path) + (hidden ? ' 펼치기' : ' 접기')}
                aria-expanded={!hidden}
                onClick={() => {
                  if (under(folder, path)) go(path)
                  const next = new Set(folded)
                  if (hidden) next.delete(path)
                  else next.add(path)
                  fold(next)
                }}
              >
                {hidden ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              title={path}
              aria-current={folder === path ? 'location' : undefined}
              onClick={() => go(path)}
            >
              {folder === path ? <FolderOpen size={16} /> : <Folder size={16} />}
              <span>{fileName(path)}</span>
              <small>{counts.get(path) ?? 0}</small>
            </button>
          </div>
          {!hidden && hasChildren && render(path, depth + 1)}
        </div>
      )
    })
  }
  return (
    <nav className="gal-rail" aria-label="이미지 폴더" inert={disabled}>
      <div className="row">
        <h2>이미지</h2>
        <span className="spacer" />
        <button type="button" className="icon" title="새 폴더" aria-label="새 폴더" onClick={create}>
          <FolderPlus size={17} />
        </button>
      </div>
      <button
        type="button"
        className="gal-root"
        aria-current={!folder ? 'location' : undefined}
        onClick={() => go('')}
      >
        <Images size={17} />
        전체 이미지<small>{items.length}</small>
      </button>
      <div className="gal-tree">{render('', 0)}</div>
      <small>이미지를 눌러 URL을 복사하거나 캐릭터와 작품에 쓸 마크다운을 복사하세요.</small>
    </nav>
  )
}

export function GalleryPage({ onDirty }: { onDirty: (value: boolean) => void }) {
  return <GalleryBrowser onDirty={onDirty} />
}

export function GalleryPicker({ onPick, close }: { onPick: PickImage; close: () => void }) {
  const [busy, setBusy] = useState(false)
  return createPortal(
    <Modal
      width={870}
      title="이미지 삽입"
      close={() => {
        if (!busy) close()
      }}
    >
      <GalleryBrowser
        onDirty={setBusy}
        pick={(markup, assets) => {
          onPick(markup, assets)
          close()
        }}
      />
    </Modal>,
    document.body,
  )
}

function GalleryBrowser({ onDirty, pick }: { onDirty: (v: boolean) => void; pick?: PickImage }) {
  const [gallery, store] = useState<Gallery>()
  const [failure, report] = useState('')
  const [loading, reload] = useState(0)
  const [folder, choose] = useState('')
  const [query, search] = useState('')
  const [selection, select] = useState(new Set<string>())
  const [overlay, show] = useState<Overlay>()
  const [notice, say] = useState('')
  const [busy, wait] = useState('')
  const [skipped, reject] = useState<string[]>([])
  const [drop, highlight] = useState(false)
  const [page, jump] = useState(0)
  const [sample, changeSample] = useState('')
  const files = useRef<HTMLInputElement>(null)
  const directories = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const cancelled = useRef(false)
  const dragging = useRef(0)
  const dirty = !!busy || (!!overlay && overlay !== 'detail' && overlay !== 'template')
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  useEffect(() => {
    let active = true
    request<Gallery>('gallery').then(
      (result) => {
        if (!active) return
        store(result)
        choose((old) => (result.folders.includes(old) ? old : ''))
      },
      (e) => {
        if (active) report(errorText(e))
      },
    )
    return () => {
      active = false
    }
  }, [loading])
  const sorted = useMemo(
    () => gallery?.items.slice().sort((a, b) => collator.compare(a.path, b.path)) ?? [],
    [gallery],
  )
  const folders = useMemo(() => gallery?.folders.slice().sort(collator.compare) ?? [], [gallery])
  const term = galleryKey(query.trim())
  const imagesHere = useMemo(() => sorted.filter((i) => under(i.path, folder)), [sorted, folder])
  const templates = useMemo(() => folderTemplates(folder, imagesHere), [folder, imagesHere])
  const listed = useMemo(
    () => (term ? imagesHere.filter((i) => galleryKey(i.path).includes(term)) : imagesHere),
    [imagesHere, term],
  )
  const selected = useMemo(() => listed.filter((i) => selection.has(i.id)), [listed, selection])
  const current = selected[0]
  const activePage = Math.min(page, Math.max(0, Math.ceil(listed.length / pageSize) - 1))
  useEffect(() => {
    scroller.current?.scrollTo(0, 0)
  }, [folder, term, activePage])
  function refresh() {
    if (busy) return
    report('')
    say('')
    reject([])
    store(undefined)
    select(new Set())
    reload(loading + 1)
  }
  if (!gallery)
    return (
      <div className="empty">
        {failure ? (
          <>
            <p className="error">{failure}</p>
            <button type="button" className="secondary" onClick={refresh}>
              다시 읽기
            </button>
          </>
        ) : (
          '이미지를 불러오는 중…'
        )}
      </div>
    )
  const data = gallery
  const subfolders = folders.filter(
    (dir) => parent(dir) === folder && (!term || galleryKey(dir).includes(term)),
  )
  const parts = folder ? folder.split('/') : []
  function go(dir: string) {
    choose(dir)
    search('')
    select(new Set())
    jump(0)
    say('')
    report('')
    reject([])
  }
  function open(action: Overlay) {
    report('')
    say('')
    reject([])
    show(action)
  }
  function toggle(id: string) {
    const next = new Set(selection)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    select(next)
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      say(value.startsWith('![') ? '마크다운을 복사했습니다.' : 'URL을 복사했습니다.')
      report('')
    } catch {
      window.prompt('아래 내용을 복사하세요.', value)
    }
  }
  function output(markup: string) {
    if (!pick) return void copy(markup)
    const bindings = resolveAssets(markup, data.items).assets
    if (!bindings.length) {
      report('이 경로와 연결된 이미지를 찾을 수 없습니다. 목록을 다시 읽어 주세요.')
      return
    }
    pick(markup, bindings)
  }
  async function save(items: GalleryItem[], nextFolders: string[], destination: string, message: string) {
    validate(nextFolders, items)
    wait('저장 중…')
    const next = await request<Gallery>('gallery', { revision: data.revision, items, folders: nextFolders })
    store(next)
    go(destination)
    show(undefined)
    say(message)
  }
  async function add(entries: Promise<FileEntry[]>) {
    if (busy) return
    report('')
    say('')
    reject([])
    cancelled.current = false
    wait('이미지 확인 중…')
    try {
      const { accepted, skipped } = planFiles(data, folder, await entries)
      const added: GalleryItem[] = []
      for (const [index, { path, file }] of accepted.entries()) {
        if (cancelled.current) break
        wait('업로드 중 ' + (index + 1) + ' / ' + accepted.length)
        try {
          added.push({ id: crypto.randomUUID(), path, url: await upload(file) })
        } catch (e) {
          skipped.push(path + ' · ' + errorText(e))
        }
      }
      if (added.length) {
        const parents = withParents(
          folders,
          added.map((i) => i.path),
        )
        await save(
          [...data.items, ...added],
          parents,
          folder,
          (cancelled.current ? '중단했습니다. ' : '') + added.length + '장을 추가했습니다.',
        )
      } else if (!skipped.length) say('추가할 이미지가 없습니다.')
      reject(skipped)
    } catch (e) {
      report(errorText(e))
    } finally {
      wait('')
    }
  }
  function uploadInput(input: HTMLInputElement) {
    const entries = fileEntries(Array.from(input.files ?? []))
    input.value = ''
    if (entries.length) void add(Promise.resolve(entries))
  }
  function dropped(e: DragEvent) {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    highlight(false)
    dragging.current = 0
    if (!busy && !overlay) void add(droppedFiles(e.dataTransfer))
  }
  function inspect(item: GalleryItem) {
    if (pick) {
      output(imageMarkdown(item.path))
      return
    }
    if (selection.size > 1) return toggle(item.id)
    select(new Set([item.id]))
    open('detail')
  }
  function modalClose() {
    if (busy) return
    if (overlay === 'detail') select(new Set())
    show(undefined)
    report('')
    say('')
  }
  const template = templates.has(sample) ? sample : ([...templates][0] ?? '')
  const templateBindings = overlay === 'template' ? resolveAssets(template, data.items).assets : []
  const feedback = (
    <>
      {failure && (
        <div className="error" role="alert">
          {failure}
        </div>
      )}
      {notice && (
        <small role="status" className="gal-note">
          <Check size={14} />
          {notice}
        </small>
      )}
    </>
  )
  return (
    <section
      className={'gal' + (pick ? ' gal-pick' : '')}
      aria-label={pick ? '이미지 선택' : '전역 이미지'}
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.stopPropagation()
          dragging.current++
          highlight(true)
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      onDragLeave={() => {
        if (--dragging.current <= 0) {
          dragging.current = 0
          highlight(false)
        }
      }}
      onDrop={dropped}
    >
      {drop && (
        <div className="gal-drop">
          <ImagePlus size={36} />
          <b>{folder || '최상위 폴더'}에 업로드</b>
        </div>
      )}
      {!pick && (
        <FolderRail
          folder={folder}
          folders={folders}
          items={data.items}
          disabled={!!busy}
          go={go}
          create={() => open('create')}
        />
      )}
      <div className="gal-body" inert={!!busy}>
        <input
          type="file"
          hidden
          multiple
          accept={imageTypes}
          ref={files}
          aria-label="이미지 파일 선택"
          onChange={(e) => uploadInput(e.currentTarget)}
        />
        <input
          type="file"
          hidden
          multiple
          webkitdirectory=""
          ref={directories}
          aria-label="이미지 폴더 선택"
          onChange={(e) => uploadInput(e.currentTarget)}
        />
        <div className="gal-bar">
          <div className="gal-crumbs">
            {folder && (
              <button
                type="button"
                className="icon"
                title="상위 폴더"
                aria-label="상위 폴더"
                onClick={() => go(parent(folder))}
              >
                <ArrowLeft size={17} />
              </button>
            )}
            <button type="button" onClick={() => go('')}>
              전체 이미지
            </button>
            {parts.map((part, index) => (
              <span key={index}>
                <ChevronRight size={14} />
                <button type="button" title={part} onClick={() => go(parts.slice(0, index + 1).join('/'))}>
                  {part}
                </button>
              </span>
            ))}
          </div>
          <div className="gal-tools">
            {folder && (
              <button
                type="button"
                className="icon"
                title="폴더 URL 복사"
                aria-label="폴더 URL 복사"
                onClick={() => copy(imageURL(folder) + '/')}
              >
                <Copy size={16} />
              </button>
            )}
            {folder && !pick && (
              <>
                <button
                  type="button"
                  className="icon"
                  title={titles.folder}
                  aria-label={titles.folder}
                  onClick={() => open('folder')}
                >
                  <Pencil size={16} />
                </button>
                <button
                  type="button"
                  className="icon"
                  title={titles.removeFolder}
                  aria-label={titles.removeFolder}
                  onClick={() => open('removeFolder')}
                >
                  <Trash2 size={16} />
                </button>
              </>
            )}
            <button type="button" className="icon" title="새로고침" aria-label="새로고침" onClick={refresh}>
              <RefreshCw size={16} />
            </button>
          </div>
        </div>
        <div className="gal-bar gal-controls">
          <label className="search">
            <Search size={16} />
            <input
              type="search"
              placeholder="파일명, 폴더 검색"
              aria-label="이미지 검색"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                jump(0)
                select(new Set())
              }}
            />
          </label>
          <div className="gal-tools">
            <button type="button" className="secondary gal-create" onClick={() => open('create')}>
              <FolderPlus size={16} />새 폴더
            </button>
            <button type="button" className="secondary" onClick={() => directories.current?.click()}>
              <FolderUp size={16} />
              폴더 업로드
            </button>
            <button type="button" className="primary" onClick={() => files.current?.click()}>
              <ImagePlus size={16} />
              파일 업로드
            </button>
          </div>
        </div>
        {!overlay && feedback}
        {!!skipped.length && (
          <details className="gal-skipped">
            <summary>건너뛴 파일 {skipped.length}개 · 이유 확인</summary>
            {skipped.map((line, index) => (
              <p key={index}>{line}</p>
            ))}
          </details>
        )}
        <div className="gal-bar gal-selection">
          {!pick && !!listed.length && (
            <button
              type="button"
              aria-pressed={selected.length === listed.length}
              onClick={() =>
                select(selected.length === listed.length ? new Set() : new Set(listed.map((i) => i.id)))
              }
            >
              <SquareCheck size={16} />
              {selected.length === listed.length ? '전체 해제' : '전체 선택'}
            </button>
          )}
          {selected.length ? (
            <>
              <button type="button" className="gal-count" onClick={() => select(new Set())}>
                {selected.length}장 선택 <X size={14} />
              </button>
              <div className="gal-tools">
                <button type="button" onClick={() => open('move')}>
                  <FolderInput size={15} />
                  이동
                </button>
                <button type="button" onClick={() => open(selected.length === 1 ? 'rename' : 'batch')}>
                  <Pencil size={15} />
                  {selected.length === 1 ? '파일명 변경' : '일괄 변경'}
                </button>
                <button type="button" onClick={() => open('remove')}>
                  <Trash2 size={15} />
                  삭제
                </button>
              </div>
            </>
          ) : (
            <>
              <small>
                {term ? '검색 결과' : '하위 폴더 포함'} {listed.length.toLocaleString()}장
              </small>
              {!!template && folder && (
                <button type="button" onClick={() => open('template')}>
                  <Clipboard size={15} />
                  {pick ? '폴더 양식 삽입' : '폴더 양식 복사'}
                </button>
              )}
            </>
          )}
        </div>
        <div className="gal-scroll" ref={scroller}>
          {!!subfolders.length && (
            <div className="gal-folders">
              {subfolders.map((dir) => (
                <button key={dir} type="button" title={dir} onClick={() => go(dir)}>
                  <Folder size={17} />
                  <span>{fileName(dir)}</span>
                  <ChevronRight size={14} />
                </button>
              ))}
            </div>
          )}
          {!listed.length && !subfolders.length ? (
            <div className="gal-empty">
              <span>
                <Images size={34} />
              </span>
              <h3>{term ? '검색 결과가 없습니다.' : '이미지나 폴더를 여기로 끌어 놓으세요.'}</h3>
              <small>
                {term
                  ? '다른 검색어나 상위 폴더에서 찾아보세요.'
                  : '파일명과 폴더 구조를 그대로 유지합니다. JPG, PNG, GIF, WebP, AVIF · 각 10MB 이하'}
              </small>
              {term && (
                <button type="button" className="secondary" onClick={() => search('')}>
                  검색 해제
                </button>
              )}
            </div>
          ) : (
            <div className="gal-grid">
              {listed.slice(activePage * pageSize, (activePage + 1) * pageSize).map((item) => (
                <div key={item.id} className="gal-tile" data-selected={selection.has(item.id)}>
                  <button
                    type="button"
                    className="gal-file"
                    title={item.path}
                    aria-label={item.path + (pick ? ' 삽입' : ' 정보')}
                    onClick={() => inspect(item)}
                  >
                    <img loading="lazy" alt="" src={item.url} draggable={false} />
                    <b>{fileName(item.path)}</b>
                    <small>{parent(item.path) || '최상위'}</small>
                  </button>
                  {!pick && (
                    <>
                      <input
                        type="checkbox"
                        checked={selection.has(item.id)}
                        onChange={() => toggle(item.id)}
                        aria-label={item.path + ' 선택'}
                      />
                      <button
                        type="button"
                        className="gal-copy"
                        title="마크다운 복사"
                        aria-label={item.path + ' 마크다운 복사'}
                        onClick={() => copy(imageMarkdown(item.path))}
                      >
                        <Copy size={15} />
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="gal-bar gal-foot">
          <small>
            {pick
              ? '이미지를 선택하면 커서 위치에 마크다운이 들어갑니다.'
              : '이미지를 눌러 경로와 사용처를 확인하세요.'}
          </small>
          {listed.length > pageSize && (
            <div className="gal-tools">
              <button type="button" disabled={!activePage} onClick={() => jump(activePage - 1)}>
                이전
              </button>
              <small>
                {activePage + 1} / {Math.ceil(listed.length / pageSize)}
              </small>
              <button
                type="button"
                disabled={(activePage + 1) * pageSize >= listed.length}
                onClick={() => jump(activePage + 1)}
              >
                다음
              </button>
            </div>
          )}
        </div>
      </div>
      {busy && !overlay && (
        <div className="gal-progress" role="status">
          {busy}
          {busy.startsWith('업로드') && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                cancelled.current = true
              }}
            >
              여기까지 저장
            </button>
          )}
        </div>
      )}
      {overlay &&
        createPortal(
          <Modal title={titles[overlay]} close={modalClose} width={520}>
            <div className="gal-modal stack">
              {overlay === 'template' ? (
                <>
                  <label className="field">
                    경로 양식
                    <select value={template} onChange={(e) => changeSample(e.target.value)}>
                      {[...templates].map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                  <code>{template}</code>
                  <small>
                    이 양식에 맞는 이미지 {templateBindings.length}장입니다. 프롬프트에 코드별 의미를 함께
                    적어 주세요.
                  </small>
                  <button
                    type="button"
                    className="primary"
                    disabled={!templateBindings.length}
                    onClick={() => output(template)}
                  >
                    {pick ? '양식 삽입' : '마크다운 복사'}
                  </button>
                </>
              ) : overlay === 'detail' ? (
                current && (
                  <>
                    <img className="gal-preview" src={current.url} alt={fileName(current.path)} />
                    <div className="field">
                      <b>{current.path}</b>
                      <code>{imageMarkdown(current.path)}</code>
                      <small>URL은 실행 중인 이 앱에서만 열립니다. 마크다운은 포트가 바뀌어도 쓸 수 있습니다.</small>
                    </div>
                    <div className="gal-tools">
                      <button
                        className="secondary"
                        type="button"
                        onClick={() => copy(imageURL(current.path))}
                      >
                        <Copy size={15} />
                        URL 복사
                      </button>
                      <button
                        className="primary"
                        type="button"
                        onClick={() => copy(imageMarkdown(current.path))}
                      >
                        <Clipboard size={15} />
                        마크다운 복사
                      </button>
                    </div>
                    <Usage items={selected} data={data} />
                    <div className="gal-tools">
                      <button type="button" onClick={() => open('rename')}>
                        <Pencil size={15} />
                        파일명 변경
                      </button>
                      <button type="button" onClick={() => open('move')}>
                        <FolderInput size={15} />
                        이동
                      </button>
                      <button type="button" onClick={() => open('replace')}>
                        <RefreshCw size={15} />
                        교체
                      </button>
                      <button type="button" onClick={() => open('remove')}>
                        <Trash2 size={15} />
                        삭제
                      </button>
                    </div>
                  </>
                )
              ) : (
                <ChangeForm
                  action={overlay}
                  data={data}
                  selected={selected}
                  folder={folder}
                  folders={folders}
                  busy={busy}
                  wait={wait}
                  report={report}
                  save={save}
                  close={modalClose}
                />
              )}
              {feedback}
            </div>
          </Modal>,
          document.body,
        )}
    </section>
  )
}

function Usage({ items, data }: { items: GalleryItem[]; data: Gallery }) {
  const usage = [...new Set(items.flatMap((i) => data.usage[i.id] ?? []))]
  return (
    <div className="gal-usage">
      <b>사용처 · {usage.length}</b>
      {usage.length ? (
        <div>
          {usage.map((name) => (
            <small key={name}>{name}</small>
          ))}
        </div>
      ) : (
        <small>연결한 곳이 없습니다.</small>
      )}
    </div>
  )
}

type EditProps = {
  action: Change
  data: Gallery
  selected: GalleryItem[]
  folder: string
  folders: string[]
  busy: string
  wait: (value: string) => void
  report: (value: string) => void
  save: (items: GalleryItem[], folders: string[], destination: string, message: string) => Promise<void>
  close: () => void
}

function ChangeForm({ action, data, selected, folder, folders, busy, wait, report, save, close }: EditProps) {
  const single = selected[0]
  const deleting = action === 'remove' || action === 'removeFolder'
  const movingFolder = action === 'folder'
  const folderEdit = action === 'create' || movingFolder
  const affected =
    action === 'create'
      ? []
      : movingFolder || action === 'removeFolder'
        ? data.items.filter((i) => under(i.path, folder))
        : selected
  const [value, setValue] = useState(() =>
    movingFolder
      ? folder
      : action === 'rename'
        ? fileName(single.path)
        : action === 'create' && folder
          ? folder + '/'
          : '',
  )
  const [start, number] = useState('1')
  const [file, chooseFile] = useState<File>()
  function name(item: GalleryItem, index: number) {
    const ext = item.path.slice(item.path.lastIndexOf('.'))
    return value + String(Number(start) + index).padStart(start.length, '0') + ext
  }
  async function commit() {
    if (busy) return
    report('')
    try {
      if (folderEdit) {
        const reason = pathIssue(value)
        if (reason) throw Error(reason)
        if (movingFolder && under(galleryKey(value), galleryKey(folder)))
          throw Error('하위 폴더 안으로 이동할 수 없습니다.')
        if (value === folder) throw Error('새 경로를 입력하세요.')
        if (folders.some((dir) => galleryKey(dir) === galleryKey(value) && (!movingFolder || dir !== folder)))
          throw Error('같은 경로에 폴더가 있습니다.')
        function remap(path: string) {
          return movingFolder && (path === folder || under(path, folder))
            ? value + path.slice(folder.length)
            : path
        }
        const targets = folders.map(remap)
        if (!movingFolder) targets.push(value)
        await save(
          data.items.map((i) => ({ ...i, path: remap(i.path) })),
          withParents(targets, [value]),
          value,
          '폴더를 저장했습니다.',
        )
        return
      }
      if (deleting) {
        const removed = new Set(affected.map((i) => i.id))
        const removeDir = action === 'removeFolder'
        await save(
          data.items.filter((i) => !removed.has(i.id)),
          removeDir ? folders.filter((dir) => dir !== folder && !under(dir, folder)) : folders,
          removeDir ? parent(folder) : folder,
          removeDir ? '폴더를 삭제했습니다.' : removed.size + '장을 삭제했습니다.',
        )
        return
      }
      if (action === 'replace') {
        if (!file) throw Error('교체할 이미지를 선택하세요.')
        wait('이미지 교체 중…')
        const url = await upload(file)
        await save(
          data.items.map((i) => (i.id === single.id ? { ...i, url } : i)),
          folders,
          folder,
          '파일명과 경로를 유지하고 이미지를 교체했습니다.',
        )
        return
      }
      if (action === 'rename' && (!imageFile.test(value) || value.includes('/')))
        throw Error('파일명과 이미지 확장자를 함께 입력하세요.')
      if (action === 'batch' && (!/^\d{1,8}$/.test(start) || value.includes('/')))
        throw Error('파일명 앞부분과 8자리 이내의 시작 번호를 확인하세요.')
      const paths = new Map(
        affected.map((item, index) => [
          item.id,
          action === 'move'
            ? join(value, fileName(item.path))
            : join(parent(item.path), action === 'rename' ? value : name(item, index)),
        ]),
      )
      const next = data.items.map((i) => (paths.has(i.id) ? { ...i, path: paths.get(i.id)! } : i))
      await save(
        next,
        folders,
        action === 'move' ? value : folder,
        affected.length + '장의 경로를 변경했습니다.',
      )
    } catch (e) {
      report(errorText(e))
    } finally {
      wait('')
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        e.stopPropagation()
        void commit()
      }}
    >
      {folderEdit && (
        <label className="field">
          폴더 경로
          <input
            autoFocus
            disabled={!!busy}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="캐릭터/이슬/평상복"
            maxLength={512}
          />
          <small>
            최상위부터 입력하고 폴더 사이에 /를 넣으세요.
            {movingFolder && ' 하위 폴더와 파일도 함께 이동합니다.'}
          </small>
        </label>
      )}
      {action === 'move' && (
        <label className="field">
          선택한 {affected.length}장의 이동 위치
          <select value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">최상위</option>
            {folders.map((dir) => (
              <option key={dir}>{dir}</option>
            ))}
          </select>
        </label>
      )}
      {action === 'rename' && (
        <label className="field">
          새 파일명
          <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} maxLength={160} />
        </label>
      )}
      {action === 'batch' && (
        <>
          <div className="fields">
            <label className="field">
              파일명 앞부분
              <input
                autoFocus
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="선택 사항"
                maxLength={150}
              />
            </label>
            <label className="field">
              시작 번호
              <input
                value={start}
                inputMode="numeric"
                onChange={(e) => number(e.target.value)}
                maxLength={8}
              />
            </label>
          </div>
          <small>
            목록 순서로 {affected.length}장에 번호를 붙입니다. 001을 입력하면 세 자리부터 시작합니다.
          </small>
          <div className="gal-sample">
            {affected.slice(0, 4).map((i, k) => (
              <small key={i.id}>
                {fileName(i.path)} → {name(i, k)}
              </small>
            ))}
          </div>
        </>
      )}
      {action === 'replace' && (
        <label className="field">
          {single.path}
          <input type="file" accept={imageTypes} onChange={(e) => chooseFile(e.target.files?.[0])} />
          <small>새 파일도 지금의 경로와 파일명을 사용합니다.</small>
        </label>
      )}
      {deleting && (
        <p>
          {action === 'removeFolder'
            ? '‘' + folder + '’ 폴더와 그 안의 모든 하위 폴더 및 이미지 ' + affected.length + '장을'
            : '이미지 ' + affected.length + '장을'}{' '}
          전역 목록에서 삭제할까요?
        </p>
      )}
      {!!affected.length && (
        <>
          <Usage items={affected} data={data} />
          <small>
            기존에 연결한 이미지와 이전 대화는 유지됩니다. 경로가 바뀌면 마크다운에서 직접 수정해 주세요.
          </small>
        </>
      )}
      <div className="actions">
        <button type="button" className="secondary" disabled={!!busy} onClick={close}>
          취소
        </button>
        <button type="submit" className="primary" disabled={!!busy || (action === 'replace' && !file)}>
          {busy ||
            (deleting
              ? '삭제'
              : action === 'move'
                ? '이동'
                : action === 'replace'
                  ? '교체'
                  : action === 'create'
                    ? '만들기'
                    : '변경')}
        </button>
      </div>
    </form>
  )
}
