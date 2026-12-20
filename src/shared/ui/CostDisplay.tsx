import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { costDisplay, type CostDisplaySettings } from '../../../shared/models/costDisplay.ts'

const CostDisplay = createContext(costDisplay())

export function CostDisplayProvider({
  value,
  children,
}: {
  value?: CostDisplaySettings
  children: ReactNode
}) {
  const display = useMemo(() => costDisplay(value), [value])
  return <CostDisplay.Provider value={display}>{children}</CostDisplay.Provider>
}

export function useCostDisplay() {
  return useContext(CostDisplay)
}
