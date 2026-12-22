import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { bookingLink, errorMessage, fmtPhone, onlyDigits, type MySalon } from '../lib'
import { Err } from './ui'

type Org = { name: string; address: string | null; phone: string | null; city: string | null; region: string | null; approval_status: string; listed: boolean }
type Settings = { id: string; approval_required: boolean; slot_interval_minutes: number; min_booking_notice_minutes: number; max_advance_days: number }

export default function SalonSettings({ salon }: { salon: MySalon }) {
  const orgId = salon.organization_id
  const [org, setOrg] = useState<Org | null>(null)
  const [st, setSt] = useState<Settings | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('organizations').select('name, address, phone, city, region, approval_status, listed').eq('id', orgId).single().then(({ data }) => setOrg(data as Org))
    supabase.from('app_settings').select('id, approval_required, slot_interval_minutes, min_booking_notice_minutes, max_advance_days').eq('organization_id', orgId).maybeSingle().then(({ data }) => setSt(data as Settings | null))
  }, [orgId])

  async function saveOrg() {
    if (!org) return
    setErr(null); setOk(null)
    const { error } = await supabase.from('organizations').update({
      name: org.name.trim(), address: org.address?.trim() || null, phone: onlyDigits(org.phone ?? '') || null, city: org.city?.trim() || null, region: org.region?.trim() || null,
    }).eq('id', orgId)
    if (error) setErr(errorMessage(error)); else setOk('Dados do salão salvos.')
  }
  async function saveSettings() {
    if (!st) return
    setErr(null); setOk(null)
    const { error } = await supabase.from('app_settings').update({
      approval_required: st.approval_required, slot_interval_minutes: st.slot_interval_minutes,
      min_booking_notice_minutes: st.min_booking_notice_minutes, max_advance_days: st.max_advance_days,
    }).eq('id', st.id)
    if (error) setErr(errorMessage(error)); else setOk('Regras de agendamento salvas.')
  }

  if (!org) return <div className="card sk" />
  const link = bookingLink(salon.slug)
  const live = org.approval_status === 'approved' && org.listed

  return (
    <div className="stack">
      <h1>Salão</h1>
      <div className="card stack tight">
        <h2>Link de agendamento</h2>
        <input readOnly value={link} onFocus={(e) => e.target.select()} />
        <div className="actions">
          <button className="btn sm" onClick={() => navigator.clipboard?.writeText(link)}>Copiar link</button>
          <a className="btn sm" href={link} target="_blank" rel="noreferrer">Abrir</a>
        </div>
        {org.approval_status !== 'approved'
          ? <p className="note">O salão está aguardando a aprovação da equipe BLS. Até lá, só a sua equipe vê a página de agendamento.</p>
          : !live ? <p className="small muted">O salão está aprovado, mas ainda não aparece na busca de salões.</p> : <p className="small muted">O salão aparece na busca de salões.</p>}
      </div>

      <div className="card stack tight">
        <h2>Dados do salão</h2>
        <label>Nome<input value={org.name} maxLength={80} onChange={(e) => setOrg({ ...org, name: e.target.value })} /></label>
        <label>Endereço<input value={org.address ?? ''} maxLength={200} onChange={(e) => setOrg({ ...org, address: e.target.value })} /></label>
        <div className="grid2">
          <label>Bairro<input value={org.region ?? ''} maxLength={80} onChange={(e) => setOrg({ ...org, region: e.target.value })} /></label>
          <label>Cidade<input value={org.city ?? ''} maxLength={80} onChange={(e) => setOrg({ ...org, city: e.target.value })} /></label>
        </div>
        <label>Telefone / WhatsApp<input inputMode="tel" value={fmtPhone(org.phone ?? '')} onChange={(e) => setOrg({ ...org, phone: onlyDigits(e.target.value) })} /></label>
        <button className="btn primary" onClick={saveOrg}>Salvar dados</button>
      </div>

      {st && (
        <div className="card stack tight">
          <h2>Regras de agendamento online</h2>
          <label className="inline"><input type="checkbox" checked={st.approval_required} onChange={(e) => setSt({ ...st, approval_required: e.target.checked })} />Eu confirmo cada pedido antes (aprovação manual)</label>
          <p className="small muted">{st.approval_required ? 'Os pedidos chegam como “aguardando confirmação”.' : 'Os pedidos online entram já confirmados na agenda.'}</p>
          <div className="grid2">
            <label>Intervalo entre horários
              <select value={st.slot_interval_minutes} onChange={(e) => setSt({ ...st, slot_interval_minutes: Number(e.target.value) })}>
                {[5, 10, 15, 20, 30, 60].map((n) => <option key={n} value={n}>{n} min</option>)}
              </select>
            </label>
            <label>Antecedência mínima
              <select value={st.min_booking_notice_minutes} onChange={(e) => setSt({ ...st, min_booking_notice_minutes: Number(e.target.value) })}>
                {[0, 30, 60, 120, 240, 720, 1440, 2880].map((n) => <option key={n} value={n}>{n === 0 ? 'Nenhuma' : n < 60 ? `${n} min` : n < 1440 ? `${n / 60} h` : `${n / 1440} dia(s)`}</option>)}
              </select>
            </label>
          </div>
          <label>Agenda aberta até (dias à frente)<input type="number" min={1} max={365} value={st.max_advance_days} onChange={(e) => setSt({ ...st, max_advance_days: Number(e.target.value) })} /></label>
          <button className="btn primary" onClick={saveSettings}>Salvar regras</button>
        </div>
      )}
      <Err e={err} />
      {ok && <p className="okmsg">{ok}</p>}
    </div>
  )
}
