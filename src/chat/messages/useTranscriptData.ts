import { useCallback, useEffect, useState } from 'react'
import {
  withPage,
  type MessageRange,
  type ReadingRoom,
  type TranscriptPage,
} from '../../../shared/chat/transcriptPage.ts'
import type { Room } from '../../../shared/types.ts'
import { errorText, request } from '../../shared/api/api.ts'

// Keep loaded pages local. App owns the authoritative room after each write.
export function useTranscriptData(source: ReadingRoom) {
  const [cache, setCache] = useState<{ source: Room; room: ReadingRoom }>()
  const room = cache?.source === source ? cache.room : source
  const loadPage = useCallback(
    async ({ start, end }: MessageRange, signal: AbortSignal) => {
      if (!room.partial || room.messageIds?.slice(start, end).every(Boolean)) return
      const path = `rooms/${room.id}?view=page&updated=${room.updated}&start=${start}&end=${end}`
      const page = await request<TranscriptPage>(path, undefined, signal)
      if (signal.aborted) return
      const next = withPage(room, page)
      setCache((old) => (old?.source === source && !old.room.partial ? old : { source, room: next }))
    },
    [source, room],
  )
  const loadAll = useCallback(
    async (signal: AbortSignal) => {
      const full = await request<Room>('rooms/' + source.id, undefined, signal)
      if (signal.aborted) return
      if (full.id !== source.id || full.updated !== source.updated)
        throw Error('대화가 변경되었습니다. 채팅방을 다시 열어 주세요.')
      setCache({ source, room: full })
    },
    [source],
  )
  return { room, loadPage, loadAll }
}

export function useFullTranscript(needed: boolean, load: (signal: AbortSignal) => Promise<void>) {
  const [attempt, retry] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!needed) return
    const request = new AbortController()
    setError('')
    load(request.signal).catch((e) => {
      if (!request.signal.aborted) setError(errorText(e))
    })
    return () => request.abort()
  }, [needed, load, attempt])
  return { error, retry: () => retry((i) => i + 1) }
}
