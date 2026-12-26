import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { costDisplay, type CostDisplaySettings } from '../../../shared/models/costDisplay.ts'

import { t, useLocale } from '../../i18n/index.ts'

const CostDisplay = createContext<ReturnType<typeof costDisplay> | undefined>(undefined)

export function CostDisplayProvider({
  value,
  children,
}: {
  value?: CostDisplaySettings
  children: ReactNode
}) {
  const language = useLocale()
  const display = useMemo(() => costDisplay(value, t, language), [value, language])
  return <CostDisplay.Provider value={display}>{children}</CostDisplay.Provider>
}

export function useCostDisplay() {
  const display = useContext(CostDisplay)
  return display ?? costDisplay(undefined, t)
}
