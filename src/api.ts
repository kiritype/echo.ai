import type { Bot } from '../shared.ts'

// All local requests use the launcher's HttpOnly session cookie, including
// uploads and streaming responses that do not pass through request().
export async function localFetch(url: string, options?: RequestInit) {
  const response = await fetch(url, options)
  if (response.status === 401 || response.status === 423)
    window.dispatchEvent(new Event('echo-session-check'))
  return response
}

export async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await localFetch(
    '/api/' + path,
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  )
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw Error('로컬 서버의 응답을 확인해 주세요.')
  const data = await response.json()
  if (!response.ok) throw Error(data.error || '처리할 수 없습니다.')
  return data
}
export function errorText(e: unknown) {
  return e instanceof Error ? e.message : '다시 시도해 주세요.'
}
export function blank(): Bot {
  return {
    id: crypto.randomUUID(),
    title: '',
    description: '',
    cover: '',
    tags: [],
    prompt: '',
    greeting: '',
    characters: [],
    lore: [],
    images: [],
    components: [],
  }
}
export const preview = (s: string) =>
  s
    .replace(/```[\s\S]*$/g, '')
    .replace(/!\[.*?\]\(.*?\)|<[^>]*>|[*#|_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
export function visibleCharacters(bot: Bot, studio = false) {
  return studio ? bot.characters : bot.characters.filter((person) => person.enabled !== false)
}
export function matches(bot: Bot, search: string, studio = false) {
  const query = search.toLowerCase().trim().replace(/^#/, '')
  if (!query) return true
  const cast = visibleCharacters(bot, studio)
  return [bot.title, bot.description, ...cast.map((c) => c.name), ...bot.tags].some((v) =>
    v.toLowerCase().includes(query),
  )
}
