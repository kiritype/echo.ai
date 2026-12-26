import ko from './i18n/ko.json' with { type: 'json' }

export type MessageKey = keyof typeof ko

// Shared formatters can run on the server, which has no browser language.
export function defaultMessage(key: MessageKey): string {
  return ko[key]
}
