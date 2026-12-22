import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { brl, errorMessage, fmtDateTime, fmtTime, STATUS } from '../lib'

type Visit = {
  visit_id: string; status: string; mode: string; starts_at: string; ends_at: string; total_price: number
  salon: { name: string; slug: string }
  items: { service: string; professional: string; starts_at: string; duration_minutes: number; status: string }[]
}

export default function MyVisits() {
  const [list, setList] = useState<Visit[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    supabase.rpc('get_my_salon_visits_v1').then(({ data, error }) => {
      if (error) setErr(errorMessage(error))
      setList((data ?? []) as Visit[])
    })
  }, [])
  const now = Date.now()
  const next = (list ?? []).filter((v) => new Date(v.ends_at).getTime() >= now && ['pending', 'approved'].includes(v.status)).reverse()
  const past = (list ?? []).filter((v) => !next.includes(v))
  return (
    <div className="stack">
      <h1>Meus horários</h1>
      {err && <p className="alert">{err}</p>}
      {list === null ? <div className="card sk" /> : list.length === 0 ? (
        <div className="stack tight">
          <p className="muted">Você ainda não agendou em nenhum salão.</p>
          <Link to="/" className="btn primary">Encontrar um salão</Link>
        </div>
      ) : (
        <>
          <h2>Próximos</h2>
          {next.length === 0 ? <p className="muted small">Nenhum horário marcado.</p> : next.map((v) => <VisitCard key={v.visit_id} v={v} />)}
          {past.length > 0 && <><h2>Histórico</h2>{past.map((v) => <VisitCard key={v.visit_id} v={v} />)}</>}
        </>
      )}
    </div>
  )
}

function VisitCard({ v }: { v: Visit }) {
  return (
    <div className="card stack tight">
      <div className="row">
        <div>
          <h3>{v.salon.name}</h3>
          <p className="small muted" data-cap>{fmtDateTime(v.starts_at)}</p>
        </div>
        <span className={'badge ' + v.status}>{STATUS[v.status] ?? v.status}</span>
      </div>
      <div>
        {v.items.map((it, i) => (
          <div className="item-line" key={i}><span>{fmtTime(it.starts_at)} · {it.service}</span><span className="muted">{it.professional}</span></div>
        ))}
      </div>
      <div className="row small"><span className="muted">Total</span><b>{brl(Number(v.total_price))}</b></div>
      {['pending', 'approved'].includes(v.status) && <p className="small muted">Para mudar ou cancelar, fale com o salão.</p>}
      <Link to={`/s/${v.salon.slug}`} className="btn sm">Agendar de novo</Link>
    </div>
  )
}
