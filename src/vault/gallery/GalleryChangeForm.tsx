import { useState } from 'react'
import {
  galleryKey,
  imageFile,
  pathIssue,
  type Gallery,
  type GalleryItem,
} from '../../../shared/works/gallery.ts'
import { errorText } from '../../shared/api/api.ts'
import { upload } from '../../shared/api/files.ts'
import { fileName, join, parent, under, withParents } from './galleryPaths.ts'
import { imageTypes } from './galleryUploads.ts'
import { Usage, type Change } from './GalleryDetails.tsx'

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

export function ChangeForm({
  action,
  data,
  selected,
  folder,
  folders,
  busy,
  wait,
  report,
  save,
  close,
}: EditProps) {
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
