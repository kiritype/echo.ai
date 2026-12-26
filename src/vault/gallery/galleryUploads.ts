import { t, localizeMessage } from '../../i18n/index.ts'
import { galleryKey, imageFile, pathIssue, type Gallery } from '../../../shared/works/gallery.ts'
import { uploadType } from '../../shared/api/files.ts'
import { join } from './galleryPaths.ts'

export type FileEntry = { file: File; path: string }

// Read each directory until the browser returns an empty batch, including folders with 100+ files.
export async function droppedFiles(data: DataTransfer): Promise<FileEntry[]> {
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

export const fileEntries = (files: File[]) =>
  files.map((file) => ({ file, path: file.webkitRelativePath || file.name }))

// The displayed filename is an application path. File uploads always go through Echo's media API.
export function planFiles(gallery: Gallery, folder: string, files: FileEntry[]) {
  const folders = new Map(gallery.folders.map((path) => [galleryKey(path), path]))
  const used = new Set(gallery.items.map((item) => galleryKey(item.path)))
  const accepted: FileEntry[] = []
  const skipped: string[] = []
  for (const { file, path } of files) {
    const reason =
      localizeMessage(pathIssue(join(folder, path))) ||
      (!imageFile.test(path) || !uploadType(file)
        ? t('asset.upload.unsupportedType')
        : !file.size || file.size > 10 * 1024 * 1024
          ? t('asset.upload.invalidSize')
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
      skipped.push(t('asset.upload.duplicatePath', path))
      continue
    }
    used.add(key)
    accepted.push({ file, path: full })
  }
  if (accepted.length + gallery.items.length > 20000 || folders.size > 20000)
    throw Error(t('asset.upload.capacityExceeded'))
  return { accepted, skipped }
}
