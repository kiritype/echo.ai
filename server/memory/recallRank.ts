import { characterNameKey as normalize } from '../../shared/types.ts'

export type Exchange = {
  turn: number
  input: string
  answer: string
  recentFallback?: boolean
  // These two values are deliberately separate. Local fallback summaries
  // may be found by original words that must never expand the quoted text.
  lookup?: string
  body?: string
}
type Term = { direct: boolean; recent: number; frequency: number }
export type RankedRecall = {
  chunk: Exchange
  keywords: string[]
  direct: string[]
  source: 'input' | 'recent' | 'both' | 'semantic'
  semantic?: true
  score: number
}

export const exchangeKey = (chunk: Exchange) => normalize(chunk.input) + '\n' + normalize(chunk.answer)

const common = new Set(
  (
    '그때 그거 그건 그걸 그게 그곳 여기 저기 거기 이제 지금 오늘 다시 조금 잠시 바로 그냥 우리 너는 나는 나도 ' +
    '무슨 어떤 뭐야 뭐였지 뭐였더라 기억 기억나 이야기 얘기 말해 알려줘 알려줄래 그리고 하지만 그러자 ' +
    '그녀 그가 그의 대답 질문 답변 대화 장면 다음 하나 아직 하며 말했다 물었다 있었다 있다 했다 없는 있는 같은 생각 ' +
    '있는지 합니다 대답했다 그날 방금 내용 응답 입력 이어서 계속 없이 고개 ' +
    'is of in on an it to me he as so we my by at if be or do am up our us no yes its ' +
    'the this that these those you your she her his they them their who what where when why how ' +
    'and but for from with was were are did does can could would have has had not again tell about remember'
  ).split(' '),
)

// Separate Latin words from attached Hangul (DJ에게), never from other Latin letters (cat / education).
const word = /[가-힣]+|[\p{Script=Latin}\p{N}_]+(?:\.\d+)*|\p{Script=Han}+/gu
const suffix =
  /(?:이었(?:어|지|다|던)|였(?:어|지|다|던)|이라고|이라는|으로부터|에게서|에서(?:는|도)?|에는|까지|부터|으로|처럼|하고|에게|한테|이라|이나|인데|이야|이다|만을|은|는|을|를|이|가|에|의|와|과|도|로|만)$/u

// Keep both spellings so a noun ending in a particle (고양이) can also match 고양이가.
function terms(text: string, known: Set<string>, emit: (key: string, offset: number, base?: string) => void) {
  let previous = '',
    end = -1
  for (const token of text.matchAll(word)) {
    const raw = token[0]
    const base = known.has(raw) ? raw : raw.replace(suffix, '')
    const key = base.length >= 2 || (base && known.has(base)) ? base : raw
    if (previous && token.index === end + 1 && text[end] === ' ') {
      const phrase = previous + ' ' + key
      if (known.has(phrase)) emit(phrase, end - previous.length)
    }
    previous = raw
    end = token.index + raw.length
    if (common.has(raw) || common.has(key)) continue
    if (!known.has(key) && (key.length < 2 || key.length > 56 || /^\d+$/.test(key))) continue
    emit(key, token.index)
    if (key !== raw && !known.has(key)) emit(raw, token.index, key)
  }
}

// A local summary has no model-suggested keywords. Preserve the first spelling
// emitted at each position (particle removed), breaking frequency ties by order.
export function localKeywords(text: string): string[] {
  const counts = new Map<string, number>()
  terms(normalize(text), new Set(), (key, _offset, base) => {
    if (base) return
    counts.set(key, (counts.get(key) ?? 0) + 1)
  })
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([keyword]) => keyword)
}

// Use the same boundaries and particle handling as ranking, including multi-word hints.
// Searching a raw substring can center a "cat" excerpt inside "education".
export function excerptCenter(text: string, keywords: string[]) {
  let best = keywords.length
  let center = 0
  terms(text.toLowerCase(), new Set(keywords), (key, offset) => {
    const rank = keywords.indexOf(key)
    if (rank < 0 || rank >= best) return
    best = rank
    center = offset + Math.floor(key.length / 2)
  })
  return center
}

// Only count keywords that are actually visible in the selected passage. This also
// handles clipped excerpts and manual choices that already cover part of a query.
export function visibleTerms(text: string, keys: Set<string>) {
  const result = new Set<string>()
  if (!keys.size) return result
  terms(normalize(text), keys, (key) => {
    if (keys.has(key)) result.add(key)
  })
  return result
}

// Each request starts from the current draft, the actual recent messages and
// the eligible chunks of this branch. Scores never become stored properties.
export function rankRecall(
  older: Exchange[],
  recent: Exchange[],
  draft: string,
  names: string[],
  hints: string[],
): RankedRecall[] {
  if (!older.length) return []
  const people = new Set(
    names.flatMap((name) => {
      const full = normalize(name)
      return [full, ...full.split(' ')]
    }),
  )
  const known = new Set([...people, ...hints.map(normalize)])
  const query = new Map<string, Term>()
  function scan(text: string, weight: number) {
    terms(normalize(text), known, (key) => {
      const term = query.get(key) ?? { direct: false, recent: 0, frequency: 0 }
      if (weight === 1) term.direct = true
      else term.recent = Math.max(term.recent, weight)
      query.set(key, term)
    })
  }
  scan(draft, 1)
  for (const [i, pair] of recent.entries()) {
    const back = recent.length - i
    const weight = back === 1 ? 0.85 : back <= 5 ? 0.5 : 0.25
    scan(pair.input, weight)
    scan(pair.answer, weight * 0.82)
  }
  if (!query.size) return []

  const seen = new Set(recent.map(exchangeKey))
  const candidates: { chunk: Exchange; hits: Set<string> }[] = []
  for (let i = older.length - 1; i >= 0; i--) {
    const chunk = older[i]
    const text = exchangeKey(chunk)
    if (seen.has(text)) continue
    const hits = new Set<string>()
    terms(chunk.lookup ? text + '\n' + normalize(chunk.lookup) : text, known, (key, _offset, base) => {
      // A particle spelling is only a fallback, never a second, rarer search clue.
      if (base && hits.has(base)) return
      const term = query.get(key)
      if (term && (!chunk.recentFallback || term.direct)) hits.add(key)
    })
    if (!hits.size) continue
    seen.add(text)
    for (const key of hits) query.get(key)!.frequency++
    candidates.push({ chunk, hits })
  }

  // One vote per exchange. Repeated speaker labels and stock narration are poor search keys.
  const ranked: RankedRecall[] = []
  for (const { chunk, hits } of candidates) {
    const words = []
    const hasDetail = [...hits].some((key) => !people.has(key) && query.get(key)!.direct)
    for (const key of hits) {
      const { direct, recent, frequency } = query.get(key)!
      const name = people.has(key)
      if (name && (!direct || (!hasDetail && frequency > 1))) continue
      if (!direct && older.length >= 4 && frequency > older.length / 2) continue
      // Damp IDF so a single rare clue doesn't suppress every more frequent
      // direct keyword at normal sensitivity.
      const rarity = Math.sqrt(Math.log1p(older.length / frequency))
      const weight = name ? 0.2 : known.has(key) ? 1.5 : 1
      words.push({ key, name, direct, recent, score: (direct ? 1 : recent) * rarity * weight })
    }
    words.sort(
      (a, b) => Number(b.direct) - Number(a.direct) || Number(a.name) - Number(b.name) || b.score - a.score,
    )
    const keywords: string[] = []
    const direct: string[] = []
    let score = 0,
      context = false
    for (const item of words) {
      if (keywords.some((k) => people.has(k) === item.name && (k.includes(item.key) || item.key.includes(k))))
        continue
      if (item.direct) direct.push(item.key)
      context ||= !!item.recent
      score += item.score / (keywords.length + 1)
      keywords.push(item.key)
      if (keywords.length === 6) break
    }
    if (keywords.length) {
      const paired = hasDetail && keywords.some((key) => people.has(key))
      ranked.push({
        chunk,
        keywords,
        direct,
        score: score * (chunk.recentFallback ? 1.25 : 1) * (paired ? 1.15 : 1),
        source: direct.length ? (context ? 'both' : 'input') : 'recent',
      })
    }
  }
  // A rare word in previous narration must not push the best direct response
  // below the sensitivity threshold. Keep unrounded values for sorting ties.
  let bestDirect = 0,
    bestRecent = 0
  for (const match of ranked) {
    if (match.direct.length) bestDirect = Math.max(bestDirect, match.score)
    else bestRecent = Math.max(bestRecent, match.score)
  }
  // Even when it is the only hit, a faint clue from several turns ago
  // should not score 100. Use one ordinary direct word as the lower bound.
  const scale = Math.max(bestDirect || bestRecent, Math.sqrt(Math.LN2))
  for (const match of ranked) {
    if (!match.direct.length && bestDirect) match.score = Math.min(match.score, bestDirect * 0.85)
    match.score = (match.score / scale) * 100
  }
  ranked.sort(
    (a, b) =>
      Number(a.source === 'recent') - Number(b.source === 'recent') ||
      b.score - a.score ||
      b.chunk.turn - a.chunk.turn,
  )
  for (const match of ranked) match.score = Math.max(1, Math.floor(match.score))
  return ranked
}

// Cover distinct words from the draft first. A qualifying clue in the recent
// conversation can then claim a slot before a repeated hit on the same word.
// Equal coverage preserves relevance and newest-first ties.
export function balancedOrder(ranked: RankedRecall[], represented: Map<string, number>, limit: number) {
  const counts = new Map(represented)
  const selected = new Set<RankedRecall>()
  while (selected.size < limit && selected.size < ranked.length) {
    let best: RankedRecall | undefined
    let least = Infinity,
      origin = Infinity,
      width = 0
    for (const match of ranked) {
      if (selected.has(match)) continue
      // Vector-only results have no lexical evidence to claim a keyword slot.
      if (match.source === 'semantic') {
        best ??= match
        continue
      }
      const from = match.direct.length ? 0 : 1
      const clues = from ? match.keywords : match.direct
      const uses = clues.map((key) => counts.get(key) ?? 0)
      const low = Math.min(...uses)
      const count = uses.filter((amount) => amount === low).length
      if (low < least || (low === least && (from < origin || (from === origin && count > width)))) {
        best = match
        least = low
        origin = from
        width = count
      }
    }
    if (!best) break
    selected.add(best)
    for (const key of best.keywords) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...selected]
}
