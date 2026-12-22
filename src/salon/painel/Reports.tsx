import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { brl, errorMessage, spToIso, todayISO, type MySalon } from '../lib'
import { Err, usePros } from './ui'

type Row = { visit_id: string; status: string; price: number | null; professional_id: string; services: { name: string } | null }

function monthRange(ym: string) {
  const [y, m] = ym.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  return [spToIso(ym + '-01', '00:00'), spToIso(next + '-01', '00:00')]
}

/** Relatório básico de atendimento e faturamento do mês. */
export default function Reports({ salon, scope }: { salon: MySalon; scope: 'org' | 'mine' }) {
  const orgId = salon.organization_id
  const { pros } = usePros(orgId)
  const [ym, setYm] = useState(todayISO().slice(0, 7))
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    const [from, to] = monthRange(ym)
    let q = supabase.from('appointments').select('visit_id, status, price, professional_id, services!appointments_service_id_fkey(name)')
      .eq('organization_id', orgId).not('visit_id', 'is', null).gte('starts_at', from).lt('starts_at', to).limit(5000)
    if (scope === 'mine' && salon.professional_id) q = q.eq('professional_id', salon.professional_id)
    setRows(null)
    q.then(({ data, error }) => { if (error) setErr(errorMessage(error)); setRows((data ?? []) as unknown as Row[]) })
  }, [orgId, ym, scope, salon.professional_id])

  const s = useMemo(() => {
    const r = rows ?? []
    const sum = (f: (x: Row) => boolean) => r.filter(f).reduce((t, x) => t + Number(x.price ?? 0), 0)
    const done = r.filter((x) => x.status === 'completed')
    const byPro = new Map<string, { n: number; v: number }>()
    const bySvc = new Map<string, { n: number; v: number }>()
    for (const x of done) {
      const p = byPro.get(x.professional_id) ?? { n: 0, v: 0 }; p.n++; p.v += Number(x.price ?? 0); byPro.set(x.professional_id, p)
      const k = x.services?.name ?? 'Serviço'; const q = bySvc.get(k) ?? { n: 0, v: 0 }; q.n++; q.v += Number(x.price ?? 0); bySvc.set(k, q)
    }
    return {
      visits: new Set(r.map((x) => x.visit_id)).size,
      doneVisits: new Set(done.map((x) => x.visit_id)).size,
      revenue: sum((x) => x.status === 'completed'),
      expected: sum((x) => x.status === 'approved' || x.status === 'pending'),
      lost: r.filter((x) => x.status === 'cancelled' || x.status === 'rejected').length,
      byPro: [...byPro.entries()].sort((a, b) => b[1].v - a[1].v),
      bySvc: [...bySvc.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 10),
    }
  }, [rows])
  const ticket = s.doneVisits ? s.revenue / s.doneVisits : 0
  const proName = (id: string) => pros.find((p) => p.id === id)?.display_name ?? 'Profissional'

  return (
    <div className="stack">
      <div className="row wrap">
        <h1>{scope === 'org' ? 'Relatórios' : 'Meu resumo'}</h1>
        <input type="month" style={{ width: 'auto' }} value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} aria-label="Mês" />
      </div>
      <Err e={err} />
      {rows === null ? <div className="card sk" /> : (
        <>
          <div className="grid2">
            <div className="stat"><b>{brl(s.revenue)}</b><span>Faturado (concluídos)</span></div>
            <div className="stat"><b>{brl(s.expected)}</b><span>Previsto (confirmados e pedidos)</span></div>
            <div className="stat"><b>{s.doneVisits}</b><span>Atendimentos concluídos de {s.visits}</span></div>
            <div className="stat"><b>{brl(ticket)}</b><span>Ticket médio</span></div>
          </div>
          {s.lost > 0 && <p className="small muted">{s.lost} {s.lost === 1 ? 'serviço cancelado ou recusado' : 'serviços cancelados ou recusados'} no mês.</p>}
          {scope === 'org' && s.byPro.length > 0 && (
            <div className="card">
              <h2>Por profissional</h2>
              <table className="s-table"><thead><tr><th>Profissional</th><th>Serviços</th><th>Valor</th></tr></thead>
                <tbody>{s.byPro.map(([id, v]) => <tr key={id}><td>{proName(id)}</td><td>{v.n}</td><td>{brl(v.v)}</td></tr>)}</tbody></table>
            </div>
          )}
          {s.bySvc.length > 0 && (
            <div className="card">
              <h2>Serviços mais feitos</h2>
              <table className="s-table"><thead><tr><th>Serviço</th><th>Vezes</th><th>Valor</th></tr></thead>
                <tbody>{s.bySvc.map(([n, v]) => <tr key={n}><td>{n}</td><td>{v.n}</td><td>{brl(v.v)}</td></tr>)}</tbody></table>
            </div>
          )}
          {s.visits === 0 && <p className="muted">Nenhum atendimento neste mês.</p>}
        </>
      )}
    </div>
  )
}
