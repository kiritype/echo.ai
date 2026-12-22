import { characterNameKey as key } from '../../shared/types.ts'
import { plain } from './chunks.ts'

// Only visible prose can introduce or recall a name. A Korean particle can
// follow the name immediately, but a fragment of another name cannot.
export function evidence(text: string) {
  return key(
    plain(
      text
        .replace(/<!--[\s\S]*?(?:-->|$)|<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
        .replace(/`{3}[\s\S]*?(?:`{3}|$)|~{3}[\s\S]*?(?:~{3}|$)|<[^>]*>/g, ' '),
    ),
  )
}

export function mentions(text: string, label: string) {
  const word = key(label)
  if (!word) return false
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) {
    if (at && /[\p{L}\p{N}_]/u.test(text[at - 1])) continue
    const rest = text.slice(at + word.length)
    if (
      /^(?:이|가|을|를|은|는|의|와|과|도|만|아|야|씨|님|에게|에게서|한테|처럼|보다|부터|까지|과는|와는|하고|한테서|에게도|에게는|님이|님은|씨가|씨는|이랑|랑|은요|는요|이라도|이라며|라며|이라서|라서|이었다|였다|입니다|이었다고|였다고|이란|란|이라고|라고|라는|이라는|으로|로|이다|다|이는|이의|이가|이를|이와|이도|이에게)?(?:$|[^\p{L}\p{N}_])/u.test(
        rest,
      )
    )
      return true
  }
  return false
}

export function isUnnamed(label: string) {
  return /^(?:그|그녀|그들|그녀들|나|내|저|너|당신|우리|상대|남자|여자|인물|사용자|유저|주인공|화자|누군가|미상|익명|행인|군중|사람|이름 없음|npc|user|username|char|assistant|system|player|you|me|i|she|he|they|unknown|none|null)$/u.test(
    key(label),
  )
}
