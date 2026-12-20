import {
  defaultChunkTurns,
  type ContextChunk,
  type Prefs,
  type Turn,
  type TurnRecallMode,
} from '../../shared/types.ts'
import { plain } from './chunks.ts'
import type { createEmbeddings } from '../embeddings/embeddings.ts'

// Score only the automatic window. Never send raw pairs, exclusions, overrides or a retry's old answer
// to the embedding worker. Missing results are different from a successful search with no matches.
export async function semanticSearch(
  engine: Pick<ReturnType<typeof createEmbeddings>, 'score'>,
  prefs: Pick<Prefs, 'historyTurns' | 'chunkTurns' | 'searchMode' | 'recall'>,
  chunks: ContextChunk[],
  messages: Turn[],
  selection: ReadonlyMap<number, TurnRecallMode | 'once'>,
): Promise<{ semantic?: Map<number, number>; fallback?: true }> {
  if (!prefs.historyTurns || prefs.recall?.enabled === false || prefs.searchMode === 'keyword') return {}
  const last = messages.at(-1)
  const query = last?.role === 'user' ? plain(last.content) : ''
  const end = chunks.length - prefs.historyTurns - (prefs.chunkTurns ?? defaultChunkTurns)
  if (!query || end <= 0) return { semantic: new Map() }
  const docs = chunks.slice(0, end).flatMap((chunk) => {
    if (selection.has(chunk.turn)) return []
    // IDs belong in the identity filter. Opaque suffixes should not change the embedding on a branch.
    const names = chunk.characters.map((label) => label.replace(/\s+\[[0-9a-f]{6}(?:-\d+)?\]$/iu, ''))
    const text = plain([chunk.summary, ...chunk.keywords, ...names, ...chunk.facts].join(' '))
    return text ? [{ turn: chunk.turn, text }] : []
  })
  if (!docs.length) return { semantic: new Map() }
  try {
    const semantic = await engine.score(query, docs)
    if (docs.every(({ turn }) => Number.isFinite(semantic.get(turn)))) return { semantic }
  } catch {
    // Worker errors must never become part of a model request or a receipt.
  }
  return { fallback: true }
}
