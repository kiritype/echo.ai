import { createRoot } from 'react-dom/client'
import './app/styles.ts'
import { App } from './app/App.tsx'
import { ProgramProvider } from './app/Program.tsx'
import { SecurityBoundary, startSession } from './settings/security/Security.tsx'
import { startLanguage, useLocale } from './i18n/index.ts'

const stopLanguage = startLanguage()
if (import.meta.hot) import.meta.hot.dispose(stopLanguage)
const initial = startSession()

function Root() {
  useLocale()
  return (
    <SecurityBoundary initial={initial}>
      <ProgramProvider>
        <App />
      </ProgramProvider>
    </SecurityBoundary>
  )
}

createRoot(document.getElementById('root')!).render(<Root />)
