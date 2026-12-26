import { t } from '../i18n/index.ts'
import type { Ref } from 'react'
import { History, BookOpen, Users, ListStart, IdCard, ScrollText, CodeXml, Images } from 'lucide-react'
import { sectionGroups, sectionLabels, type Section } from './editorState.ts'

const icons = {
  '기본 정보': IdCard,
  등장인물: Users,
  '첫 장면': ListStart,
  프롬프트: ScrollText,
  로어북: BookOpen,
  '내부 이미지': Images,
  JSX: CodeXml,
  이력: History,
}

type Props = {
  tab: Section
  counts: Partial<Record<Section, number>>
  switchTab: (next: Section) => void
}

export function EditorNavigation({
  tab,
  counts,
  activeTab,
  switchTab,
}: Props & { activeTab: Ref<HTMLButtonElement> }) {
  return (
    <nav className="editor-nav" aria-label={t('editor.navigation.editSection')}>
      {sectionGroups.map(({ title, items }) => (
        <div key={title} className="editor-nav-group" role="group" aria-label={t(title)}>
          <h3>{t(title)}</h3>
          {items.map((section) => {
            const Icon = icons[section]
            return (
              <button
                type="button"
                key={section}
                ref={tab === section ? activeTab : undefined}
                aria-pressed={tab === section}
                onClick={() => switchTab(section)}
              >
                <Icon size={16} />
                {t(sectionLabels[section])}
                {counts[section] !== undefined && <span>{counts[section]}</span>}
              </button>
            )
          })}
        </div>
      ))}
    </nav>
  )
}

export function EditorSelector({ tab, counts, switchTab }: Props) {
  return (
    <div className="editor-selector">
      <select
        aria-label={t('editor.navigation.editSection')}
        value={tab}
        onChange={(e) => switchTab(e.target.value as Section)}
      >
        {sectionGroups.map(({ title, items }) => (
          <optgroup key={title} label={t(title)}>
            {items.map((section) => (
              <option key={section} value={section}>
                {t(sectionLabels[section])}
                {counts[section] === undefined ? '' : ' · ' + counts[section]}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  )
}
