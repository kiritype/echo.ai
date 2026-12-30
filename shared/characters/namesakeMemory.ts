import type { ContextChunk } from '../types.ts'

export type RecallPerson = { id: string; name: string; label: string; keywords: string[] }

// Identity checks use evidence from the record. The full exchange stays with the ranker.
export type NamesakeHit = {
  score: number
  record: Pick<ContextChunk, 'characterIds' | 'summary' | 'characters' | 'facts'>
}

// Relative pair -> shared name -> participant labels supported by that pair.
export type RecordingOwners = Map<number, Map<string, string[]>>
