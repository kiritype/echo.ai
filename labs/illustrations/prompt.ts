import type { Appearance } from './appearance.ts'

// Keep the saved scene separate. Updated looks are joined again on each redraw.
export function sceneParts(style: string, scene: string, people: Appearance[]) {
  const prompt = scene.trim()
  const tags = [...new Set(people.map((p) => p.tags.trim()))].filter((t) => t && !prompt.includes(t))
  return { style: style.trim(), tags: tags.join(', '), prompt }
}

export function scenePrompt(style: string, scene: string, people: Appearance[] = []) {
  const parts = sceneParts(style, scene, people)
  return [parts.style, parts.tags, parts.prompt].filter(Boolean).join(', ')
}
