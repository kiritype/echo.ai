import { useEffect, useLayoutEffect, useRef, useState, type UIEvent } from 'react'
import type { Room } from '../../../shared/types.ts'
import { pairAt } from '../../../shared/chat/conversationPair.ts'
import { scrollHeader, visibleHeader } from './mobileHeader.ts'

export function useTranscriptScroll(
  room: Room,
  draft?: { content: string; summary: boolean },
  remote = false,
) {
  const { messages } = room
  const [jump, setJump] = useState<{ index: number }>()
  const jumpPair = jump && pairAt(room, jump.index)
  const [search, setSearch] = useState<'find' | 'list' | 'once'>()
  const [match, setMatch] = useState<number>()
  const [away, showArrow] = useState(false)
  // New rooms should open at the beginning of the first scene, even after its images load.
  const bottom = useRef(messages.length > 1)
  const lastScroll = useRef(0)
  const log = useRef<HTMLDivElement>(null)
  const inset = useRef(0)
  const header = useRef(visibleHeader)
  const [headersHidden, setHeadersHidden] = useState(false)

  function updateHeader(next: typeof visibleHeader) {
    if (header.current.hidden !== next.hidden) setHeadersHidden(next.hidden)
    header.current = next
  }

  function scroll() {
    const el = log.current
    if (el) {
      el.scrollTop = el.scrollHeight
      lastScroll.current = el.scrollTop
      bottom.current = true
      showArrow(false)
    }
  }
  useLayoutEffect(() => {
    if (bottom.current) scroll()
  }, [draft?.content, draft?.summary, messages.length])
  useEffect(() => {
    const el = log.current!
    const observer = new ResizeObserver(() => {
      if (bottom.current) scroll()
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
  }, [remote])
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
    bottom.current = false
    document.getElementById('turn-' + match)?.scrollIntoView({ block: 'center' })
  }, [search, match])
  useEffect(() => {
    if (!jump) return
    const frame = requestAnimationFrame(() => {
      const target = log.current?.querySelector<HTMLElement>('#turn-' + jump.index)
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'center' })
      if (log.current) lastScroll.current = log.current.scrollTop
    })
    const timer = window.setTimeout(() => setJump(undefined), 3500)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [jump])

  function onScroll(e: UIEvent<HTMLDivElement>) {
    const el = e.currentTarget
    // Ignore elastic overscroll at both edges on touch devices.
    const end = el.scrollHeight - el.clientHeight
    const top = Math.max(0, Math.min(el.scrollTop, end))
    const nearEnd = end - top < 95
    if (inset.current && !search) {
      // Tabbing to an offscreen action can also scroll its message into view.
      if (document.activeElement?.matches('button:focus-visible')) updateHeader(visibleHeader)
      else updateHeader(scrollHeader(header.current, top, top - lastScroll.current, inset.current))
    }
    // Even in a first scene, scrolling back up cancels an explicit "latest" jump.
    if (top < lastScroll.current && !nearEnd) bottom.current = false
    else if (nearEnd && (draft || messages.length > 1)) bottom.current = true
    lastScroll.current = top
    showArrow(!nearEnd)
  }

  return {
    search,
    setSearch,
    setMatch,
    setJump,
    highlight: { search, match, jump, jumpPair },
    log,
    bottom,
    away,
    headersHidden: headersHidden && !search,
    scroll,
    onScroll,
  }
}
