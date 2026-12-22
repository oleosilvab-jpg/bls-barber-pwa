import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import './salon.css'
import SalonApp from './SalonApp'
import { AuthProvider } from '../auth'
import AvisoNovaVersao from '../lib/AvisoNovaVersao'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <AuthProvider>
        <SalonApp />
        <AvisoNovaVersao />
      </AuthProvider>
    </HashRouter>
  </StrictMode>,
)

// Mesmo service worker da raiz (cobre /salon/); o manifesto do Salon é o próprio.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {}) })
}
