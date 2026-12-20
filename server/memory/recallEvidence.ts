import { characterNameKey as normalize, type ContextChunk } from '../../shared/types.ts'

// A narration that mentions a price or a name is not itself a lookup.
export function isLookup(text: string) {
  return /[?？]|뭐|무엇|무슨|어디|얼마|누구|누가|어느|몇\s*[\p{L}]|언제|어땠|어떻게|기억나|말해\s*줘|알려\s*(?:줘|주|줄)|찾아\s*줘|떠올려|비교해|(?:이었|였|했|었|았|되|하|있|없)(?:더라|지|니|나|나요|습니까|을까|을까요)[.!…\s]*$|\b(?:what|when|who|where|how|which|tell me|remind me)\b/u.test(
    text,
  )
}

// Topic similarity is not evidence of a requested value. Restrict concrete
// questions using narrative facts, never retrieval tags or character IDs.
function answerChecks(draft: string) {
  const checks: RegExp[] = []
  const unit = draft.match(
    /몇\s*(시간|개월|마리|사람|봉지|상자|번째|킬로미터|미터|킬로그램|그램|리터|km|cm|kg|ml|[명개장대권분초평층살년병잔쌍벌건곳점톤])/u,
  )?.[1]
  if (unit) {
    // The unit comes from the fixed alternatives above, not free-form input.
    const quantity = String.raw`(?:\d|[한두세네열십백천만억]|다섯|여섯|일곱|여덟|아홉|스무|서른|마흔|쉰|예순|일흔|여든|아흔|반)`
    checks.push(new RegExp(quantity + String.raw`\s*` + unit, 'u'))
  }
  if (/(?:무슨|어느|어떤)\s*요일|what day of the week/u.test(draft))
    checks.push(/[월화수목금토일]요일|(?:mon|tues|wednes|thurs|fri|satur|sun)day/u)
  if (/연도[는가]?(\s*(?:몇|언제|[?]|$))|몇\s*년도|what year/u.test(draft))
    checks.push(/\d{2,4}\s*년|작년|재작년|올해|내년|지난해/u)
  if (/날짜[는가를]?\s*(?:언제|며칠|몇|알려|[?]|$)|며칠(?:이|로)|몇\s*일|what date/u.test(draft))
    checks.push(/\d+\s*일|[0-9]+[./-][0-9]+|초하루|보름|그믐|말일|오늘|어제|내일|모레/u)
  if (/(?:이메일|메일\s*주소|e-?mail)(?:[은는이가]|[?]|$)/u.test(draft)) checks.push(/\S+@\S+\.\S+/u)
  if (/몇\s*시(?!간)|시각이|시간대|what time/u.test(draft))
    checks.push(
      /(?:\d|[한두세네십]|다섯|여섯|일곱|여덟|아홉)\s*시(?!간)|\d:\d|정오|자정|오전|오후|아침|저녁|새벽|한밤/u,
    )
  if (
    /얼마(?:에|를|야|였|지|니|더|인|[?]|$)|가격|금액|요금|몇\s*원|(?:대여료|임대료|월세|비용|수수료)[이가은는을를]?\s*(?:얼마|알려|몇|[?]|$)|how much (?:did|does|was|is)/u.test(
      draft,
    )
  )
    checks.push(
      /(?:\d|[일이삼사오육칠팔구십백천만억])\s*(?:원|달러|엔|유로|골드|냥)(?=$|[^\p{L}]|[이가에은을씩밖만]|으로|짜리|부터)|[$₩€¥]\s*\d|무료|공짜|무상/u,
    )
  if (/(?:무슨|어느|어떤)\s*색|색깔|색상|빛깔|what colou?r/u.test(draft))
    checks.push(
      /[가-힣]+색|빨[강간]|붉[은게]|파[랑란]|푸[른르]|노[랑란]|하[양얀]|검[정은]|초록|보라|분홍|주황|까만|흰|#[0-9a-f]{6}\b/u,
    )
  // Asking how to write an identifier does not require the identifier itself.
  if (
    /(?:번호|연락처|편명|식별자|serial number|phone number)[은는이가을를]?\s*(?:뭐|무엇|몇|알려|말해|기억|어떻게\s*되|어떻게\s*돼|[?]|$)/u.test(
      draft,
    )
  ) {
    checks.push(/전화번호|연락처|phone number/u.test(draft) ? /\d{2,4}[\s-]?\d{3,4}[\s-]?\d{4}/u : /\d/u)
  }
  // The exact manufacturer or a responsible party cannot be inferred from
  // owning the product or being present at the event. Synonyms are allowed.
  if (
    /(?:브랜드|상표|제조사|제작사|메이커)(?:명)?[은는이가을를]?\s*(?:뭐|무엇|어디|알려|[?]|$)|(?:무슨|어느|어떤)\s*(?:회사\s*제품|브랜드|상표|제조사|제작사|메이커)|\b(?:what|which) (?:brand|manufacturer)\b/u.test(
      draft,
    )
  )
    checks.push(
      /브랜드|상표|제조사|제작사|메이커|사\s*제품|에서\s*(?:만들|만든|제작|생산|제조)|\b(?:brand|manufacturer|made by)\b/u,
    )
  if (
    /보증인|보증을?\s*(?:선|서|섰)/u.test(draft) &&
    /누구|누가|보증인[은이가]?\s*(?:알려|[?]|$)/u.test(draft)
  )
    checks.push(/보증인|보증을?\s*(?:선|서|섰)|연대\s*보증/u)
  if (
    /(?:이름|성함|명칭|제목|상호명|품명|모델명)(?:[이가은는을를]|[?]|$)|뭐라고\s*(?:불|지)|what (?:was|is) .*name/u.test(
      draft,
    )
  )
    checks.push(
      /[‘“"'《〈「『].{1,100}[’”"'》〉」』]|(?:이름|성함|명칭|제목|상호명|품명|모델명)(?:은|으로|을|이|:)|(?:라고|라)\s*(?:부르|불렀|불리|불린|지었)/u,
    )
  return checks
}

// Shared by atomic facts and automatic chunks. A question or an explicit
// absence of data in the record does not constitute a concrete answer.
export function answerEvidence(raw: string) {
  const draft = normalize(raw)
  const checks = isLookup(draft) ? answerChecks(draft) : []
  return (text: string, attribute?: string) => {
    if (!checks.length) return true
    const evidence = normalize(text)
    if (
      !evidence ||
      evidence.endsWith('?') ||
      /(?:모른다|알 수 없|미상|불명|기록(?:이|에)? 없|확인되지 않|정보(?:가)? 없)/u.test(evidence)
    )
      return false
    const value = attribute ? normalize(attribute) + ': ' + evidence : evidence
    return checks.every((check) => check.test(value))
  }
}

export function hasEvidence(draft: string) {
  if (!isLookup(draft)) return () => true
  const matches = answerEvidence(draft)
  // In "X가 뭐였지?" a matching person or occasion can hide an unrelated X.
  // Allow a strong paraphrase, but require the topic itself for weaker hits.
  const topic = draft.match(
    /(?:^|\s)([가-힣]{1,16})[은는이가]\s+(?:어떤\s*종류|어느\s(?!\S+로\s)|(?:뭐|무엇|어디|누구)(?:[?？.]|$|야|지|였|인|예|입|더|일|냐|던))/u,
  )?.[1]
  // A question about a specific action needs its object, even in a very similar scene.
  const object =
    draft.match(/(?:^|\s)누가\s+([가-힣]{1,16})[을를]\s/u)?.[1] ??
    draft.match(/(?:^|\s)([가-힣]{2,16})[을를]\s+(?:어디서|언제)\s+(?:했|열었|하[기로])/u)?.[1]
  const focus =
    topic && !/^(?:것|거|곳|때|사람|이유|방법|지금|현재|요즘|예전|처음|그때|이제|우리|그|나|너)$/u.test(topic)
      ? topic
      : undefined
  return (record: ContextChunk, allowParaphrase: boolean) => {
    const text = normalize([record.summary, ...record.facts].join('\n'))
    if (object && !text.includes(object)) return false
    if (
      focus &&
      !allowParaphrase &&
      !text.includes(focus) &&
      !record.characters.some((c) => normalize(c).includes(focus)) &&
      !record.states?.some((s) => normalize(s.attribute).includes(focus))
    )
      return false
    return matches(text, record.states?.map((s) => s.attribute).join(': '))
  }
}

// Two events with the same participants can have very close vectors. Only
// prefer one when the user explicitly supplies the condition or action that
// distinguishes it. Never suppress an independent topic or a comparison.
export function sceneConflicts(draft: string, hits: { record: ContextChunk; score: number }[]) {
  const ignored = new Set<number>()
  if (hits.length < 2 || /각각|둘 다|비교|모두|차이|여러|마다|전과 후|그때와/u.test(draft)) return ignored
  const cues: [string, string?][] = []
  for (const m of draft.matchAll(/(?:^|\s)([가-힣]{2,12})\s+(?:속에서|속에|때문에|덕분에|탓에)/gu))
    cues.push([m[1]])
  for (const m of draft.matchAll(/(?:^|\s)([가-힣]{2,12})(?:해진|해져서|해졌을)\s/gu)) cues.push([m[1]])
  for (const m of draft.matchAll(
    /(?:^|\s)([가-힣]{1,12}[을를])\s+([가-힣]{1,10})(?:기로|려고|려던|[가-힣]\s+(?:건|것|때))/gu,
  )) {
    if (m[2].length >= 2 || m[0].endsWith('기로')) cues.push([m[1], m[2]])
  }
  if (!cues.length) return ignored
  const anchors = new Map<string, number>()
  const actors = (r: ContextChunk) => (r.characterIds?.length ? r.characterIds : r.characters)
  const matched = new Set<number>()
  for (const { record, score } of hits) {
    const summary = normalize(record.summary)
    // A short adverb or a count can separate the object and its predicate.
    if (
      !cues.some(([cue, verb]) => {
        if (!verb) return summary.includes(cue)
        for (let at = summary.indexOf(cue); at >= 0; at = summary.indexOf(cue, at + cue.length)) {
          const end = at + cue.length
          if (summary.slice(end, end + 8 + verb.length).includes(verb)) return true
        }
        return false
      })
    )
      continue
    matched.add(record.turn)
    for (const id of actors(record)) anchors.set(id, Math.max(anchors.get(id) ?? 0, score))
  }
  for (const { record, score } of hits) {
    if (!matched.has(record.turn) && actors(record).some((id) => (anchors.get(id) ?? 0) >= score - 0.025))
      ignored.add(record.turn)
  }
  return ignored
}
