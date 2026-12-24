import { useCallback, useEffect, useState } from 'react'
import { appointmentMessage, spToIso, addDays, brl, fmtPhone, fmtTime, localDateOf, longDate, STATUS_LABEL, todayISO, whatsappLink } from '../../lib/format'
import { apptMerged, apptPrice, apptServices, type ApptItem } from '../../lib/apptItems'
import { avisoRegiao, type AjusteGravado } from '../../lib/regioes'
import { errorMessage, supabase } from '../../lib/supabase'
import { resumosVisagismo, type VisagismoResumo } from '../../lib/visagismo'
import { HistoricoNoAtendimento } from './VisagismoResumo'

type Appt = {
  id: string; starts_at: string; duration_minutes: number; status: string; address: string; notes: string | null; created_at: string; professional_id: string; client_id: string; items: ApptItem[] | null; area_adjustment?: AjusteGravado | null
  clients: { name: string; phone: string; email: string | null; number: string | null; neighborhood: string | null; city: string | null } | null
  services: { name: string; price: number } | null
}

export type View = 'pending' | 'upcoming' | 'today' | 'history'

type Props = {
  org: string
  initialView?: View
  /** Nome da barbearia na mensagem de WhatsApp. */
  orgName?: string
  /** Dono/admin remarca; barbeiro não. */
  canReschedule?: boolean
  /** Barbeiro só aprova/recusa se a barbearia permitir. */
  canChangeStatus?: boolean
  /** Barbeiro só conclui (finaliza a comanda) se o dono liberou em Parâmetros. */
  canComplete?: boolean
  /** Barbeiro só reabre a comanda se o dono liberou em Parâmetros (dono e gestor reabrem pela agenda do dia). */
  canReopen?: boolean
  /** Mostra só este agendamento (vindo da central de notificações), até a pessoa escolher outra lista. */
  abrir?: string
  /** Profissional com a permissão do dono: abre o histórico de visagismo do cliente no agendamento. */
  visagismo?: boolean
}

export default function Agenda({ org, initialView = 'pending', orgName, canReschedule = true, canChangeStatus = true, canComplete = true, canReopen = false, abrir, visagismo = false }: Props) {
  const [view, setView] = useState<View | 'one'>(abrir ? 'one' : initialView)
  const [rows, setRows] = useState<Appt[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [pendingCount, setPendingCount] = useState(0)
  const [moving, setMoving] = useState<{ id: string; date: string; time: string } | null>(null)
  const [proNames, setProNames] = useState<Record<string, string>>({})

  const [vis, setVis] = useState<VisagismoResumo[]>([])
  useEffect(() => { if (visagismo) resumosVisagismo(org).then(setVis, () => {}) }, [org, visagismo])

  // Nome do profissional vai na mensagem de WhatsApp.
  useEffect(() => {
    supabase.from('professionals').select('id, display_name').eq('organization_id', org)
      .then(({ data }) => setProNames(Object.fromEntries(((data ?? []) as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name]))))
  }, [org])

  const load = useCallback(async () => {
    setError(null)
    const nowIso = new Date().toISOString()
    let q = supabase.from('appointments')
      .select('id, starts_at, duration_minutes, status, address, notes, created_at, professional_id, client_id, items, area_adjustment, clients!appointments_client_id_fkey(name, phone, email, number, neighborhood, city), services!appointments_service_id_fkey(name, price)')
      .eq('organization_id', org)
    if (view === 'one') q = q.eq('id', abrir!)
    if (view === 'pending') q = q.eq('status', 'pending').gte('starts_at', nowIso).order('starts_at')
    if (view === 'upcoming') q = q.in('status', ['pending', 'approved']).gte('starts_at', nowIso).order('starts_at').limit(100)
    if (view === 'today') {
      const t = todayISO()
      q = q.gte('starts_at', `${t}T00:00:00-03:00`).lt('starts_at', `${addDays(t, 1)}T00:00:00-03:00`).order('starts_at')
    }
    if (view === 'history') q = q.lt('starts_at', nowIso).order('starts_at', { ascending: false }).limit(100)
    const { data, error } = await q
    if (error) { setError(errorMessage(error)); setRows([]); return }
    setRows((data as unknown as Appt[]).filter((a) => !apptMerged(a)))
    const { count } = await supabase.from('appointments').select('id', { count: 'exact', head: true })
      .eq('organization_id', org).eq('status', 'pending').gte('starts_at', nowIso)
    setPendingCount(count ?? 0)
  }, [org, view, abrir])

  useEffect(() => { setRows(null); load() }, [load])

  // Atualiza quando o app volta para a frente.
  useEffect(() => {
    const h = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', h)
    return () => document.removeEventListener('visibilitychange', h)
  }, [load])

  async function setStatus(a: Appt, status: string) {
    const verbs: Record<string, string> = { rejected: 'recusar o horário', cancelled: 'cancelar o horário' }
    const verb = a.status === 'completed' ? 'reabrir a comanda' : verbs[status]
    if (verb && !confirm(`Deseja ${verb} de ${a.clients?.name ?? 'cliente'}?`)) return
    setError(null)
    setBusy(a.id)
    const { error } = await supabase.from('appointments').update({ status }).eq('id', a.id)
    setBusy(null)
    if (error) { setError(errorMessage(error)); return }
    load()
  }

  async function reschedule(e: React.FormEvent) {
    e.preventDefault()
    if (!moving) return
    setBusy(moving.id)
    const { error } = await supabase.from('appointments').update({ starts_at: spToIso(moving.date, moving.time) }).eq('id', moving.id)
    setBusy(null)
    if (error) { setError(errorMessage(error)); return }
    setMoving(null); load()
  }

  // Agrupa por dia.
  const groups: [string, Appt[]][] = []
  for (const r of rows ?? []) {
    const d = localDateOf(r.starts_at)
    const g = groups.find((x) => x[0] === d)
    if (g) g[1].push(r); else groups.push([d, [r]])
  }
  const dayTotal = (list: Appt[]) => list.filter((a) => ['approved', 'completed'].includes(a.status)).reduce((s, a) => s + apptPrice(a), 0)

  return (
    <div className="stack">
      <div className="chips">
        <button className={'chip' + (view === 'pending' ? ' on' : '')} onClick={() => setView('pending')}>Pendentes{pendingCount > 0 && <b className="count">{pendingCount}</b>}</button>
        <button className={'chip' + (view === 'today' ? ' on' : '')} onClick={() => setView('today')}>Hoje</button>
        <button className={'chip' + (view === 'upcoming' ? ' on' : '')} onClick={() => setView('upcoming')}>Próximos</button>
        <button className={'chip' + (view === 'history' ? ' on' : '')} onClick={() => setView('history')}>Histórico</button>
      </div>
      {error && <p className="alert">{error}</p>}
      {rows === null && <div className="card skeleton" />}
      {rows?.length === 0 && <p className="muted">{view === 'pending' ? 'Nenhum pedido esperando aprovação.' : 'Nada por aqui.'}</p>}

      {groups.map(([day, list]) => (
        <section key={day} className="stack tight">
          <div className="row">
            <h2 className="cap">{day === todayISO() ? 'Hoje' : longDate(day)}</h2>
            {dayTotal(list) > 0 && <span className="muted small">{brl(dayTotal(list))}</span>}
          </div>
          {list.map((a) => {
            const c = a.clients
            const addr = [a.address, c?.number, c?.neighborhood, c?.city].filter(Boolean).join(', ')
            const msg = appointmentMessage({ clientName: c?.name, orgName, proName: proNames[a.professional_id], startsAt: a.starts_at, service: apptServices(a) })
            return (
              <div key={a.id} className={'card appt ' + a.status}>
                <div className="row">
                  <strong className="time">{fmtTime(a.starts_at)}</strong>
                  <span className={'badge ' + a.status}>{STATUS_LABEL[a.status]}</span>
                </div>
                <div><strong>{c?.name ?? 'Cliente'}</strong> · {apptServices(a)} · {brl(apptPrice(a))}</div>
                <a className="muted small" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`} target="_blank" rel="noreferrer">📍 {addr}</a>
                {avisoRegiao(a.area_adjustment) && <div className="muted small">{avisoRegiao(a.area_adjustment)}</div>}
                {a.notes && <div className="muted small">“{a.notes}”</div>}
                <div className="actions">
                  {c?.phone && <a className="btn small" href={whatsappLink(c.phone, msg)} target="_blank" rel="noreferrer">WhatsApp {fmtPhone(c.phone)}</a>}
                  {canChangeStatus && a.status === 'pending' && <>
                    <button className="btn small primary" disabled={busy === a.id} onClick={() => setStatus(a, 'approved')}>Aprovar</button>
                    <button className="btn small danger" disabled={busy === a.id} onClick={() => setStatus(a, 'rejected')}>Recusar</button>
                  </>}
                  {canChangeStatus && a.status === 'approved' && <>
                    {canComplete && <button className="btn small primary" disabled={busy === a.id} onClick={() => setStatus(a, 'completed')}>Concluir</button>}
                    <button className="btn small danger" disabled={busy === a.id} onClick={() => setStatus(a, 'cancelled')}>Cancelar</button>
                  </>}
                  {canChangeStatus && canReopen && a.status === 'completed' && <button className="btn small" disabled={busy === a.id} onClick={() => setStatus(a, 'approved')}>Reabrir comanda</button>}
                  {canReschedule && ['pending', 'approved'].includes(a.status) && moving?.id !== a.id && (
                    <button className="btn small ghost" onClick={() => setMoving({ id: a.id, date: localDateOf(a.starts_at), time: fmtTime(a.starts_at) })}>Remarcar</button>
                  )}
                </div>
                <HistoricoNoAtendimento registros={vis.filter((v) => v.client_id === a.client_id)} />
                {moving?.id === a.id && (
                  <form className="grid3" onSubmit={reschedule}>
                    <input type="date" required min={todayISO()} value={moving.date} onChange={(e) => setMoving({ ...moving, date: e.target.value })} />
                    <input type="time" required step="900" value={moving.time} onChange={(e) => setMoving({ ...moving, time: e.target.value })} />
                    <div className="actions" style={{ marginTop: 0 }}>
                      <button className="btn small primary" disabled={busy === a.id}>Salvar</button>
                      <button type="button" className="btn small ghost" onClick={() => setMoving(null)}>✕</button>
                    </div>
                  </form>
                )}
              </div>
            )
          })}
        </section>
      ))}
    </div>
  )
}
