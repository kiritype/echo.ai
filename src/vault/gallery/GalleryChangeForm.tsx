import { t, localizeMessage } from '../../i18n/index.ts'
import { useState } from 'react'
import {
  galleryKey,
  imageFile,
  pathIssue,
  type Gallery,
  type GalleryItem,
} from '../../../shared/works/gallery.ts'
import { errorText } from '../../shared/api/api.ts'
import { imageAccept, upload } from '../../shared/api/files.ts'
import { fileName, join, parent, under, withParents } from './galleryPaths.ts'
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
        if (reason) throw Error(localizeMessage(reason))
        if (movingFolder && under(galleryKey(value), galleryKey(folder)))
          throw Error(t('asset.manage.nestedMove'))
        if (value === folder) throw Error(t('asset.manage.pathRequired'))
        if (folders.some((dir) => galleryKey(dir) === galleryKey(value) && (!movingFolder || dir !== folder)))
          throw Error(t('asset.manage.pathConflict'))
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
          t('vault.folder.saved'),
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
          removeDir ? t('asset.manage.folderDeleted') : t('asset.manage.deleted', removed.size),
        )
        return
      }
      if (action === 'replace') {
        if (!file) throw Error(t('asset.manage.chooseReplacement'))
        wait(t('asset.manage.replacing'))
        const url = await upload(file)
        await save(
          data.items.map((i) => (i.id === single.id ? { ...i, url } : i)),
          folders,
          folder,
          t('asset.manage.replaced'),
        )
        return
      }
      if (action === 'rename' && (!imageFile.test(value) || value.includes('/')))
        throw Error(t('asset.manage.invalidFilename'))
      if (action === 'batch' && (!/^\d{1,8}$/.test(start) || value.includes('/')))
        throw Error(t('asset.manage.invalidNumbering'))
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
        t('asset.manage.pathsChanged', affected.length),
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
          {t('asset.manage.folderPath')}
          <input
            autoFocus
            disabled={!!busy}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t('asset.manage.pathExample')}
            maxLength={512}
          />
          <small>
            {t('asset.manage.pathHint')}
            {movingFolder && ' ' + t('asset.manage.moveContents')}
          </small>
        </label>
      )}
      {action === 'move' && (
        <label className="field">
          {t('asset.manage.destination', affected.length)}
          <select value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">{t('asset.manage.root')}</option>
            {folders.map((dir) => (
              <option key={dir}>{dir}</option>
            ))}
          </select>
        </label>
      )}
      {action === 'rename' && (
        <label className="field">
          {t('asset.manage.newFilename')}
          <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} maxLength={160} />
        </label>
      )}
      {action === 'batch' && (
        <>
          <div className="fields">
            <label className="field">
              {t('asset.manage.prefix')}
              <input
                autoFocus
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={t('character.profile.optional')}
                maxLength={150}
              />
            </label>
            <label className="field">
              {t('asset.manage.firstNumber')}
              <input
                value={start}
                inputMode="numeric"
                onChange={(e) => number(e.target.value)}
                maxLength={8}
              />
            </label>
          </div>
          <small>{t('asset.manage.numberingHint', affected.length)}</small>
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
          <input type="file" accept={imageAccept} onChange={(e) => chooseFile(e.target.files?.[0])} />
          <small>{t('asset.manage.replaceHint')}</small>
        </label>
      )}
      {deleting && (
        <p>
          {action === 'removeFolder'
            ? t('asset.manage.confirmDeleteFolder', folder, affected.length)
            : t('asset.manage.confirmDeleteImages', affected.length)}
        </p>
      )}
      {!!affected.length && (
        <>
          <Usage items={affected} data={data} />
          <small>{t('asset.manage.linksPreserved')}</small>
        </>
      )}
      <div className="actions">
        <button type="button" className="secondary" disabled={!!busy} onClick={close}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="primary" disabled={!!busy || (action === 'replace' && !file)}>
          {busy ||
            (deleting
              ? t('common.delete')
              : action === 'move'
                ? t('editor.reorder.move')
                : action === 'replace'
                  ? t('editor.action.replace')
                  : action === 'create'
                    ? t('asset.manage.create')
                    : t('vault.action.change'))}
        </button>
      </div>
    </form>
  )
}
