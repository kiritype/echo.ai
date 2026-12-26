import { Languages } from 'lucide-react'
import { preference, setPreference, t, useLocale, type Preference } from './index.ts'

export function LanguagePicker() {
  useLocale()
  return (
    <label className="language-picker">
      <span>
        <Languages size={17} aria-hidden="true" />
        {t('settings.displayLanguage')}
      </span>
      <select value={preference()} onChange={(event) => setPreference(event.target.value as Preference)}>
        <option value="auto">{t('program.followBrowserLanguage')}</option>
        <option lang="ko" value="ko">
          한국어
        </option>
        <option lang="en" value="en">
          English
        </option>
        <option lang="ja" value="ja">
          日本語
        </option>
      </select>
    </label>
  )
}
