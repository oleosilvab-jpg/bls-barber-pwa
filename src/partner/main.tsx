import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import '../index.css'
import './partner.css'
import '../tema-gestao.css'
import PartnerApp from './PartnerApp'
import { AuthProvider } from '../auth'
import AvisoNovaVersao from '../lib/AvisoNovaVersao'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <AuthProvider>
        <PartnerApp />
      </AuthProvider>
    </HashRouter>
    <AvisoNovaVersao />
  </StrictMode>,
)

// Mesmo service worker do app do cliente (fica na raiz do site e cobre /barbearia/).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {}) })
}
