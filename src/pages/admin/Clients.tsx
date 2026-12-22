import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import { fmtPhone, whatsappLink } from '../../lib/format'
import SheetButtons from '../../partner/adm/SheetButtons'
import ClientForm from './ClientForm'
import Modal from './Modal'
import { ResumoCard } from './VisagismoResumo'
import { resumosVisagismo, type VisagismoResumo } from '../../lib/visagismo'

type Client = {
  id: string; name: string; phone: string | null; email: string | null; neighborhood: string | null; city: string | null; created_at: string
  appointments: { starts_at: string; status: string }[] | null
}

const dateBR = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('pt-BR') : '—')

/** Clientes da barbearia: só quem já agendou aqui (o cliente entra na lista no primeiro agendamento). visagismo: mostra o resumo (não vale no espelho do ADM). */
export default function Clients({ org, visagismo }: { org: string; visagismo?: boolean }) {
  const [vis, setVis] = useState<VisagismoResumo[]>([])
  const [visDe, setVisDe] = useState<Client | null>(null)
  useEffect(() => { if (visagismo) resumosVisagismo(org).then(setVis, () => setVis([])) }, [org, visagismo])
  const [rows, setRows] = useState<Client[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    supabase.from('clients')
      .select('id, name, phone, email, neighborhood, city, created_at, appointments!appointments_client_id_fkey(starts_at, status)')
      .eq('organization_id', org).order('created_at', { ascending: false }).limit(1000)
      .then(({ data, error }) => { if (error) setError(errorMessage(error)); setRows((data ?? []) as Client[]) })
  }, [org, tick])

  const info = (c: Client) => {
    const ap = c.appointments ?? []
    const done = ap.filter((a) => a.status === 'completed').length
    const last = ap.map((a) => a.starts_at).sort().at(-1)
    return { total: ap.length, done, last }
  }
  const term = q.trim().toLowerCase()
  const shown = (rows ?? []).filter((c) => !term || [c.name, c.phone, c.email, c.neighborhood, c.city].some((v) => v?.toLowerCase().includes(term)))

  return (
    <div className="stack">
      <div className="row"><h2>Clientes {rows ? <span className="muted small">({rows.length})</span> : null}</h2><button className="btn small primary" onClick={() => { setMsg(null); setAdding(true) }}>+ Novo cliente</button></div>
      <p className="muted small">Entram aqui os clientes que você cadastrar e os que agendarem pelo app. Os dados são só desta barbearia.</p>
      {msg && <p className="note">{msg}</p>}
      {adding && <ClientForm org={org} onClose={() => setAdding(false)} onSaved={(c, existing) => {
        setAdding(false); setTick((t) => t + 1)
        setMsg(existing ? `Já existia um cliente com esse telefone: ${c.name}.` : `${c.name} cadastrado.`)
      }} />}
      {visDe && <Modal title={visDe.name} onClose={() => setVisDe(null)}>
        <p className="muted small">Resumo. O diagnóstico completo e todas as fotos ficam em Gestão, Clientes.</p>
        {vis.filter((v) => v.client_id === visDe.id).map((v) => <ResumoCard key={v.id} v={v} />)}
      </Modal>}
      {error && <p className="alert">{error}</p>}
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome, telefone, e-mail ou bairro" />
      <SheetButtons disabled={!shown.length} sheet={() => ({
        name: 'clientes',
        head: ['Nome', 'Telefone', 'E-mail', 'Bairro', 'Cidade', 'Cliente desde', 'Agendamentos', 'Concluídos', 'Último agendamento'],
        rows: shown.map((c) => { const i = info(c); return [c.name, c.phone, c.email, c.neighborhood, c.city, dateBR(c.created_at), i.total, i.done, dateBR(i.last)] }),
      })} />
      {rows === null && <div className="card skeleton" />}
      {rows && shown.length === 0 && <p className="muted small">{rows.length ? 'Nenhum cliente encontrado.' : 'Nenhum cliente ainda. Cadastre em “Novo cliente” ou espere o primeiro agendamento pelo app.'}</p>}
      <div className="list">
        {shown.map((c) => {
          const i = info(c)
          return (
            <div key={c.id} className="card stack tight">
              <div className="row"><strong>{c.name}</strong><span className="badge">{i.total} agendamento(s)</span></div>
              <div className="muted small">
                {[c.phone && fmtPhone(c.phone), c.email].filter(Boolean).join(' · ')}
                {(c.neighborhood || c.city) && <><br />{[c.neighborhood, c.city].filter(Boolean).join(', ')}</>}
                <br />Cliente desde {dateBR(c.created_at)} · último horário {dateBR(i.last)} · {i.done} concluído(s)
              </div>
              {vis.some((v) => v.client_id === c.id) && <div className="actions"><button type="button" className="btn small ghost" onClick={() => setVisDe(c)}>Visagismo</button></div>}
              {c.phone && <div className="actions"><a className="btn small ghost" href={whatsappLink(c.phone, `Olá, ${c.name.split(' ')[0]}!`)} target="_blank" rel="noreferrer">WhatsApp</a></div>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
