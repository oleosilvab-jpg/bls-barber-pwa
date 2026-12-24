import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// O plugin PWA injeta o manifesto e o registro do service worker do app do cliente em todas as páginas.
// Na página das barbearias tiramos isso: ela tem manifesto próprio e registra o mesmo sw.js da raiz.
const partnerPage: Plugin = {
  name: 'bls-partner-page',
  enforce: 'post',
  transformIndexHtml: {
    order: 'post',
    handler(html, ctx) {
      if (!/barbearia|adm|exclusive|salon/.test(ctx.path)) return html
      return html
        .replace(/<link rel="manifest" href="\.\/manifest\.webmanifest">(?=<script id="vite-plugin-pwa)/, '')
        .replace(/<script id="vite-plugin-pwa:register-sw"[^>]*><\/script>/, '')
    },
  },
}

export default defineConfig({
  base: './',
  // Partes opcionais do jsPDF (HTML e SVG) que o dossiê não usa.
  resolve: { alias: Object.fromEntries(['html2canvas', 'dompurify', 'canvg'].map((m) => [m, new URL('./src/lib/vazio.ts', import.meta.url).pathname])) },
  build: {
    rollupOptions: {
      // index.html = app do cliente; barbearia/index.html = app das barbearias (cadastro + painel); salon/index.html = BLS Salon PRO
      input: { main: 'index.html', barbearia: 'barbearia/index.html', adm: 'adm/index.html', exclusive: 'exclusive/index.html', salon: 'salon/index.html' },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/cliente/favicon.ico', 'icons/cliente/favicon-32.png', 'icons/cliente/apple-touch-icon.png'],
      manifest: {
        name: 'BLS Barber',
        short_name: 'BLS Barber',
        description: 'A barbearia mais próxima de você: encontre barbearias e barbeiros a domicílio e agende seu corte',
        lang: 'pt-BR',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        start_url: './',
        scope: './',
        icons: [
          // Ícones só do app do cliente; PRO, Exclusive e ADM têm os seus em /icons/<app>/
          { src: '/icons/cliente/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/cliente/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/cliente/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [/^\/auth/, /^\/modelos\//, /^\/(barbearia|adm|exclusive|salon)(\/|$)/],
        globIgnores: ['**/jspdf*'], // só carrega quando alguém baixa o dossiê
        runtimeCaching: [],
      },
    }),
    partnerPage,
  ],
})
