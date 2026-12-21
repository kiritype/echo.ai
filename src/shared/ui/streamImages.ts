import { createContext, useLayoutEffect, useMemo } from 'react'
import type { Job } from '../../../shared/jobs.ts'
import { localFetch } from '../api/api.ts'

export type ReplyImage = {
  id: string
  href: string
  path: string
  streaming: boolean
}

type Entry = {
  stop: AbortController
  users: number
  url?: string
  path: string
  pending: Promise<string>
  timer?: ReturnType<typeof setTimeout>
}

// The URL of a signed image never enters the DOM. A transient relay slot
// and its saved replacement share a blob only within this room and response.
export class StreamImages {
  private groups = new Map<string, Map<string, Entry>>()

  settle(job: Job) {
    if (!job.imageId) return
    const group = this.groups.get(job.imageId)
    if (!group) return
    if (job.saved && job.replyId) this.groups.set(job.replyId, group)
    else if (job.stage === 'stopped' || job.stage === 'error') this.drop(group)
  }

  private remove(group: Map<string, Entry>, href: string) {
    const entry = group.get(href)
    if (!entry) return
    clearTimeout(entry.timer)
    entry.stop.abort()
    if (entry.url) URL.revokeObjectURL(entry.url)
    group.delete(href)
    if (!group.size) {
      for (const [id, items] of this.groups) if (items === group) this.groups.delete(id)
    }
  }

  private drop(group: Map<string, Entry>) {
    for (const href of group.keys()) this.remove(group, href)
  }

  clear() {
    for (const group of this.groups.values()) this.drop(group)
  }

  acquire({ id, href, path, streaming }: ReplyImage) {
    const group = this.groups.get(id) ?? new Map<string, Entry>()
    let entry = group.get(href)
    // Keep the regular lazy <img> path for history and off-screen images.
    if (!entry && !streaming) return
    if (!entry) {
      this.groups.set(id, group)
      const stop = new AbortController()
      const request = async () => {
        const response = await localFetch(path, {
          signal: stop.signal,
          redirect: 'error',
        })
        if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw Error()
        const blob = await response.blob()
        stop.signal.throwIfAborted()
        const url = URL.createObjectURL(blob)
        entry!.url = url
        return url
      }
      entry = { stop, path, users: 0, pending: request() }
      group.set(href, entry)
    }
    clearTimeout(entry.timer)
    entry.users++
    const current = entry
    return {
      url: current.url,
      pending: current.pending,
      // A terminal event can beat the first request to the server.
      retrySaved: !streaming && current.path !== path,
      release: () => {
        if (--current.users || current.stop.signal.aborted) return
        // Streaming Markdown replaces its DOM on each delta. Allow a short
        // handoff across unmount and the final transcript request as well.
        current.timer = setTimeout(() => this.remove(group, href), 5000)
      },
    }
  }
}

export const StreamImageContext = createContext<StreamImages | undefined>(undefined)

export function useStreamImages(room: string, enabled: boolean, job?: Job) {
  const cache = useMemo(() => (enabled ? new StreamImages() : undefined), [room, enabled])
  useLayoutEffect(() => () => cache?.clear(), [cache])
  useLayoutEffect(() => {
    if (job) cache?.settle(job)
  }, [cache, job?.imageId, job?.replyId, job?.saved, job?.stage])
  return cache
}
