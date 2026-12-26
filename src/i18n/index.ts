import { useSyncExternalStore } from 'react'
import { readDevicePreference, saveDevicePreference } from '../shared/devicePreferences.ts'
import { providers, type Provider } from '../../shared/types.ts'
import type { MessageKey } from '../../shared/i18n.ts'
import ko from '../../shared/i18n/ko.json' with { type: 'json' }
import en from '../../shared/i18n/en.json' with { type: 'json' }
import ja from '../../shared/i18n/ja.json' with { type: 'json' }
import { formatLegacyMessage } from './messages.ts'

export type { MessageKey } from '../../shared/i18n.ts'

export type Language = 'ko' | 'en' | 'ja'
export type Preference = Language | 'auto'

export function resolveLanguage(choice: Preference, languages: readonly string[]): Language {
  if (choice !== 'auto') return choice
  for (const tag of languages) {
    const language = tag.toLowerCase().split(/[-_]/, 1)[0]
    if (language === 'ko' || language === 'en' || language === 'ja') return language
  }
  return 'ko'
}

const locales = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP' } as const
const preferenceKey = 'echo.ui.language'
let choice: Preference = 'auto'
let active: Language = 'ko'
const listeners = new Set<() => void>()

function validChoice(value: unknown): Preference {
  return value === 'en' || value === 'ja' || value === 'ko' ? value : 'auto'
}

function activate(next: Preference) {
  const browser = typeof window === 'undefined' ? undefined : window.navigator
  const language = resolveLanguage(
    next,
    browser?.languages?.length ? browser.languages : [browser?.language ?? ''],
  )
  const changed = choice !== next || active !== language
  choice = next
  active = language
  if (typeof document !== 'undefined') {
    document.documentElement.lang = language
    document.title = t('app.title')
  }
  if (changed) for (const listener of listeners) listener()
}

// Only display preferences belong here. Never send the locale to a model or
// store it with the profile shared by the desktop and its paired browsers.
export function startLanguage() {
  activate(validChoice(readDevicePreference(preferenceKey)))
  const languageChanged = () => {
    if (choice === 'auto') activate('auto')
  }
  const storageChanged = (event: StorageEvent) => {
    if (event.key === preferenceKey || event.key === null) activate(validChoice(event.newValue))
  }
  window.addEventListener('languagechange', languageChanged)
  window.addEventListener('storage', storageChanged)
  return () => {
    window.removeEventListener('languagechange', languageChanged)
    window.removeEventListener('storage', storageChanged)
  }
}

export function setPreference(next: Preference) {
  activate(validChoice(next))
  saveDevicePreference(preferenceKey, choice)
}

export const locale = () => locales[active]
export const preference = () => choice

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useLocale() {
  useSyncExternalStore(
    subscribe,
    () => choice + active,
    () => 'autoko',
  )
  return locale()
}

export const dictionaries = { ko, en, ja } satisfies Record<Language, Record<MessageKey, string>>

export function t(key: MessageKey, ...args: unknown[]): string {
  const template = dictionaries[active][key] ?? ko[key]
  if (!args.length) return template
  return template.replace(/\{(\d+)\}/g, (match, position) =>
    Number(position) < args.length ? String(args[Number(position)]) : match,
  )
}

export function providerName(provider: Provider) {
  return provider === 'custom' ? t('common.openAiCompatible') : providers[provider]
}

// API failures and historical records can predate semantic IDs. Never pass
// ordinary UI copy, authored content or arbitrary user text through this path.
export function localizeMessage(source: string): string
export function localizeMessage<T extends string | null | undefined>(source: T): T extends string ? string : T
export function localizeMessage(source: string | null | undefined) {
  if (!source || active === 'ko') return source
  return formatLegacyMessage(source, t)
}
