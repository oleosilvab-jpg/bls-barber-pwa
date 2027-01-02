/**
 * Endereços dos apps das clientes, para a cliente ir da busca de barbearias para a de salões e vice-versa.
 * Na Vercel, VITE_SALON_CLIENT_URL (ex.: https://bls-salon.vercel.app) e VITE_BARBER_CLIENT_URL apontam os sites próprios;
 * sem elas, usa os endereços que já existem (Salon em /salon/ no site do Barber).
 */
const env = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\/+$/, '') + '/' : null)

export function salonClientUrl(): string {
  return env(import.meta.env.VITE_SALON_CLIENT_URL) ?? location.origin + '/salon/'
}

export function barberClientUrl(): string {
  return env(import.meta.env.VITE_BARBER_CLIENT_URL)
    ?? (location.pathname.startsWith('/salon') ? location.origin + '/' : 'https://bls-barber-pro.vercel.app/')
}
