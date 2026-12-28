import type { RoomModels, Settings } from '../../shared/types.ts'

// Model pickers explicitly set false when switching routes. Older and freshly
// initialized configurations omit the same unchecked option.
export function comparableModels(settings: Settings | RoomModels) {
  return {
    ...settings,
    chat: { ...settings.chat, disableReasoning: settings.chat.disableReasoning ?? false },
    memory: { ...settings.memory, disableReasoning: settings.memory.disableReasoning ?? false },
  }
}
