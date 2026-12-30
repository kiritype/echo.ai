import type { Prefs, Room } from '../../../shared/types.ts'
import { defaultParagraphSpacing } from '../../../shared/chat/reading.ts'
import { sameValue } from '../../../shared/sameValue.ts'
import { comparableModels } from '../../shared/modelDraft.ts'

type Draft = Pick<Room, 'prefs' | 'title' | 'updated'>

// A cleared colour and a never-customised colour have the same effect.
function comparable(prefs: Prefs) {
  return {
    ...prefs,
    textColors: prefs.textColors ?? {},
    fontFamily: prefs.fontFamily ?? 'pretendard',
    paragraphSpacing: prefs.paragraphSpacing ?? defaultParagraphSpacing,
    showMessageImages: prefs.showMessageImages ?? true,
    loreVariables: prefs.loreVariables ?? {},
    labs: Object.fromEntries(Object.entries(prefs.labs ?? {}).filter(([, v]) => v != null)),
    flex: prefs.flex ?? {},
    searchChat: prefs.searchChat ?? false,
    continuePrompt: prefs.continuePrompt ?? null,
    vertexSearchChat: prefs.vertexSearchChat ?? false,
    openRouterSearchChat: prefs.openRouterSearchChat ?? false,
    autoRegisterCharacters: prefs.autoRegisterCharacters ?? true,
  }
}

export function sessionDraft(room: Draft, draft: Draft | undefined, patch: Partial<Prefs>, title?: string) {
  const before = draft ?? room
  const next = {
    updated: before.updated,
    title: title ?? before.title,
    prefs: { ...before.prefs, ...patch },
  }
  // Keep the original snapshot even when there are other edits, so a later
  // save or concurrent change does not treat a reverted picker as a model edit.
  if (
    patch.models &&
    room.prefs.models &&
    sameValue(comparableModels(patch.models), comparableModels(room.prefs.models))
  )
    next.prefs.models = room.prefs.models
  if (room.title === next.title && sameValue(comparable(room.prefs), comparable(next.prefs))) return
  return next
}
