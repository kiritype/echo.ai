import { locale } from '../../i18n/index.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { galleryKey, type Gallery } from '../../../shared/works/gallery.ts'
import { folderTemplates, under } from './galleryPaths.ts'

export const pageSize = 60

export type GalleryListing = ReturnType<typeof useGalleryListing>

export function useGalleryListing(gallery: Gallery | undefined, folder: string) {
  const language = locale()
  const collator = useMemo(() => new Intl.Collator(language, { numeric: true }), [language])
  const [query, search] = useState('')
  const [selection, select] = useState(new Set<string>())
  const [page, jump] = useState(0)
  const [sample, changeSample] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const sorted = useMemo(
    () => gallery?.items.slice().sort((a, b) => collator.compare(a.path, b.path)) ?? [],
    [gallery, collator],
  )
  const folders = useMemo(() => gallery?.folders.slice().sort(collator.compare) ?? [], [gallery, collator])
  const term = galleryKey(query.trim())
  const imagesHere = useMemo(() => sorted.filter((i) => under(i.path, folder)), [sorted, folder])
  const templates = useMemo(() => folderTemplates(folder, imagesHere), [folder, imagesHere])
  const listed = useMemo(
    () => (term ? imagesHere.filter((i) => galleryKey(i.path).includes(term)) : imagesHere),
    [imagesHere, term],
  )
  const selected = useMemo(() => listed.filter((i) => selection.has(i.id)), [listed, selection])
  const activePage = Math.min(page, Math.max(0, Math.ceil(listed.length / pageSize) - 1))
  useEffect(() => {
    scroller.current?.scrollTo(0, 0)
  }, [folder, term, activePage])
  const template = templates.has(sample) ? sample : ([...templates][0] ?? '')

  function toggle(id: string) {
    const next = new Set(selection)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    select(next)
  }

  return {
    query,
    search,
    selection,
    select,
    toggle,
    jump,
    activePage,
    scroller,
    term,
    folders,
    listed,
    selected,
    templates,
    template,
    changeSample,
  }
}
