import type { Bot } from '../../../shared/types.ts'
import { enabledLore, selectLore } from '../../../shared/works/lore.ts'
import { renderOpening } from '../../shared/renderOpening.ts'
import { keywordHits } from '../editorState.ts'

type Props = {
  draft: Bot
  entry: Bot['lore'][number]
  userName: string
  sentence: string
}

// Evaluate only when the author opens the check, using the current unsaved rules.
export function KeywordResult({ draft, entry, userName, sentence }: Props) {
  const render = (text: string) => renderOpening(draft, userName, text)
  const sample = render(sentence)
  const hits = keywordHits(sample, entry.keywords.map(render))
  const person = draft.characters.find((character) => character.id === entry.characterId)
  const activated = selectLore(enabledLore(draft.lore, draft.characters), (item) =>
    keywordHits(sample, item.keywords.map(render)).length ? 2 : 0,
  )
  const active = activated.includes(entry.id)
  function reason() {
    if (!entry.enabled) return '사용 안 함'
    if (entry.characterId && (!person || person.enabled === false)) return '연결된 인물이 꺼져 있습니다.'
    if (!entry.content.trim()) return '설정 내용이 비어 있습니다.'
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
      {active && <p className="editor-history-text">{render(entry.content)}</p>}
      <small>
        시험 문장만 검사합니다. 실제 대화에서는 최근 기록과 상태창, 로어북 한도에 따라 결과가 달라질 수
        있습니다.
      </small>
    </>
  )
}
