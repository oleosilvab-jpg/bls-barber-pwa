import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { salonClientUrl } from '../lib/siteLinks'

export { brl, todayISO, addDays, dayLabel, longDate, fmtDateTime, fmtTime, localDateOf, spToIso, onlyDigits, fmtPhone, whatsappLink, WEEKDAYS_LONG } from '../lib/format'
export { errorMessage } from '../lib/supabase'

export const STATUS: Record<string, string> = {
  pending: 'Aguardando confirmação',
  approved: 'Confirmado',
  rejected: 'Recusado',
  cancelled: 'Cancelado',
  completed: 'Concluído',
}

export type Product = 'barber_pro' | 'barber_exclusive' | 'salon_pro'

/** Salão da conta (get_my_organizations_v3, só segmento salon). */
export type MySalon = {
  organization_id: string; name: string; slug: string; segment: string; role: 'owner' | 'admin' | 'professional'
  professional_id: string | null; approval_status: string; listed: boolean; status: string; permissions: Record<string, boolean>
}

export type Account = {
  /** Produto profissional da conta. null = conta de cliente. Quem decide é o banco (get_my_product_v1). */
  product: Product | null
  salon: MySalon | null
}

/** Descobre a conta no banco; nada vem do app. */
export function useAccount(uid: string | undefined) {
  const [acc, setAcc] = useState<Account | null | undefined>(undefined)
  const load = useCallback(async () => {
    if (!uid) { setAcc(null); return }
    const [{ data: p }, { data: orgs }] = await Promise.all([
      supabase.rpc('get_my_product_v1'),
      supabase.rpc('get_my_organizations_v3'),
    ])
    const product = ((p as { product?: Product | null } | null)?.product ?? null)
    const salons = ((orgs ?? []) as MySalon[]).filter((o) => o.segment === 'salon')
    const salon = salons.find((o) => o.role === 'owner' || o.role === 'admin') ?? salons[0] ?? null
    setAcc({ product, salon })
  }, [uid])
  useEffect(() => { setAcc(undefined); load() }, [load])
  return { acc, reload: load }
}

export const isManager = (s: MySalon | null | undefined) => !!s && (s.role === 'owner' || s.role === 'admin')

// ------------------------------------------------------------------------------------------------
// Catálogo público do salão (get_salon_catalog_v1)
// ------------------------------------------------------------------------------------------------
export type PubService = { id: string; name: string; description: string | null; category_id: string | null; price: number; duration_minutes: number; professional_ids: string[] }
export type PubCatalog = {
  organization: { name: string; slug: string; city: string | null; region: string | null; address: string | null; phone: string | null }
  categories: { id: string; name: string }[]
  services: PubService[]
  professionals: { id: string; display_name: string; specialties: string[] }[]
}

export type Slot = { starts_at: string; local_time: string; ends_at: string; items: { service_id: string; professional_id: string; starts_at: string; ends_at: string }[] }

/** Duração em texto: 90 → "1h30". */
export function dur(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60), m = min % 60
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`
}

export function newKey(): string {
  return crypto.randomUUID()
}

/** Endereço do app do Salon: "/salon/" no site do Barber, ou a raiz no site próprio do Salon. */
export function salonBase(): string {
  return location.origin + (location.pathname.startsWith('/salon') ? '/salon/' : '/')
}

/**
 * Link público de agendamento do salão, para compartilhar com as clientes.
 * Usa o site das clientes (BLS Salon) quando VITE_SALON_CLIENT_URL está configurada na Vercel
 * (ex.: https://bls-salon.vercel.app); sem ela, o endereço em uso. Links antigos (/salon/#/s/...) continuam abrindo.
 */
export function bookingLink(slug: string): string {
  return `${import.meta.env.VITE_SALON_CLIENT_URL ? salonClientUrl() : salonBase()}#/s/${slug}`
}

/** Categorias sugeridas para começar (o salão pode criar as suas). */
export const SUGGESTED_CATEGORIES = ['Cabelo', 'Unhas', 'Estética', 'Maquiagem', 'Sobrancelhas e cílios']

/** Permissões do profissional do salão (private.salon_default_permissions). */
export const PERMISSIONS: { key: string; label: string }[] = [
  { key: 'manage_own_appointments', label: 'Agendar e mudar o status na própria agenda' },
  { key: 'manage_own_clients', label: 'Cadastrar os próprios clientes' },
  { key: 'view_clients', label: 'Ver os clientes que atende' },
  { key: 'block_own_hours', label: 'Bloquear horários na própria agenda' },
  { key: 'edit_own_hours', label: 'Editar o próprio horário de trabalho' },
  { key: 'view_own_reports', label: 'Ver o próprio relatório' },
]
export const DEFAULT_PERMISSIONS: Record<string, boolean> = {
  manage_own_appointments: true, manage_own_clients: true, view_clients: true, block_own_hours: true, edit_own_hours: false, view_own_reports: true,
}
