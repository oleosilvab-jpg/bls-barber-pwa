import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { brl, errorMessage, fmtDateTime, fmtPhone, onlyDigits, STATUS, whatsappLink, type MySalon } from '../lib'
import { Err, Modal } from './ui'

type Client = { id: string; name: string; phone: string; email: string | null; created_at: string }
type Visit = { id: string; starts_at: string; status: string; total_price: number }

/** Clientes do salão (gestor vê todos; profissional vê só os seus, pela regra do banco). */
export default function Clients({ salon, scope }: { salon: MySalon; scope: 'org' | 'mine' }) {
  const orgId = salon.organization_id
  const [list, setList] = useState<Client[] | null>(null)
  const [q, setQ] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [form, setForm] = useState<{ name: string; phone: string; email: string } | null>(null)
  const [open, setOpen] = useState<Client | null>(null)
  const [visits, setVisits] = useState<Visit[] | null>(null)
  const canCreate = scope === 'org' || salon.permissions?.manage_own_clients !== false

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('clients').select('id, name, phone, email, created_at').eq('organization_id', orgId).order('name').limit(2000)
    if (error) setErr(errorMessage(error))
    setList((data ?? []) as Client[])
  }, [orgId])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!open) { setVisits(null); return }
    supabase.from('visits').select('id, starts_at, status, total_price').eq('organization_id', orgId).eq('client_id', open.id).order('starts_at', { ascending: false }).limit(50)
      .then(({ data }) => setVisits((data ?? []) as Visit[]))
  }, [open, orgId])

  async function create() {
    if (!form) return
    setErr(null)
    const { data, error } = await supabase.rpc('create_salon_client_v1', { p_organization_id: orgId, p_name: form.name, p_phone: onlyDigits(form.phone), p_email: form.email.trim() || null })
    if (error) { setErr(errorMessage(error)); return }
    if ((data as { existing?: boolean }).existing) setErr('Já existe cliente com esse telefone. Ele foi mantido como estava.')
    setForm(null); load()
  }

  const t = q.trim().toLowerCase()
  const shown = (list ?? []).filter((c) => !t || c.name.toLowerCase().includes(t) || (onlyDigits(t) && c.phone.includes(onlyDigits(t))))
  const done = (visits ?? []).filter((v) => v.status === 'completed')

  return (
    <div className="stack">
      <div className="row wrap"><h1>{scope === 'org' ? 'Clientes' : 'Meus clientes'}</h1>{canCreate && <button className="btn accent" onClick={() => setForm({ name: '', phone: '', email: '' })}>Novo cliente</button>}</div>
      <input placeholder="Buscar por nome ou telefone" value={q} onChange={(e) => setQ(e.target.value)} />
      <Err e={err} />
      {list === null ? <div className="card sk" /> : shown.length === 0 ? <p className="muted">Nenhum cliente encontrado.</p> : (
        <div className="stack tight">
          <p className="small muted">{shown.length} {shown.length === 1 ? 'cliente' : 'clientes'}</p>
          {shown.slice(0, 200).map((c) => (
            <button key={c.id} className="card pick row" onClick={() => setOpen(c)}>
              <span><b>{c.name}</b><br /><span className="small muted">{fmtPhone(c.phone)}</span></span>
              <span className="small muted">Ver histórico</span>
            </button>
          ))}
        </div>
      )}
      {open && (
        <Modal title={open.name} onClose={() => setOpen(null)}>
          <p className="small muted">{fmtPhone(open.phone)}{open.email ? ` · ${open.email}` : ''}</p>
          <a className="btn sm" href={whatsappLink(open.phone, `Olá, ${open.name}! Aqui é do ${salon.name}.`)} target="_blank" rel="noreferrer">Chamar no WhatsApp</a>
          <h3>Histórico</h3>
          {visits === null ? <div className="card sk" /> : visits.length === 0 ? <p className="small muted">Nenhum atendimento ainda.</p> : (
            <>
              <p className="small">{done.length} {done.length === 1 ? 'atendimento concluído' : 'atendimentos concluídos'} · {brl(done.reduce((t, v) => t + Number(v.total_price), 0))}</p>
              {visits.map((v) => <div className="item-line" key={v.id}><span data-cap>{fmtDateTime(v.starts_at)}</span><span>{STATUS[v.status]} · {brl(Number(v.total_price))}</span></div>)}
            </>
          )}
        </Modal>
      )}
      {form && (
        <Modal title="Novo cliente" onClose={() => setForm(null)}>
          <label>Nome<input value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>WhatsApp<input inputMode="tel" value={fmtPhone(form.phone)} onChange={(e) => setForm({ ...form, phone: onlyDigits(e.target.value) })} /></label>
          <label>E-mail (opcional)<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <Err e={err} />
          <button className="btn primary block" disabled={form.name.trim().length < 2 || onlyDigits(form.phone).length < 10} onClick={create}>Salvar</button>
        </Modal>
      )}
    </div>
  )
}
