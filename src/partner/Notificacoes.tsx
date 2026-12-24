import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { apptServices, type ApptItem } from '../lib/apptItems'
import { fmtDateTime, fmtTime, localDateOf, longDate, STATUS_LABEL } from '../lib/format'
import { errorMessage, supabase } from '../lib/supabase'
import Modal from '../pages/admin/Modal'

type Aviso = {
  appointment_id: string; read_by: string[]; resolved_at: string | null; created_at: string
  professionals: { display_name: string } | null
  appointments: { starts_at: string; status: string; items: ApptItem[] | null; clients: { name: string } | null; services: { name: string; price: number } | null } | null
}

const PAGINA = 30

/** Sino com os pedidos feitos pelos clientes no app. O banco cria um aviso por agendamento gravado e só entrega os que a
    pessoa pode ver: dono e gestor, os da barbearia; barbeiro, os da própria agenda.
    destino: tela da agenda que abre o agendamento tocado (recebe o id em location.state.agendamento). */
export default function Notificacoes({ org, userId, destino, comProfissional = false }: { org: string; userId: string; destino: string; comProfissional?: boolean }) {
  const [novas, setNovas] = useState<number | null>(null)
  const [aberta, setAberta] = useState(false)
  const [avisos, setAvisos] = useState<Aviso[] | null>(null)
  const [limite, setLimite] = useState(PAGINA)
  const [erro, setErro] = useState<string | null>(null)
  const pedido = useRef(0)
  const nav = useNavigate()

  const carregar = useCallback(async () => {
    const n = ++pedido.current
    const [c, l] = await Promise.all([
      supabase.from('booking_notifications').select('appointment_id', { count: 'exact', head: true })
        .eq('organization_id', org).is('resolved_at', null).not('read_by', 'cs', `{${userId}}`),
      aberta ? supabase.from('booking_notifications')
        .select('appointment_id, read_by, resolved_at, created_at, professionals(display_name), appointments(starts_at, status, items, clients!appointments_client_id_fkey(name), services!appointments_service_id_fkey(name, price))')
        .eq('organization_id', org).order('created_at', { ascending: false }).limit(limite) : null,
    ])
    if (n !== pedido.current) return // chegou uma busca mais nova
    // Sem conexão: mantém o que já estava na tela.
    if (!c.error) setNovas(c.count ?? 0)
    if (l?.error) setErro(errorMessage(l.error))
    else if (l) { setErro(null); setAvisos(l.data as unknown as Aviso[]) }
  }, [org, userId, aberta, limite])

  const atual = useRef(carregar)
  useEffect(() => { atual.current = carregar; void carregar() }, [carregar])

  // Tempo real. Ao (re)conectar, ao voltar para o app e a cada minuto confere de novo, para não perder nada numa queda.
  useEffect(() => {
    let espera: ReturnType<typeof setTimeout> | undefined
    const atualizar = () => { clearTimeout(espera); espera = setTimeout(() => { if (document.visibilityState === 'visible') void atual.current() }, 150) }
    const canal = supabase.channel(`avisos-${org}-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'booking_notifications', filter: `organization_id=eq.${org}` }, atualizar)
      .subscribe((s) => { if (s === 'SUBSCRIBED') atualizar() })
    const t = setInterval(atualizar, 60_000)
    document.addEventListener('visibilitychange', atualizar)
    return () => { clearTimeout(espera); clearInterval(t); document.removeEventListener('visibilitychange', atualizar); void supabase.removeChannel(canal) }
  }, [org])

  const fechar = useCallback(() => { setAberta(false); setAvisos(null); setLimite(PAGINA); setErro(null) }, [])

  async function marcarLidas(ids: string[] | null) {
    const { error } = await supabase.rpc('mark_booking_notifications_read_v1', { p_organization_id: org, p_appointment_ids: ids })
    if (error) setErro(errorMessage(error))
    void atual.current()
  }

  function abrir(a: Aviso) {
    if (!a.read_by.includes(userId)) void marcarLidas([a.appointment_id])
    // Recusado ou cancelado não aparece mais na agenda.
    if (!a.appointments || ['rejected', 'cancelled'].includes(a.appointments.status)) return
    fechar()
    nav(destino, { state: { agendamento: a.appointment_id } })
  }

  // Ainda sem resposta do banco: não mostra um sino que não funciona.
  if (novas === null) return null
  return (
    <>
      <button type="button" className="chip sino" onClick={() => setAberta(true)} aria-label={novas ? `Notificações: ${novas} não lida${novas === 1 ? '' : 's'}` : 'Notificações'}>
        <span aria-hidden="true">🔔</span>{novas > 0 && <b className="count">{novas > 99 ? '99+' : novas}</b>}
      </button>
      {aberta && createPortal(
        <Modal title="Notificações" onClose={fechar}>
          {novas > 0 && <div className="actions" style={{ marginTop: 0 }}><button type="button" className="btn small ghost" onClick={() => marcarLidas(null)}>Marcar todas como lidas</button></div>}
          {erro && <p className="alert">{erro}</p>}
          {avisos === null && !erro && <div className="card skeleton" />}
          {avisos?.length === 0 && <p className="muted">Nenhum pedido pelo app ainda. Quando um cliente agendar, aparece aqui.</p>}
          <div className="list">
            {avisos?.map((a) => {
              const ag = a.appointments
              const nova = !a.resolved_at && !a.read_by.includes(userId)
              return (
                <button type="button" key={a.appointment_id} className={'card selectable aviso' + (nova ? ' nova' : '')} onClick={() => abrir(a)}>
                  <span className="row"><strong>{ag?.clients?.name ?? 'Cliente'}</strong>{ag && <span className={'badge ' + ag.status}>{STATUS_LABEL[ag.status]}</span>}</span>
                  {ag && <span>{apptServices(ag)}{comProfissional && a.professionals && ` · com ${a.professionals.display_name}`}</span>}
                  {ag && <span className="aviso-quando">{longDate(localDateOf(ag.starts_at))}, {fmtTime(ag.starts_at)}</span>}
                  <span className="muted small">{nova && <b className="aviso-nova">Nova · </b>}Recebido em {fmtDateTime(a.created_at)}</span>
                </button>
              )
            })}
          </div>
          {avisos && avisos.length >= limite && <button type="button" className="btn small ghost" onClick={() => setLimite(limite + PAGINA)}>Ver mais antigas</button>}
        </Modal>, document.body)}
    </>
  )
}
