import { t } from '../../i18n/index.ts'
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderOpen, FolderPlus, Images } from 'lucide-react'
import type { GalleryItem } from '../../../shared/works/gallery.ts'
import { fileName, parent, under } from './galleryPaths.ts'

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

export function FolderRail({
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
                aria-label={
                  hidden
                    ? t('asset.folder.expand', fileName(path))
                    : t('asset.folder.collapse', fileName(path))
                }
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
    <nav className="gal-rail" aria-label={t('asset.folder.title')} inert={disabled}>
      <div className="row">
        <h2>{t('common.image')}</h2>
        <span className="spacer" />
        <button
          type="button"
          className="icon"
          title={t('asset.folder.create')}
          aria-label={t('asset.folder.create')}
          onClick={create}
        >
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
        {t('asset.gallery.all')}
        <small>{items.length}</small>
      </button>
      <div className="gal-tree">{render('', 0)}</div>
      <small>{t('asset.gallery.copyHint')}</small>
    </nav>
  )
}
