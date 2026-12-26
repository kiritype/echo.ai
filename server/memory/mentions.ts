import { characterNameKey as key } from '../../shared/types.ts'
import { plain } from './chunks.ts'

// Only visible prose can introduce or recall a name. A Korean particle can
// follow the name immediately, but a fragment of another name cannot.
export function evidence(text: string) {
  return key(
    plain(
      text
        .replace(/<!--[\s\S]*?(?:-->|$)|<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
        .replace(/`{3}[\s\S]*?(?:`{3}|$)|~{3}[\s\S]*?(?:~{3}|$)/g, ' ')
        .replace(/<<([\p{L}\p{M}\p{N} ._·・'’\-]{1,100})>>/gu, '[$1]')
        .replace(/<[^>]*>/g, ' '),
    ),
  )
}

export function mentions(text: string, label: string) {
  return mentionIndex(text, label) >= 0
}

export function mentionIndex(text: string, label: string) {
  const word = key(label)
  if (!word) return -1
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) {
    if (at && /[\p{L}\p{N}_]/u.test(text[at - 1])) continue
    const rest = text.slice(at + word.length)
    if (
      /^(?:이|가|을|를|은|는|의|와|과|도|만|아|야|씨|님|에게|에게서|한테|처럼|보다|부터|까지|과는|와는|하고|한테서|에게도|에게는|님이|님은|씨가|씨는|이랑|랑|은요|는요|이라도|이라며|라며|이라서|라서|이었다|였다|입니다|이었다고|였다고|이란|란|이라고|라고|라는|이라는|으로|로|이다|다|이는|이의|이가|이를|이와|이도|이에게)?(?:$|[^\p{L}\p{N}_])/u.test(
        rest,
      )
    )
      return at
  }
  return -1
}

export function isUnnamed(label: string) {
  return /^(?:그|그녀|그들|그녀들|나|내|저|너|당신|우리|상대|남자|여자|인물|사용자|유저|주인공|화자|누군가|미상|익명|행인|군중|사람|이름 없음|npc|user|username|char|assistant|system|player|you|me|i|she|he|they|unknown|none|null)$/u.test(
    key(label),
  )
}

// A role may be useful when the prose explicitly puts it next to a proper name,
// but it is not an identity. Numbered extras and temporary A/B labels are common.
const roles = new Set(
  [
    '경비병 경비원 경비대장 경비 근위병 병사 군인 장교 대장 지휘관 기사 기사단장 순찰대원 정찰병',
    '등대지기 사서 기자 형사 탐정 수사관 경찰 경찰관 의사 간호사 점원 직원 주인 상인 마법사 용사',
    '선생 선생님 교사 교수 학교장 학생 학생회장 생도 신입생 학우 교관 조교 선배 후배 학생들',
    '소년 소녀 청년 남성 여성 노인 아이 아저씨 아주머니 친구 동료 동생 언니 누나 형 오빠 부모 부모님',
    '아버지 어머니 아빠 엄마 왕 왕자 공주 여왕 황제 모험가 가이드 안내원 관리자 손님 비서',
    '사장 회장 팀장 직장인 조수 접수원 빌런 악당 강도 도적 암살자 적 적군 괴한 용병 부하 부하직원',
    '영웅 히어로 조연 엑스트라 마을사람 주민 남자 여자 사람 행인 군중 일행 목소리 상대방 무명 미확인',
    '해설자 나레이터 내레이터 시스템 npc guard soldier villain stranger someone narrator extra man woman student',
  ].flatMap((line) => line.split(' ')),
)

function roleAtEnd(text: string) {
  const last = text.slice(text.lastIndexOf(' ') + 1)
  return roles.has(last) ? last : ''
}

export function potentialName(name: string) {
  const normalized = key(name)
  // Treat a trailing marker as temporary only after a known role. Requiring a
  // separator before letters keeps names like Mana distinct from "man A".
  const unmarked = normalized.replace(
    /(?:[ ._·・-]*\d+[호번조팀]?|[ ._·・-]+(?:[a-z][조팀]?|[갑을병정]))$/u,
    '',
  )
  return (
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._·・'’\-]*$/u.test(name) &&
    /\p{L}/u.test(normalized) &&
    !isUnnamed(normalized) &&
    !/^(?:[a-z]|그분|그자|이자|저자|너희|여러분|어떤 이|아무개|누구|일동|\d+(?:호|번|조|팀|명|살))$/u.test(normalized) &&
    !/(?:\s[a-z]|\s\d+|[가-힣][a-z])$/u.test(normalized) &&
    !roleAtEnd(unmarked)
  )
}

export function confirmedAppearance(answer: string, name: string) {
  let at = mentionIndex(answer, name)
  if (at < 0) return
  const word = key(name)
  // A number in narration can be an amount, date or location. Require a
  // recognizable speaker marker and actual dialogue for a numeric stage name.
  if (/^\p{N}/u.test(word)) {
    const speech = /^(?:\*\*)?\s*(?:[|:](?:\*\*)?|\]\s*[|:]?)\s*[^*\s]/u
    while (!speech.test(answer.slice(at + word.length))) {
      const start = at + word.length
      const next = mentionIndex(answer.slice(start), word)
      if (next < 0) return
      at = start + next
    }
  }
  return { name, role: roleAtEnd(answer.slice(0, at).trimEnd()) }
}
