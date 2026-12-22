import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabase'

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal stack" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="row"><h2>{title}</h2><button className="btn ghost sm" onClick={onClose} aria-label="Fechar">Fechar</button></div>
        {children}
      </div>
    </div>
  )
}

export type Pro = { id: string; display_name: string; active: boolean; user_id: string | null; professional_type: string }
export type Svc = {
  id: string; name: string; description: string | null; category_id: string | null; price: number; duration_minutes: number
  buffer_before_minutes: number; buffer_after_minutes: number; processing_offset_minutes: number | null; processing_minutes: number
  online_booking: boolean; active: boolean; sort_order: number
}
export type Cat = { id: string; name: string; sort_order: number; active: boolean }

/** Profissionais do salão (RLS: só membros leem). */
export function usePros(orgId: string) {
  const [pros, setPros] = useState<Pro[]>([])
  const load = useCallback(async () => {
    const { data } = await supabase.from('professionals').select('id, display_name, active, user_id, professional_type')
      .eq('organization_id', orgId).eq('professional_type', 'professional').order('display_name')
    setPros((data ?? []) as Pro[])
  }, [orgId])
  useEffect(() => { load() }, [load])
  return { pros, reload: load }
}

export function useServices(orgId: string) {
  const [svcs, setSvcs] = useState<Svc[]>([])
  const [cats, setCats] = useState<Cat[]>([])
  const [links, setLinks] = useState<{ service_id: string; professional_id: string }[]>([])
  const load = useCallback(async () => {
    const [s, c, l] = await Promise.all([
      supabase.from('services').select('id, name, description, category_id, price, duration_minutes, buffer_before_minutes, buffer_after_minutes, processing_offset_minutes, processing_minutes, online_booking, active, sort_order')
        .eq('organization_id', orgId).order('sort_order').order('name'),
      supabase.from('service_categories').select('id, name, sort_order, active').eq('organization_id', orgId).order('sort_order').order('name'),
      supabase.from('service_professionals').select('service_id, professional_id').eq('organization_id', orgId),
    ])
    setSvcs((s.data ?? []) as Svc[]); setCats((c.data ?? []) as Cat[]); setLinks((l.data ?? []) as { service_id: string; professional_id: string }[])
  }, [orgId])
  useEffect(() => { load() }, [load])
  return { svcs, cats, links, reload: load }
}

export function Err({ e }: { e: string | null }) { return e ? <p className="alert">{e}</p> : null }
