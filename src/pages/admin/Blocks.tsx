import { useEffect, useState } from 'react'
import { fmtDateTime, spToIso, todayISO } from '../../lib/format'
import { errorMessage, supabase } from '../../lib/supabase'

type Block = { id: string; starts_at: string; ends_at: string; reason: string | null }

/** professionalId: barbeiro bloqueando só os próprios horários. */
export default function Blocks({ org, professionalId }: { org: string; professionalId?: string | null }) {
  const [rows, setRows] = useState<Block[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [f, setF] = useState({ date: todayISO(), allDay: true, from: '12:00', to: '14:00', endDate: todayISO(), reason: '' })

  const load = () => {
    let q = supabase.from('blocked_dates').select('id, starts_at, ends_at, reason').eq('organization_id', org)
    if (professionalId) q = q.eq('professional_id', professionalId)
    return q.gte('ends_at', new Date().toISOString()).order('starts_at')
    .then(({ data, error }) => { if (error) setError(errorMessage(error)); setRows((data ?? []) as Block[]) })
  }
  useEffect(() => { load() }, [org, professionalId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function add(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const end = f.endDate < f.date ? f.date : f.endDate
    const starts_at = f.allDay ? spToIso(f.date, '00:00') : spToIso(f.date, f.from)
    const ends_at = f.allDay ? spToIso(end, '23:59:59') : spToIso(f.date, f.to)
    if (ends_at <= starts_at) { setError('O fim precisa ser depois do início.'); return }
    const { error } = await supabase.from('blocked_dates').insert({ organization_id: org, professional_id: professionalId ?? null, starts_at, ends_at, reason: f.reason.trim() || null })
    if (error) { setError(errorMessage(error)); return }
    setF({ ...f, reason: '' }); load()
  }

  async function remove(b: Block) {
    if (!confirm('Remover esta folga?')) return
    const { error } = await supabase.from('blocked_dates').delete().eq('id', b.id)
    if (error) { setError(errorMessage(error)); return }
    load()
  }

  return (
    <div className="stack">
      <h2>Folgas e bloqueios</h2>
      <p className="muted small">{professionalId ? 'Dias ou horários em que você não atende.' : 'Dias ou horários em que ninguém pode agendar.'}</p>
      <form className="card stack" onSubmit={add}>
        <label className="check"><input type="checkbox" checked={f.allDay} onChange={(e) => setF({ ...f, allDay: e.target.checked })} /> Dia inteiro</label>
        {f.allDay ? (
          <div className="grid2">
            <label>De<input type="date" required value={f.date} min={todayISO()} onChange={(e) => setF({ ...f, date: e.target.value, endDate: e.target.value > f.endDate ? e.target.value : f.endDate })} /></label>
            <label>Até<input type="date" required value={f.endDate} min={f.date} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></label>
          </div>
        ) : (
          <div className="grid3">
            <label>Dia<input type="date" required value={f.date} min={todayISO()} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
            <label>Das<input type="time" required value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
            <label>Às<input type="time" required value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
          </div>
        )}
        <label>Motivo <span className="muted small">(opcional)</span><input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Folga, viagem…" /></label>
        <button className="btn primary">Bloquear</button>
      </form>
      {error && <p className="alert">{error}</p>}
      <div className="list">
        {rows?.length === 0 && <p className="muted">Nenhuma folga marcada.</p>}
        {rows?.map((b) => (
          <div key={b.id} className="card row">
            <div><strong>{fmtDateTime(b.starts_at)} → {fmtDateTime(b.ends_at)}</strong>{b.reason && <div className="muted small">{b.reason}</div>}</div>
            <button className="btn small danger" onClick={() => remove(b)}>Remover</button>
          </div>
        ))}
      </div>
    </div>
  )
}
