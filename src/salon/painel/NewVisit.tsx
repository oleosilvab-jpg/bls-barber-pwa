import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { brl, dur, errorMessage, fmtPhone, onlyDigits, spToIso, type MySalon } from '../lib'
import { Err, Modal, usePros, useServices } from './ui'

type Client = { id: string; name: string; phone: string }
type Item = { service_id: string; professional_id: string | null }

/** Agendamento feito pelo salão (gestor) ou pelo profissional na própria agenda. O banco confere permissão e conflitos. */
export default function NewVisit({ salon, scope, date: d0, onClose, onDone }: { salon: MySalon; scope: 'org' | 'mine'; date: string; onClose: () => void; onDone: (date: string) => void }) {
  const orgId = salon.organization_id
  const { pros } = usePros(orgId)
  const { svcs, links } = useServices(orgId)
  const [clients, setClients] = useState<Client[]>([])
  const [q, setQ] = useState('')
  const [client, setClient] = useState<Client | null>(null)
  const [newC, setNewC] = useState<{ name: string; phone: string } | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [mode, setMode] = useState<'sequence' | 'parallel'>('sequence')
  const [date, setDate] = useState(d0)
  const [time, setTime] = useState('09:00')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const mine = scope === 'mine' ? salon.professional_id : null

  useEffect(() => {
    supabase.from('clients').select('id, name, phone').eq('organization_id', orgId).order('name').limit(1000)
      .then(({ data }) => setClients((data ?? []) as Client[]))
  }, [orgId])

  const active = svcs.filter((s) => s.active)
  const eligible = (sid: string) => {
    const l = links.filter((x) => x.service_id === sid).map((x) => x.professional_id)
    return pros.filter((p) => p.active && (l.length === 0 || l.includes(p.id)))
  }
  const found = q.trim() ? clients.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()) || c.phone.includes(onlyDigits(q))).slice(0, 8) : []
  const svc = (id: string) => svcs.find((s) => s.id === id)
  const total = items.reduce((t, i) => t + Number(svc(i.service_id)?.price ?? 0), 0)

  function toggle(id: string) {
    setItems((cur) => cur.some((i) => i.service_id === id) ? cur.filter((i) => i.service_id !== id) : cur.length >= 6 ? cur : [...cur, { service_id: id, professional_id: mine }])
  }

  async function save() {
    setBusy(true); setErr(null)
    try {
      let c = client
      if (!c && newC) {
        const { data, error } = await supabase.rpc('create_salon_client_v1', { p_organization_id: orgId, p_name: newC.name, p_phone: onlyDigits(newC.phone), p_email: null })
        if (error) throw error
        c = { id: (data as { id: string }).id, name: newC.name, phone: onlyDigits(newC.phone) }
      }
      if (!c) throw new Error('Escolha ou cadastre o cliente.')
      if (!items.length) throw new Error('Escolha pelo menos um serviço.')
      const { error } = await supabase.rpc('create_salon_manual_visit_v1', {
        p_organization_id: orgId, p_client_id: c.id, p_starts_at: spToIso(date, time), p_items: items,
        p_mode: items.length > 1 ? mode : 'sequence', p_notes: notes.trim() || null,
      })
      if (error) throw error
      onDone(date)
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Novo agendamento" onClose={onClose}>
      <h3>Cliente</h3>
      {client ? (
        <div className="card row"><span>{client.name} · <span className="muted">{fmtPhone(client.phone)}</span></span><button className="btn sm ghost" onClick={() => setClient(null)}>Trocar</button></div>
      ) : newC ? (
        <div className="stack tight">
          <div className="grid2">
            <label>Nome<input value={newC.name} onChange={(e) => setNewC({ ...newC, name: e.target.value })} /></label>
            <label>WhatsApp<input inputMode="tel" value={fmtPhone(newC.phone)} onChange={(e) => setNewC({ ...newC, phone: onlyDigits(e.target.value) })} /></label>
          </div>
          <button className="btn sm ghost" onClick={() => setNewC(null)}>Buscar cliente cadastrado</button>
        </div>
      ) : (
        <div className="stack tight">
          <input placeholder="Buscar por nome ou telefone" value={q} onChange={(e) => setQ(e.target.value)} />
          {found.map((c) => <button key={c.id} className="card pick" onClick={() => setClient(c)}>{c.name} · <span className="muted">{fmtPhone(c.phone)}</span></button>)}
          <button className="btn sm" onClick={() => setNewC({ name: q.replace(/\d/g, '').trim(), phone: onlyDigits(q) })}>Cadastrar cliente novo</button>
        </div>
      )}

      <h3>Serviços</h3>
      {active.length === 0 ? <p className="muted small">Cadastre os serviços do salão primeiro.</p> : (
        <div className="chips wrap" style={{ flexWrap: 'wrap' }}>
          {active.map((s) => <button key={s.id} className={'chip' + (items.some((i) => i.service_id === s.id) ? ' on' : '')} onClick={() => toggle(s.id)}>{s.name} · {dur(s.duration_minutes)}</button>)}
        </div>
      )}
      {!mine && items.map((i) => (
        <label key={i.service_id}>{svc(i.service_id)?.name}
          <select value={i.professional_id ?? ''} onChange={(e) => setItems(items.map((x) => x.service_id === i.service_id ? { ...x, professional_id: e.target.value || null } : x))}>
            <option value="">Qualquer profissional livre</option>
            {eligible(i.service_id).map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
          </select>
        </label>
      ))}
      {items.length > 1 && !mine && (
        <div className="chips">
          <button className={'chip' + (mode === 'sequence' ? ' on' : '')} onClick={() => setMode('sequence')}>Um depois do outro</button>
          <button className={'chip' + (mode === 'parallel' ? ' on' : '')} onClick={() => setMode('parallel')}>Ao mesmo tempo</button>
        </div>
      )}

      <div className="grid2">
        <label>Dia<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label>Início<input type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} /></label>
      </div>
      <label>Observação<textarea maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      {items.length > 0 && <p className="small">Total: <b>{brl(total)}</b></p>}
      <Err e={err} />
      <button className="btn primary block" disabled={busy} onClick={save}>{busy ? 'Salvando…' : 'Agendar'}</button>
      <p className="small muted">O horário só é gravado se a profissional estiver livre e dentro do expediente.</p>
    </Modal>
  )
}
