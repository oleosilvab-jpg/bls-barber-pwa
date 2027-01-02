import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import { fmtPhone, whatsappLink } from '../../lib/format'
import { faltaTelefone, linkPosComanda } from '../../lib/whatsapp'
import SheetButtons from '../../partner/adm/SheetButtons'
import ClientForm, { type ClientData } from './ClientForm'
import { avisoExcluir } from './avisoExcluir.ts'
import Modal from './Modal'
import { ResumoCard } from './VisagismoResumo'
import { resumosVisagismo, type VisagismoResumo } from '../../lib/visagismo'

type Client = ClientData & {
  created_at: string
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
  const [soSemTel, setSoSemTel] = useState(false)
  const [adding, setAdding] = useState(false)
  const [edit, setEdit] = useState<Client | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    supabase.from('clients')
      .select('id, name, phone, email, address, number, neighborhood, city, notes, created_at, appointments!appointments_client_id_fkey(starts_at, status)')
      .eq('organization_id', org).is('deleted_at', null).order('created_at', { ascending: false }).limit(1000)
      .then(({ data, error }) => { if (error) setError(errorMessage(error)); setRows((data ?? []) as Client[]) })
  }, [org, tick])

  const info = (c: Client) => {
    const ap = c.appointments ?? []
    const done = ap.filter((a) => a.status === 'completed').length
    const last = ap.map((a) => a.starts_at).sort().at(-1)
    return { total: ap.length, done, last }
  }
  /** O cliente sai das listas; o cadastro fica guardado porque horários, comandas, pacotes e fiado apontam para ele. */
  async function remove(c: Client): Promise<string | null> {
    // Fiado e pacotes ficam na Gestão. Se não der para conferir, o aviso diz isso.
    const pend = await import('../../gestao/pendencias.ts').then((m) => m.pendenciasDoCliente(org, c.id)).catch(() => null)
    const futuros = (c.appointments ?? []).filter((a) => ['pending', 'approved'].includes(a.status) && new Date(a.starts_at) > new Date()).length
    if (!confirm(avisoExcluir(c.name, futuros, pend))) return null
    const { error } = await supabase.rpc('delete_client_v1', { p_client_id: c.id })
    if (error) return errorMessage(error)
    setEdit(null); setMsg(`${c.name} foi excluído da lista.`); setTick((t) => t + 1)
    return null
  }

  const term = q.trim().toLowerCase()
  const semTel = (rows ?? []).filter((c) => faltaTelefone(c.phone)).length
  const filtrando = soSemTel && semTel > 0 // o último completado volta para a lista inteira
  const shown = (rows ?? []).filter((c) => !filtrando || faltaTelefone(c.phone)).filter((c) => !term || [c.name, c.phone, c.email, c.neighborhood, c.city].some((v) => v?.toLowerCase().includes(term)))

  return (
    <div className="stack">
      <div className="row"><h2>Clientes {rows ? <span className="muted small">({rows.length})</span> : null}</h2><button className="btn small primary" onClick={() => { setMsg(null); setAdding(true) }}>+ Novo cliente</button></div>
      <p className="muted small">Entram aqui os clientes que você cadastrar e os que agendarem pelo app. Os dados são só desta barbearia.</p>
      {msg && <p className="note">{msg}</p>}
      {adding && <ClientForm org={org} onClose={() => setAdding(false)} onSaved={(c, existing) => {
        setAdding(false); setTick((t) => t + 1)
        setMsg(existing ? `Já existia um cliente com esse telefone: ${c.name}.` : `${c.name} cadastrado.`)
      }} />}
      {edit && <ClientForm key={edit.id} org={org} client={edit} focoTelefone={!!faltaTelefone(edit.phone)} onClose={() => setEdit(null)} onDelete={() => remove(edit)} onSaved={(c) => {
        setEdit(null); setTick((t) => t + 1); setMsg(`${c.name}: cadastro atualizado.${c.repriced ? ` ${c.repriced === 1 ? '1 horário em aberto foi atualizado' : `${c.repriced} horários em aberto foram atualizados`} para o preço da cidade.` : ''}`)
      }} />}
      {visDe && <Modal title={visDe.name} onClose={() => setVisDe(null)}>
        <p className="muted small">Resumo. O diagnóstico completo e todas as fotos ficam em Gestão, Clientes.</p>
        {vis.filter((v) => v.client_id === visDe.id).map((v) => <ResumoCard key={v.id} v={v} />)}
      </Modal>}
      {error && <p className="alert">{error}</p>}
      {semTel > 0 && (
        <div className="aviso-tel" role="status">
          <span><strong>{semTel === 1 ? '1 cliente sem telefone' : `${semTel} clientes sem telefone`}</strong><br /><span className="small">Atualize o cadastro para conseguir falar com {semTel === 1 ? 'ele' : 'eles'} pelo WhatsApp.</span></span>
          <button type="button" className="btn small" onClick={() => { setQ(''); setSoSemTel(!filtrando) }}>{filtrando ? 'Ver todos' : 'Ver quem falta'}</button>
        </div>
      )}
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
          const i = info(c), falta = faltaTelefone(c.phone)
          // Já foi atendido: a conversa abre com a mensagem de depois da comanda.
          const pos = i.done > 0 ? linkPosComanda({ nome: c.name, telefone: c.phone }) : null
          return (
            <div key={c.id} className="card stack tight selectable" onClick={() => { setMsg(null); setEdit(c) }}>
              <div className="row"><strong>{c.name}</strong><span className="badge">{i.total} agendamento(s)</span></div>
              {falta && <div><span className="badge pending">{falta === 'sem telefone' ? 'Sem telefone' : 'Telefone incompleto'}</span></div>}
              <div className="muted small">
                {[c.phone && fmtPhone(c.phone), c.email].filter(Boolean).join(' · ')}
                {(c.neighborhood || c.city) && <><br />{[c.neighborhood, c.city].filter(Boolean).join(', ')}</>}
                <br />Cliente desde {dateBR(c.created_at)} · último horário {dateBR(i.last)} · {i.done} concluído(s)
              </div>
              <div className="actions"><button className="btn small ghost" aria-label={`${falta ? 'Atualizar telefone de' : 'Editar'} ${c.name}`}>{falta ? 'Atualizar telefone' : 'Editar'}</button>{c.phone && <a onClick={(e) => e.stopPropagation()} className="btn small ghost" href={pos ?? whatsappLink(c.phone, `Olá, ${c.name.split(' ')[0]}!`)} target="_blank" rel="noreferrer">{pos ? 'Enviar WhatsApp' : 'WhatsApp'}</a>}{vis.some((v) => v.client_id === c.id) && <button type="button" className="btn small ghost" onClick={(e) => { e.stopPropagation(); setVisDe(c) }}>Visagismo</button>}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
