import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { ErrorBoundary } from './ui'
import './styles.css'
import { watchPrefs } from './lib/prefs'

watchPrefs()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ErrorBoundary label="Map Studio hit an error"><App /></ErrorBoundary>
    </BrowserRouter>
  </StrictMode>,
)
