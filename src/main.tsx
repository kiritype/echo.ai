import { createRoot } from 'react-dom/client'
import './app/styles.ts'
import { App } from './app/App.tsx'
import { ProgramProvider } from './app/Program.tsx'
import { SecurityBoundary, startSession } from './settings/security/Security.tsx'

createRoot(document.getElementById('root')!).render(
  <SecurityBoundary initial={startSession()}>
    <ProgramProvider>
      <App />
    </ProgramProvider>
  </SecurityBoundary>,
)
