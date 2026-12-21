import type { Bot } from '../../../shared/types.ts'
import { enabledLore, selectLore } from '../../../shared/works/lore.ts'
import { prepareLore } from '../../../shared/works/conditionalLore.ts'
import { renderNames } from '../../../shared/chat/names.ts'
import { keywordHits } from '../editorState.ts'

type Props = {
  draft: Bot
  entry: Bot['lore'][number]
  userName: string
  sentence: string
}

// Evaluate only when the author opens the check, using the current unsaved rules.
export function KeywordResult({ draft, entry, userName, sentence }: Props) {
  const names = { title: draft.title, userName }
  const sample = renderNames(sentence, names)
  const people = new Map(draft.characters.map((c) => [c.id, c.name]))
  function keywords(item: Props['entry']) {
    const self = people.get(item.characterId ?? '')
    return keywordHits(sample, item.keywords.map((k) => renderNames(k, { ...names, self })))
  }
  const hits = keywords(entry)
  const person = draft.characters.find((character) => character.id === entry.characterId)
  const { lore, results } = prepareLore(enabledLore(draft.lore, draft.characters))
  const evaluated = results.get(entry.id)
  const content = evaluated?.content ?? entry.content
  const activated = selectLore(lore, (item) => (keywords(item).length ? 2 : 0))
  const active = activated.includes(entry.id)
  function reason() {
    if (!entry.enabled) return '사용 안 함'
    if (entry.characterId && (!person || person.enabled === false)) return '연결된 인물이 꺼져 있습니다.'
    if (evaluated?.reason === 'variable') return '조건 변수에 기본값이 없거나 값의 형식이 잘못됐습니다.'
    if (evaluated?.reason === 'position') return '지원하지 않는 삽입 위치입니다.'
    if (evaluated?.reason === 'condition') return '조건식 오류 또는 지원하지 않는 명령입니다.'
    if (!content.trim()) return entry.conditional ? '기본 조건에 해당하는 내용이 없습니다.' : '설정 내용이 비어 있습니다.'
    if (active) {
      if (entry.always) return '항상 포함'
      return entry.inverse ? '활성화 · 일치하는 키 없음' : '일치 · ' + hits.join(', ')
    }
    if (!entry.always) {
      if (!entry.keywords.some((key) => key.trim())) return '활성화 키가 없습니다.'
      if (entry.inverse && hits.length) return '비활성화 · ' + hits.join(', ')
      if (!entry.inverse && !hits.length) return '일치하는 키워드 없음'
    }
    if (entry.dependsOn?.some((id) => !activated.includes(id)))
      return '의존하는 로어가 활성화되지 않았습니다.'
    return '같은 그룹에서 다른 로어가 우선합니다.'
  }
  return (
    <>
      <strong role="status">{reason()}</strong>
      {active && (
        <p className="editor-history-text">{renderNames(content, { ...names, self: person?.name })}</p>
      )}
      <small>
        {entry.conditional && '조건 변수는 작품 기본값을 사용합니다. '}
        대표 페르소나 ‘{userName}’로 시험 문장만 검사합니다. 실제 대화에서는 최근 기록과 상태창, 로어북 한도에
        따라 결과가 달라질 수 있습니다.
      </small>
    </>
  )
}
