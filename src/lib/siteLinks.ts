/**
 * Endereços públicos dos apps BLS.
 * BLS Barber (clientes) tem endereço próprio; o do PRO fica para os profissionais (/barbearia/, /exclusive/, /adm/).
 * Os dois são o mesmo projeto na Vercel: quem separa são os redirecionamentos do vercel.json.
 * Em prévias e no computador de quem desenvolve, tudo continua no endereço aberto.
 */
export const SITE_CLIENTE = 'https://bls-barber.vercel.app'
export const SITE_PRO = 'https://bls-barber-pro.vercel.app'

/** Site do app do cliente (sem barra no fim), visto de qualquer app. */
export const siteCliente = (origin: string = location.origin) => (origin === SITE_PRO ? SITE_CLIENTE : origin)
/** Site dos apps profissionais (sem barra no fim), visto de qualquer app. */
export const sitePro = (origin: string = location.origin) => (origin === SITE_CLIENTE ? SITE_PRO : origin)

/*
 * Na Vercel, VITE_SALON_CLIENT_URL (ex.: https://bls-salon.vercel.app) e VITE_BARBER_CLIENT_URL apontam os sites próprios;
 * sem elas, usa os endereços que já existem (Salon em /salon/ no site do Barber).
 */
const env = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\/+$/, '') + '/' : null)

export function salonClientUrl(): string {
  return env(import.meta.env.VITE_SALON_CLIENT_URL) ?? location.origin + '/salon/'
}

export function barberClientUrl(): string {
  return env(import.meta.env.VITE_BARBER_CLIENT_URL)
    ?? (location.pathname.startsWith('/salon') ? siteCliente() : SITE_CLIENTE) + '/'
}
