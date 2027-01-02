// Demonstração dos apps, aberta pelo ADM (aba Apps) com ?demo=<visão> no endereço.
// O app é o mesmo, mas fala com um servidor de mentira no próprio aparelho (src/demo): nada sai para o Supabase.
// Este arquivo precisa ser carregado antes de quem lê o localStorage ao abrir; por isso esses módulos o importam.

/** Quem está usando o app na demonstração. */
export const VISOES = ['cliente', 'pro', 'exclusive', 'white', 'white-painel', 'salon', 'salon-pro', 'salon-profissional'] as const
export type Visao = (typeof VISOES)[number]

const noNavegador = typeof window !== 'undefined' && typeof location !== 'undefined'
const pedida = noNavegador ? new URLSearchParams(location.search).get('demo') : null
export const DEMO: Visao | null = VISOES.find((v) => v === pedida) ?? null

/** Endereço que não existe: mesmo que alguma chamada escape do servidor de mentira, ela não chega ao banco. */
export const DEMO_URL = 'https://demonstracao.invalid'

const BANCO = 'bls-demo-banco', ARQUIVOS = 'bls-demo-arquivos'
// O armazenamento de verdade da aba. As visões dividem este banco: o pedido feito como cliente aparece para o profissional.
const real = noNavegador ? window.sessionStorage : null

export const lerBancoDemo = (): string | null => { try { return real?.getItem(BANCO) ?? null } catch { return null } }
export function gravarBancoDemo(v: string) { try { real?.setItem(BANCO, v) } catch { /* sem espaço: vale até fechar a tela */ } }
/** Volta aos dados de exemplo do começo. Usado pelo ADM. */
export function recomecarDemo() { real?.removeItem(BANCO); real?.removeItem(ARQUIVOS) }

let arquivos: Record<string, string> = {}
const lerArquivos = () => { try { arquivos = { ...arquivos, ...JSON.parse(real?.getItem(ARQUIVOS) ?? '{}') } } catch { /* segue com os da memória */ } return arquivos }
export function guardarArquivoDemo(caminho: string, dataUrl: string) {
  lerArquivos()[caminho] = dataUrl
  try { real?.setItem(ARQUIVOS, JSON.stringify(arquivos)) } catch { /* sem espaço: a foto vale até fechar a tela */ }
}

const svg = (corpo: string, fundo: string) => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 100 100"><rect width="100" height="100" fill="${fundo}"/>${corpo}</svg>`)
const CORES = ['#33475b', '#5b4636', '#3f5a4b', '#5a3d52', '#4a4a5e', '#6a5230']
/** Logo com que o White Label começa, até trocarem no painel. */
export const LOGO_WHITE = 'logo/bls-barber-salon'
/** Desenho no lugar das fotos: "logo/DE/2a9d8f" é uma marca com letras; o resto é uma pessoa desenhada, sempre a mesma para o mesmo caminho. */
function desenho(caminho: string): string {
  if (caminho === LOGO_WHITE) return '/icons/white/icon-512.png'
  const [tipo, letras, cor] = caminho.split('/')
  if (tipo === 'logo') return svg(`<circle cx="50" cy="50" r="42" fill="none" stroke="#fff" stroke-width="2.5"/><text x="50" y="63" font-size="36" font-weight="700" text-anchor="middle" fill="#fff" font-family="Georgia,serif">${letras}</text>`, '#' + cor)
  let h = 7
  for (const c of caminho) h = (h * 31 + c.charCodeAt(0)) >>> 0
  const pele = ['#f1d3b3', '#c98f62', '#8d5a3a', '#e2b48c'][h % 4], cabelo = ['#1d1410', '#3b261a', '#2b2b2b', '#6b4423'][(h >> 3) % 4]
  const barba = (h >> 5) % 2 ? `<path d="M33 48q1 22 17 23q16-1 17-23q-4 9-17 9t-17-9" fill="${cabelo}"/>` : ''
  const topo = [`<path d="M31 40q-1-23 19-23t19 23q-5-13-19-13t-19 13" fill="${cabelo}"/>`, `<path d="M32 38q0-26 22-24q16 2 14 24q-4-9-12-11q-14 1-24 11" fill="${cabelo}"/>`,
    `<path d="M32 36q0-19 18-19t18 19l-4-6H36z" fill="${cabelo}"/>`][(h >> 7) % 3]
  return svg(`<path d="M14 100a36 30 0 0 1 72 0" fill="#1b1b1f"/><rect x="43" y="58" width="14" height="16" fill="${pele}"/><ellipse cx="50" cy="44" rx="18" ry="22" fill="${pele}"/>${topo}${barba}`, CORES[h % CORES.length])
}
/** Foto da demonstração: a que a pessoa enviou agora ou um desenho. */
export const arquivoDemo = (caminho: string) => lerArquivos()[caminho] ?? desenho(caminho)

/** Endereço do mesmo app sem sair da demonstração. */
export const VISAO_URL: Record<Visao, string> = {
  cliente: '/?demo=cliente#/', pro: '/barbearia/?demo=pro', exclusive: '/exclusive/?demo=exclusive',
  white: '/?demo=white#/', 'white-painel': '/barbearia/?demo=white-painel',
  salon: '/salon/?demo=salon', 'salon-pro': '/salon/?demo=salon-pro', 'salon-profissional': '/salon/?demo=salon-profissional',
}

/** Pessoas fictícias que usam cada visão. */
export const USUARIOS = {
  'u-cliente': { nome: 'Carlos Exemplo', email: 'cliente@exemplo.invalid' }, 'u-pro': { nome: 'André Modelo', email: 'dono@exemplo.invalid' },
  'u-exclusive': { nome: 'Rafael Modelo', email: 'domicilio@exemplo.invalid' }, 'u-white': { nome: 'Diego Exemplo', email: 'whitelabel@exemplo.invalid' },
  'u-salao': { nome: 'Marina Modelo', email: 'salao@exemplo.invalid' }, 'u-profissional': { nome: 'Bianca Modelo', email: 'profissional@exemplo.invalid' },
} as const
const QUEM: Record<Visao, keyof typeof USUARIOS> = {
  cliente: 'u-cliente', white: 'u-cliente', salon: 'u-cliente', pro: 'u-pro', exclusive: 'u-exclusive', 'white-painel': 'u-white', 'salon-pro': 'u-salao', 'salon-profissional': 'u-profissional',
}
export const EU = DEMO ? QUEM[DEMO] : 'u-cliente'
export const usuarioDemo = () => ({
  id: EU, email: USUARIOS[EU].email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: { full_name: USUARIOS[EU].nome }, created_at: '2026-01-01T00:00:00Z',
})
export function sessaoDemo() {
  const exp = Math.floor(Date.now() / 1000) + 30 * 86400
  const jwt = [{ alg: 'HS256', typ: 'JWT' }, { sub: EU, exp }].map((x) => btoa(JSON.stringify(x)).replace(/=+$/, '')).join('.') + '.demo'
  return { access_token: jwt, refresh_token: 'demo', token_type: 'bearer', expires_in: 30 * 86400, expires_at: exp, user: usuarioDemo() }
}

function memoria(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size }, key: (i) => [...m.keys()][i] ?? null, clear: () => m.clear(),
    getItem: (k) => m.get(String(k)) ?? null, setItem: (k, v) => { m.set(String(k), String(v)) }, removeItem: (k) => { m.delete(String(k)) },
  }
}

function aviso(texto: string) {
  document.getElementById('demo-aviso')?.remove()
  const d = document.createElement('div')
  d.id = 'demo-aviso'
  d.setAttribute('role', 'status')
  d.style.cssText = 'position:fixed;left:16px;right:16px;bottom:96px;margin:auto;max-width:420px;z-index:9999;background:#fff;color:#1b1b1b;padding:12px 16px;border-radius:10px;font:600 14px/1.4 system-ui,sans-serif;text-align:center;box-shadow:0 8px 30px rgba(0,0,0,.45)'
  d.textContent = texto
  document.body.append(d)
  setTimeout(() => d.remove(), 4500)
}

if (DEMO) {
  // O que o app guarda no aparelho (login, barbearia aberta, rascunhos) fica só na memória: não toca na conta de quem está vendo.
  for (const nome of ['localStorage', 'sessionStorage'] as const) Object.defineProperty(window, nome, { value: memoria(), configurable: true })
  localStorage.setItem('bls-demo-login', JSON.stringify(sessaoDemo())) // já abre com o login feito
  // Links para fora (WhatsApp, mapa, planilha) ou para o app de verdade não abrem.
  const fora = (href: string): string | null => {
    const u = new URL(href, location.href)
    if (u.protocol === 'blob:' || u.protocol === 'data:') return null
    if (/^(wa\.me|api\.whatsapp\.com)$/.test(u.hostname)) return 'Na demonstração, o WhatsApp não abre. No app de verdade, a conversa abre aqui com a mensagem pronta.'
    if (u.origin !== location.origin || !/^https?:$/.test(u.protocol)) return 'Na demonstração, este link não abre.'
    return u.pathname === location.pathname || u.pathname.startsWith('/modelos/') ? null : 'Na demonstração, este link não abre.'
  }
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    const motivo = a && fora(a.href)
    if (motivo) { e.preventDefault(); e.stopPropagation(); aviso(motivo) }
  }, true)
  window.open = (url) => { aviso(fora(String(url ?? '')) ?? 'Na demonstração, este link não abre.'); return null }
}
