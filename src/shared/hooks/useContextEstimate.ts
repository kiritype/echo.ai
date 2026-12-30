import { useState, useEffect, useMemo } from 'react'
import type { Context, MemoryContext, Room, Settings } from '../../../shared/types.ts'
import { answerRequest, errorText, request, type AnswerTarget } from '../api/api.ts'
import { useOnceRecall } from '../../app/jobs.tsx'
import { continueText } from '../../chat/continuation.ts'

type Estimate = {
  room: Room
  settings: Settings
  input: string
  guidance?: string
  answerSelection?: AnswerTarget
  memory?: boolean
  delay?: number
}

// Guidance being defined (including an empty string) selects regeneration.
// Neither the next input draft nor a previous instruction goes to the wrong request.
export function useContextEstimate({
  room,
  settings,
  input,
  guidance,
  answerSelection,
  memory = false,
  delay = 0,
}: Estimate) {
  const { ids } = useOnceRecall(room)
  const onceIds = memory ? undefined : ids
  const continuation = !memory && guidance === undefined && !input.trim()
  const content = continuation ? continueText(room.prefs) : input
  const [attempt, refresh] = useState(0)
  const [result, setResult] = useState<{ key: object; spec?: Context | MemoryContext; error?: string }>()
  const key = useMemo(
    () => ({}),
    [
      room.id,
      room.updated,
      room.count,
      room.processed,
      room.prefs.maxTokens,
      room.prefs.inputLimit,
      settings,
      content,
      continuation,
      guidance,
      answerSelection?.versionId,
      answerSelection?.expectedVersionId,
      onceIds,
      memory,
      attempt,
    ],
  )
  useEffect(() => {
    let stale = false
    const timer = window.setTimeout(() => {
      const path = 'rooms/' + room.id
      const pending = memory
        ? request<MemoryContext>(path + '/memory-context')
        : request<Context>(
            path + '/context',
            answerRequest(room, content, guidance, onceIds, continuation, answerSelection),
          )
      pending
        .then((spec) => {
          if (!stale) setResult({ key, spec })
        })
        .catch((e) => {
          if (!stale) setResult({ key, error: errorText(e) })
        })
    }, delay)
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
  }, [key, delay])
  return { ...(result?.key === key && result), reload: () => refresh((v) => v + 1) }
}
