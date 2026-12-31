import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary message="Noe gikk galt i appen. Last siden på nytt. Lagrede prosjekter er ikke borte.">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
