import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import './index.css'
import './tema-gestao.css'
import App from './App.tsx'
import { AuthProvider } from './auth.tsx'
import AvisoNovaVersao from './lib/AvisoNovaVersao.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </HashRouter>
    <AvisoNovaVersao />
  </StrictMode>,
)
