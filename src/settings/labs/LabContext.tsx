import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { labValues, type LabId } from '../../../labs/registry.ts'
import type { Prefs, Settings } from '../../../shared/types.ts'

const ActiveLabs = createContext(labValues())

// Only publish saved switches. The settings form owns its separate draft.
type Props = { settings: Settings; prefs?: Prefs; children: ReactNode }

export function LabProvider({ settings, prefs, children }: Props) {
  const values = useMemo(() => labValues(settings, prefs), [settings, prefs])
  return <ActiveLabs value={values}>{children}</ActiveLabs>
}

export function useLab(id: LabId) {
  return useContext(ActiveLabs)[id]
}
