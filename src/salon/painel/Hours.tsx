import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { addDays, errorMessage, fmtDateTime, spToIso, todayISO, WEEKDAYS_LONG } from '../lib'
import { Err } from './ui'

type Av = { id: string; weekday: number; start_time: string; end_time: string; active: boolean }
type Block = { id: string; starts_at: string; ends_at: string; reason: string | null }
const hhmm = (t: string) => t.slice(0, 5)

/** Expediente semanal (pode ter mais de um turno por dia) e bloqueios de uma profissional. */
export default function Hours({ orgId, professionalId, name, canEdit, canBlock }: { orgId: string; professionalId: string; name: string; canEdit: boolean; canBlock: boolean }) {
  const [av, setAv] = useState<Av[]>([])
  const [blocks, setBlocks] = useState<Block[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [nb, setNb] = useState({ date: todayISO(), from: '12:00', to: '13:00', allDay: false, days: 1, reason: '' })

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('availability').select('id, weekday, start_time, end_time, active').eq('organization_id', orgId).eq('professional_id', professionalId).order('weekday').order('start_time'),
      supabase.from('blocked_dates').select('id, starts_at, ends_at, reason').eq('organization_id', orgId).eq('professional_id', professionalId).gte('ends_at', new Date().toISOString()).order('starts_at'),
    ])
    setAv((a.data ?? []) as Av[]); setBlocks((b.data ?? []) as Block[])
  }, [orgId, professionalId])
  useEffect(() => { load() }, [load])

  async function run(p: PromiseLike<{ error: unknown }>) {
    setErr(null)
    const { error } = await p
    if (error) setErr(errorMessage(error))
    load()
  }
  const addShift = (wd: number) => {
    const last = av.filter((x) => x.weekday === wd).at(-1)
    const start = last ? hhmm(last.end_time) < '14:00' ? '14:00' : hhmm(last.end_time) : '09:00'
    const end = start < '18:00' ? '18:00' : '22:00'
    return run(supabase.from('availability').insert({ organization_id: orgId, professional_id: professionalId, weekday: wd, start_time: start, end_time: end, active: true }))
  }
  const copyToWeek = async (wd: number) => {
    const src = av.filter((x) => x.weekday === wd)
    setErr(null)
    for (const d of [1, 2, 3, 4, 5, 6].filter((x) => x !== wd)) {
      const del = await supabase.from('availability').delete().eq('organization_id', orgId).eq('professional_id', professionalId).eq('weekday', d)
      if (del.error) { setErr(errorMessage(del.error)); break }
      if (src.length) {
        const ins = await supabase.from('availability').insert(src.map((s) => ({ organization_id: orgId, professional_id: professionalId, weekday: d, start_time: s.start_time, end_time: s.end_time, active: s.active })))
        if (ins.error) { setErr(errorMessage(ins.error)); break }
      }
    }
    load()
  }
  const addBlock = () => {
    const starts = spToIso(nb.date, nb.allDay ? '00:00' : nb.from)
    const ends = nb.allDay ? spToIso(addDays(nb.date, Math.max(1, nb.days)), '00:00') : spToIso(nb.date, nb.to)
    return run(supabase.from('blocked_dates').insert({ organization_id: orgId, professional_id: professionalId, starts_at: starts, ends_at: ends, reason: nb.reason.trim() || null }))
  }

  return (
    <div className="stack">
      <div className="card stack tight">
        <h2>Horário de trabalho · {name}</h2>
        {!canEdit && <p className="small muted">Só o gestor do salão altera este horário.</p>}
        {WEEKDAYS_LONG.map((label, wd) => {
          const list = av.filter((x) => x.weekday === wd)
          return (
            <div key={wd} data-weekday={wd} className="stack tight" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
              <div className="row"><b>{label}</b>{list.length === 0 && <span className="small muted">Folga</span>}</div>
              {list.map((x) => (
                <div key={x.id} className="row start wrap">
                  <input type="time" step={300} style={{ width: 120 }} disabled={!canEdit} defaultValue={hhmm(x.start_time)} onBlur={(e) => e.target.value !== hhmm(x.start_time) && run(supabase.from('availability').update({ start_time: e.target.value }).eq('id', x.id))} />
                  <span>às</span>
                  <input type="time" step={300} style={{ width: 120 }} disabled={!canEdit} defaultValue={hhmm(x.end_time)} onBlur={(e) => e.target.value !== hhmm(x.end_time) && run(supabase.from('availability').update({ end_time: e.target.value }).eq('id', x.id))} />
                  {canEdit && <button className="btn sm danger" onClick={() => run(supabase.from('availability').delete().eq('id', x.id))}>Tirar</button>}
                </div>
              ))}
              {canEdit && (
                <div className="actions">
                  <button className="btn sm" onClick={() => addShift(wd)}>{list.length ? 'Adicionar turno' : 'Trabalha neste dia'}</button>
                  {list.length > 0 && wd >= 1 && wd <= 6 && <button className="btn sm ghost" onClick={() => copyToWeek(wd)}>Copiar para segunda a sábado</button>}
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className="card stack tight">
        <h2>Bloqueios e folgas</h2>
        {blocks.length === 0 ? <p className="small muted">Nenhum bloqueio marcado.</p> : blocks.map((b) => (
          <div key={b.id} className="row">
            <span className="small" data-cap>{fmtDateTime(b.starts_at)} até {fmtDateTime(b.ends_at)}{b.reason ? ` · ${b.reason}` : ''}</span>
            {canBlock && <button className="btn sm danger" onClick={() => run(supabase.from('blocked_dates').delete().eq('id', b.id))}>Tirar</button>}
          </div>
        ))}
        {canBlock && (
          <div className="stack tight" style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
            <div className="grid2">
              <label>Dia<input type="date" value={nb.date} min={todayISO()} onChange={(e) => setNb({ ...nb, date: e.target.value })} /></label>
              {nb.allDay
                ? <label>Quantos dias<input type="number" min={1} max={60} value={nb.days} onChange={(e) => setNb({ ...nb, days: Number(e.target.value) })} /></label>
                : <div className="grid2"><label>De<input type="time" step={300} value={nb.from} onChange={(e) => setNb({ ...nb, from: e.target.value })} /></label><label>Até<input type="time" step={300} value={nb.to} onChange={(e) => setNb({ ...nb, to: e.target.value })} /></label></div>}
            </div>
            <label className="inline"><input type="checkbox" checked={nb.allDay} onChange={(e) => setNb({ ...nb, allDay: e.target.checked })} />Dia inteiro (folga, férias)</label>
            <label>Motivo (opcional)<input maxLength={120} value={nb.reason} onChange={(e) => setNb({ ...nb, reason: e.target.value })} /></label>
            <button className="btn" onClick={addBlock}>Bloquear</button>
          </div>
        )}
      </div>
      <Err e={err} />
    </div>
  )
}
