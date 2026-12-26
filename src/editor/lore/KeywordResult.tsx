import { t } from '../../i18n/index.ts'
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
    return keywordHits(
      sample,
      item.keywords.map((k) => renderNames(k, { ...names, self })),
    )
  }
  const hits = keywords(entry)
  const person = draft.characters.find((character) => character.id === entry.characterId)
  const { lore, results } = prepareLore(enabledLore(draft.lore, draft.characters))
  const evaluated = results.get(entry.id)
  const content = evaluated?.content ?? entry.content
  const activated = selectLore(lore, (item) => (keywords(item).length ? 2 : 0))
  const active = activated.includes(entry.id)
  function reason() {
    if (!entry.enabled) return t('common.disabled')
    if (entry.characterId && (!person || person.enabled === false))
      return t('editor.loreTest.characterDisabled')
    if (evaluated?.reason === 'variable') return t('editor.loreTest.invalidVariable')
    if (evaluated?.reason === 'position') return t('editor.loreTest.unsupportedPosition')
    if (evaluated?.reason === 'condition') return t('editor.loreTest.invalidCondition')
    if (!content.trim())
      return entry.conditional ? t('editor.loreTest.noDefaultContent') : t('editor.loreTest.emptyContent')
    if (active) {
      if (entry.always) return t('library.alwaysInclude')
      return entry.inverse
        ? t('editor.loreTest.activeWithoutMatch')
        : t('editor.loreTest.matched', hits.join(', '))
    }
    if (!entry.always) {
      if (!entry.keywords.some((key) => key.trim())) return t('editor.loreTest.missingKeys')
      if (entry.inverse && hits.length) return t('editor.loreTest.inactive', hits.join(', '))
      if (!entry.inverse && !hits.length) return t('editor.loreTest.noKeywordMatch')
    }
    if (entry.dependsOn?.some((id) => !activated.includes(id))) return t('editor.loreTest.missingDependency')
    return t('editor.loreTest.groupPriority')
  }
  return (
    <>
      <strong role="status">{reason()}</strong>
      {active && (
        <p className="editor-history-text">{renderNames(content, { ...names, self: person?.name })}</p>
      )}
      <small>
        {entry.conditional && t('editor.loreTest.useDefaults') + ' '}
        {t('editor.loreTest.personaHint', userName)}
      </small>
    </>
  )
}
