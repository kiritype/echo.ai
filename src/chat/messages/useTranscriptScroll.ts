import { useEffect, useLayoutEffect, useRef, useState, type UIEvent } from 'react'
import { pairAt } from '../../../shared/chat/conversationPair.ts'
import {
  after,
  before,
  latest,
  pageMessages,
  type MessageRange,
} from '../../../shared/chat/transcriptPage.ts'
import { errorText } from '../../shared/api/api.ts'
import { captureLine, restoreLine, returnToEdit, type EditLocation } from './readingPosition.ts'
import type { useTranscriptData } from './useTranscriptData.ts'
import { scrollHeader, visibleHeader } from './mobileHeader.ts'
import { messageRange } from './messageLink.ts'

export function useTranscriptScroll(
  { room, loadPage }: ReturnType<typeof useTranscriptData>,
  editing: boolean,
  draft?: { content: string; summary: boolean },
  remote = false,
  initialMessage?: number,
) {
  const { messages } = room
  const count = messages.length
  const opening = messages[0]?.role === 'assistant'
  const recent = latest(count, opening, messages.at(-1)?.role === 'user')
  const [view, setView] = useState<MessageRange | undefined>(() =>
    initialMessage === undefined || initialMessage >= recent.start
      ? undefined
      : messageRange(room, initialMessage),
  )
  const bounds = view && view.end <= count && (!room.partial || room.messageIds?.[view.start]) ? view : recent
  const { start, end } = bounds
  const atLatest = end === count
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const pending = useRef<AbortController | undefined>(undefined)
  const anchor = useRef<ReturnType<typeof captureLine>>(undefined)
  const paused = useRef(false)
  const editLocation = useRef<EditLocation | undefined>(undefined)
  const [destination, arrive] = useState<{ target: 'first' | 'last' | number; focus?: boolean }>()
  const [canGoUp, showUp] = useState(start > 0)
  const [jump, setJump] = useState<{ index: number } | undefined>(() =>
    initialMessage === undefined ? undefined : { index: initialMessage },
  )
  const jumpPair = jump && pairAt(room, jump.index)
  const [search, setSearch] = useState<'find' | 'list' | 'once'>()
  const [match, setMatch] = useState<number>()
  const [away, showArrow] = useState(false)
  // New rooms should open at the beginning of the first scene, even after its images load.
  const bottom = useRef(initialMessage === undefined && messages.length > 1)
  const lastScroll = useRef(0)
  const log = useRef<HTMLDivElement>(null)
  const inset = useRef(0)
  const header = useRef(visibleHeader)
  const [headersHidden, setHeadersHidden] = useState(false)

  function updateHeader(next: typeof visibleHeader) {
    if (header.current.hidden !== next.hidden) setHeadersHidden(next.hidden)
    header.current = next
  }

  function remember(el: HTMLElement) {
    lastScroll.current = el.scrollTop
    anchor.current = bottom.current ? undefined : captureLine(el)
    showArrow(!atLatest || el.scrollHeight - el.clientHeight - el.scrollTop > 95)
    showUp(start > 0 || el.scrollTop > 95)
  }

  function cancelPage() {
    pending.current?.abort()
    pending.current = undefined
    setLoading(false)
    setLoadError('')
  }

  async function navigate(page: MessageRange, next: MessageRange, target?: 'first' | number, focus = false) {
    cancelPage()
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    try {
      await loadPage(page, controller.signal)
      if (controller.signal.aborted) return
      if (log.current) anchor.current = captureLine(log.current)
      bottom.current = false
      setView(next)
      if (target !== undefined) arrive({ target, focus })
    } catch (e) {
      if (!controller.signal.aborted) setLoadError(errorText(e))
    } finally {
      if (!controller.signal.aborted) {
        pending.current = undefined
        setLoading(false)
      }
    }
  }

  function first() {
    const page = after(0, count, opening)
    void navigate(page, page, 'first')
  }
  function scroll() {
    cancelPage()
    updateHeader(visibleHeader)
    bottom.current = true
    setView(undefined)
    arrive({ target: 'last' })
  }
  function extend(earlier: boolean) {
    if (pending.current || editing) return
    const page = earlier ? before(start, opening) : after(end, count, opening)
    if (page.start === page.end) return
    // Keep at most three pages mounted. Remove only from the opposite edge.
    const next = { start: Math.min(page.start, start), end: Math.max(page.end, end) }
    if (next.end - next.start > pageMessages * 3 + Number(opening)) {
      if (earlier) next.end = after(next.start, count, opening).end + pageMessages * 2
      else next.start = before(before(before(next.end, opening).start, opening).start, opening).start
    }
    void navigate(page, next)
  }
  function locate(index: number, focus: boolean) {
    if (index >= start && index < end) {
      cancelPage()
      bottom.current = false
      arrive({ target: index, focus })
      return
    }
    const page = messageRange(room, index)
    void navigate(page, page, index, focus)
  }

  useLayoutEffect(() => {
    cancelPage()
    return () => pending.current?.abort()
  }, [room.updated, editing])
  useLayoutEffect(() => {
    const el = log.current!
    if (editing) {
      if (!paused.current && !anchor.current) anchor.current = captureLine(el)
      paused.current = true
      return
    }
    if (paused.current) {
      paused.current = false
      const location = editLocation.current
      if (location) {
        returnToEdit(el, location)
        editLocation.current = undefined
        if (el.scrollHeight - el.scrollTop - el.clientHeight > 95) bottom.current = false
      } else if (!bottom.current) restoreLine(el, anchor.current)
    } else if (destination) {
      const { target, focus } = destination
      if (target === 'first') {
        updateHeader(visibleHeader)
        el.scrollTop = 0
      } else if (target === 'last') el.scrollTop = el.scrollHeight
      else {
        const article = el.querySelector<HTMLElement>('#turn-' + target)
        if (focus) article?.focus({ preventScroll: true })
        article?.scrollIntoView({ block: 'center' })
      }
      arrive(undefined)
    } else if (bottom.current) el.scrollTop = el.scrollHeight
    else restoreLine(el, anchor.current)
    remember(el)
  }, [draft?.content, draft?.summary, count, view, destination, editing])
  useEffect(() => {
    const el = log.current!
    const observer = new ResizeObserver(() => {
      if (paused.current) return
      if (bottom.current) el.scrollTop = el.scrollHeight
      else if (Math.abs(lastScroll.current - el.scrollTop) < 1) restoreLine(el, anchor.current)
      remember(el)
      if (remote) {
        // Only the phone layout reserves space under the sliding headers.
        const padding = parseFloat(getComputedStyle(el).paddingTop)
        if (padding !== inset.current || el.scrollTop < padding) updateHeader(visibleHeader)
        inset.current = padding
      }
    })
    observer.observe(el.firstElementChild!)
    observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [remote, start, atLatest])
  useEffect(() => {
    if (!headersHidden) return
    function reveal(event: KeyboardEvent) {
      if (event.key === 'Tab' || event.key === 'Escape') updateHeader(visibleHeader)
    }
    window.addEventListener('keydown', reveal)
    return () => window.removeEventListener('keydown', reveal)
  }, [headersHidden])
  useEffect(() => {
    if (!search || match === undefined) return
    locate(match, false)
  }, [search, match])
  useEffect(() => {
    if (!jump) return
    locate(jump.index, true)
    const timer = window.setTimeout(() => setJump(undefined), 3500)
    return () => window.clearTimeout(timer)
  }, [jump])

  function onScroll(e: UIEvent<HTMLDivElement>) {
    const el = e.currentTarget
    if (paused.current || Math.abs(el.scrollTop - lastScroll.current) < 1) return
    // Ignore elastic overscroll at both edges on touch devices.
    const end = el.scrollHeight - el.clientHeight
    const top = Math.max(0, Math.min(el.scrollTop, end))
    const nearEnd = atLatest && end - top < 95
    const delta = top - lastScroll.current
    if (inset.current && !search) {
      // Tabbing to an offscreen action can also scroll its message into view.
      if (document.activeElement?.matches('button:focus-visible')) updateHeader(visibleHeader)
      else updateHeader(scrollHeader(header.current, top, top - lastScroll.current, inset.current))
    }
    // Even in a first scene, scrolling back up cancels an explicit "latest" jump.
    if (top < lastScroll.current && !nearEnd) bottom.current = false
    else if (nearEnd && (draft || messages.length > 1)) bottom.current = true
    remember(el)
    if (loadError) return
    if (delta < 0 && start && top < 240) extend(true)
    else if (delta > 0 && !atLatest && end - top < 240) extend(false)
  }

  return {
    search,
    setSearch,
    setMatch,
    setJump,
    highlight: { search, match, jump, jumpPair, start, end: atLatest ? undefined : end },
    canGoUp,
    first,
    atLatest,
    extend,
    loading,
    loadError,
    editLocation,
    log,
    bottom,
    away,
    headersHidden: headersHidden && !search,
    scroll,
    onScroll,
  }
}
