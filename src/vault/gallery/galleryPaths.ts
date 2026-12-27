import { t, localizeMessage } from '../../i18n/index.ts'
import {
  assetPath,
  galleryKey,
  imageMarkdown,
  pathIssue,
  type GalleryItem,
} from '../../../shared/works/gallery.ts'

export const join = (folder: string, name: string) => (folder ? folder + '/' + name : name)
export const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const under = (path: string, folder: string) => !folder || path.startsWith(folder + '/')
export const imageURL = (path: string) => window.location.origin + assetPath(path)

export function folderTemplates(folder: string, images: GalleryItem[]) {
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

export function withParents(existing: string[], paths: string[]) {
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

export function validate(folders: string[], items: GalleryItem[]) {
  const used = new Set<string>()
  for (const path of [...folders, ...items.map((i) => i.path)]) {
    const problem = pathIssue(path)
    if (problem) throw Error(localizeMessage(problem))
    const key = galleryKey(path)
    if (used.has(key)) throw Error(t('error.media.pathInUse', path))
    used.add(key)
  }
}
