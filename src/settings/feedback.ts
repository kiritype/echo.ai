import { useState } from 'react'
import { localizeMessage, t, type MessageKey } from '../i18n/index.ts'
import { errorSource } from '../shared/api/api.ts'

// Keep errors in their original form so changing language also updates an open form.
export type Feedback = MessageKey | { source: string } | ''

export function errorFeedback(error: unknown) {
  return { source: errorSource(error) }
}

export function useFeedback() {
  const [value, setValue] = useState<Feedback>('')
  const text = typeof value === 'string' ? value && t(value) : localizeMessage(value.source)
  return [text, setValue] as const
}
