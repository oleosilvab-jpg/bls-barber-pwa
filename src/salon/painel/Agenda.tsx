import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { addDays, brl, dayLabel, errorMessage, fmtPhone, fmtTime, longDate, spToIso, STATUS, todayISO, whatsappLink, type MySalon } from '../lib'
import NewVisit from './NewVisit'
import { Err, usePros } from './ui'

type Row = {
  id: string; visit_id: string; starts_at: string; duration_minutes: number; status: string; notes: string | null
  professional_id: string; price: number | null
  clients: { name: string; phone: string } | null
  services: { name: string } | null
}
type Group = { visit_id: string; starts_at: string; rows: Row[] }

/** Agenda do dia. scope 'org' = salão inteiro (gestor); 'mine' = só a agenda do profissional logado. */
export default function Agenda({ salon, scope }: { salon: MySalon; scope: 'org' | 'mine' }) {
  const orgId = salon.organization_id
  const { pros } = usePros(orgId)
  const [date, setDate] = useState(todayISO())
  const [rows, setRows] = useState<Row[] | null>(null)
  const [pending, setPending] = useState<number>(0)
  const [filter, setFilter] = useState<string>('all')
  const [err, setErr] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const canBook = scope === 'org' || salon.permissions?.manage_own_appointments !== false

  const load = useCallback(async () => {
    setErr(null)
    let q = supabase.from('appointments')
      .select('id, visit_id, starts_at, duration_minutes, status, notes, professional_id, price, clients!appointments_client_id_fkey(name, phone), services!appointments_service_id_fkey(name)')
      .eq('organization_id', orgId).not('visit_id', 'is', null)
      .gte('starts_at', spToIso(date, '00:00')).lt('starts_at', spToIso(addDays(date, 1), '00:00'))
      .order('starts_at')
    if (scope === 'mine' && salon.professional_id) q = q.eq('professional_id', salon.professional_id)
    const { data, error } = await q
    if (error) setErr(errorMessage(error))
    setRows((data ?? []) as unknown as Row[])
    // pedidos = visitas (o profissional só enxerga as visitas em que atende, pela regra do banco)
    const { count } = await supabase.from('visits').select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq('status', 'pending').gte('starts_at', new Date().toISOString())
    setPending(count ?? 0)
  }, [orgId, date, scope, salon.professional_id])
  useEffect(() => { load() }, [load])

  const groups = useMemo<Group[]>(() => {
    const m = new Map<string, Group>()
    for (const r of rows ?? []) {
      if (filter !== 'all' && r.professional_id !== filter) continue
      const g = m.get(r.visit_id) ?? { visit_id: r.visit_id, starts_at: r.starts_at, rows: [] }
      g.rows.push(r); m.set(r.visit_id, g)
    }
    return [...m.values()].sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  }, [rows, filter])

  const proName = (id: string) => pros.find((p) => p.id === id)?.display_name ?? 'Profissional'

  async function setStatus(g: Group, status: string, from: string[]) {
    const ids = g.rows.filter((r) => from.includes(r.status)).map((r) => r.id)
    if (!ids.length) return
    setErr(null)
    const { error } = await supabase.from('appointments').update({ status }).in('id', ids)
    if (error) setErr(errorMessage(error))
    load()
  }

  const days = Array.from({ length: 14 }, (_, i) => addDays(todayISO(), i - 1))
  const dayTotal = groups.flatMap((g) => g.rows).filter((r) => r.status !== 'cancelled' && r.status !== 'rejected').reduce((t, r) => t + Number(r.price ?? 0), 0)

  return (
    <div className="stack">
      <div className="row wrap">
        <div>
          <p className="eyebrow">{salon.name}</p>
          <h1>{scope === 'org' ? 'Agenda do salão' : 'Minha agenda'}</h1>
        </div>
        {canBook && <button className="btn accent" onClick={() => setCreating(true)}>Novo agendamento</button>}
      </div>
      {pending > 0 && <p className="note">{pending} {pending === 1 ? 'pedido aguarda' : 'pedidos aguardam'} confirmação.</p>}
      <div className="days">
        {days.map((d) => { const l = dayLabel(d); return (
          <button key={d} className={'day' + (d === date ? ' on' : '')} onClick={() => setDate(d)}><span>{l.wd}</span><b>{l.day}</b><span>{l.month}</span></button>
        ) })}
      </div>
      <div className="row wrap">
        <p className="small muted" data-cap>{longDate(date)}</p>
        {scope === 'org' && pros.length > 1 && (
          <select style={{ width: 'auto' }} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Profissional">
            <option value="all">Todas as profissionais</option>
            {pros.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
          </select>
        )}
      </div>
      <Err e={err} />
      {rows === null ? <div className="card sk" /> : groups.length === 0 ? <p className="muted">Nenhum atendimento neste dia.</p> : (
        <div className="stack tight">
          {groups.map((g) => {
            const c = g.rows[0].clients
            const st = visitStatus(g.rows)
            const total = g.rows.reduce((t, r) => t + Number(r.price ?? 0), 0)
            return (
              <div key={g.visit_id} className="card stack tight">
                <div className="row">
                  <div>
                    <h3>{fmtTime(g.starts_at)} · {c?.name ?? 'Cliente'}</h3>
                    {c?.phone && <a className="small" href={whatsappLink(c.phone, `Olá, ${c.name}! Aqui é do ${salon.name}.`)} target="_blank" rel="noreferrer">{fmtPhone(c.phone)}</a>}
                  </div>
                  <span className={'badge ' + st}>{STATUS[st] ?? st}</span>
                </div>
                <div>
                  {g.rows.map((r) => (
                    <div className="item-line" key={r.id}>
                      <span>{fmtTime(r.starts_at)} · {r.services?.name}<br /><span className="small muted">{proName(r.professional_id)} · {r.duration_minutes} min</span></span>
                      <span className="small">{r.price != null ? brl(Number(r.price)) : ''}{r.status !== st && <><br /><span className="muted">{STATUS[r.status]}</span></>}</span>
                    </div>
                  ))}
                </div>
                {g.rows[0].notes && <p className="small muted">Obs.: {g.rows[0].notes}</p>}
                <div className="row small"><span className="muted">Total</span><b>{brl(total)}</b></div>
                <div className="actions">
                  {st === 'pending' && <>
                    <button className="btn sm primary" onClick={() => setStatus(g, 'approved', ['pending'])}>Confirmar</button>
                    <button className="btn sm danger" onClick={() => setStatus(g, 'rejected', ['pending'])}>Recusar</button>
                  </>}
                  {st === 'approved' && <>
                    <button className="btn sm primary" onClick={() => setStatus(g, 'completed', ['approved'])}>Concluir atendimento</button>
                    <button className="btn sm danger" onClick={() => setStatus(g, 'cancelled', ['approved', 'pending'])}>Cancelar</button>
                  </>}
                </div>
              </div>
            )
          })}
          <p className="small muted">Previsto no dia: <b>{brl(dayTotal)}</b></p>
        </div>
      )}
      {creating && <NewVisit salon={salon} scope={scope} date={date} onClose={() => setCreating(false)} onDone={(d) => { setCreating(false); setDate(d); load() }} />}
    </div>
  )
}

function visitStatus(rows: Row[]): string {
  const s = rows.map((r) => r.status)
  if (s.every((x) => x === 'cancelled' || x === 'rejected')) return s.includes('cancelled') ? 'cancelled' : 'rejected'
  if (s.includes('pending')) return 'pending'
  if (s.every((x) => ['completed', 'cancelled', 'rejected'].includes(x))) return 'completed'
  return 'approved'
}
