// A compiled widget belongs to exactly one reviewed source in one work.
// Neither a matching display name nor an invocation in a message grants trust.
export function widgetIdentity(botId: string, component: { name: string; code: string }) {
  return JSON.stringify([botId, component.name, component.code])
}

export async function widgetKey(botId: string, component: { name: string; code: string }) {
  const bytes = new TextEncoder().encode(widgetIdentity(botId, component))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('')
}
