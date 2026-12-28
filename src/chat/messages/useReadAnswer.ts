import { useEffect, type RefObject } from 'react'
import type { Room } from '../../../shared/types.ts'
import { request } from '../../shared/api/api.ts'

export const readChannel = 'echo-answer-read'

export function useReadAnswer(log: RefObject<HTMLElement | null>, room: Room, visible: boolean) {
  const { id, unreadVersion, count } = room
  const answerId = room.messageIds?.at(-1)
  const version = answerId && (room.answerVersions?.[answerId]?.id ?? answerId)
  useEffect(() => {
    const root = log.current
    const answer = root?.querySelector<HTMLElement>('#turn-' + (count - 1))
    if (!root || !answer || !visible || !unreadVersion || unreadVersion !== version) return
    let timer: number | undefined
    let active = true
    let saving = false
    function check() {
      window.clearTimeout(timer)
      if (!active || saving || document.hidden) return
      timer = window.setTimeout(() => {
        if (document.hidden || document.documentElement.dataset.curtain || !answer?.isConnected || !root)
          return
        const box = answer.getBoundingClientRect()
        const viewport = root.getBoundingClientRect()
        const top = Math.max(viewport.top, box.top, 0)
        const bottom = Math.min(viewport.bottom, box.bottom, window.innerHeight)
        if (bottom - top < Math.min(32, box.height)) return
        const middle = document.elementFromPoint(box.left + box.width / 2, (top + bottom) / 2)
        if (!answer.contains(middle)) return
        saving = true
        request<{ read: boolean }>(`rooms/${id}/read`, {
          version: unreadVersion,
        })
          .then(({ read }) => {
            if (read && typeof BroadcastChannel !== 'undefined') {
              // App owns a separate receiver in this tab as well as in the other open tabs.
              const channel = new BroadcastChannel(readChannel)
              channel.postMessage('refresh')
              channel.close()
            } else window.dispatchEvent(new Event('echo-refresh-library'))
          })
          .catch(() => {
            saving = false
          })
      }, 250)
    }
    const observer = new IntersectionObserver(check, { root })
    observer.observe(answer)
    root.addEventListener('scroll', check)
    document.addEventListener('visibilitychange', check)
    document.addEventListener('toggle', check, true)
    document.addEventListener('close', check, true)
    window.addEventListener('focus', check)
    const curtain = new MutationObserver(check)
    curtain.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-curtain'],
    })
    return () => {
      active = false
      window.clearTimeout(timer)
      observer.disconnect()
      curtain.disconnect()
      root.removeEventListener('scroll', check)
      document.removeEventListener('visibilitychange', check)
      document.removeEventListener('toggle', check, true)
      document.removeEventListener('close', check, true)
      window.removeEventListener('focus', check)
    }
  }, [log, id, count, visible, unreadVersion, version])
}
