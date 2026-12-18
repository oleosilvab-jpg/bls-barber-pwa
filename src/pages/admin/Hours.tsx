import { useEffect, useState } from 'react'
import { WEEKDAYS_LONG } from '../../lib/format'
import { errorMessage, supabase } from '../../lib/supabase'

type Av = { id?: string; weekday: number; start_time: string; end_time: string; active: boolean; professional_id: string }

/** professionalId: barbeiro editando só o próprio horário. */
export default function Hours({ org, professionalId }: { org: string; professionalId?: string | null }) {
  const [pros, setPros] = useState<{ id: string; display_name: string }[]>([])
  const [pro, setPro] = useState<string | null>(null)
  const [rows, setRows] = useState<Av[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    let q = supabase.from('professionals').select('id, display_name').eq('organization_id', org).eq('active', true)
    if (professionalId) q = q.eq('id', professionalId)
    q.order('display_name')
      .then(({ data }) => { setPros(data ?? []); if (data?.[0]) setPro(data[0].id) })
  }, [org, professionalId])

  useEffect(() => {
    if (!pro) return
    supabase.from('availability').select('id, weekday, start_time, end_time, active, professional_id').eq('organization_id', org).eq('professional_id', pro)
      .then(({ data, error }) => {
        if (error) setError(errorMessage(error))
        const list = (data ?? []) as Av[]
        setRows([0, 1, 2, 3, 4, 5, 6].map((w) => list.find((r) => r.weekday === w) ?? { weekday: w, start_time: '09:00', end_time: '18:00', active: false, professional_id: pro }))
      })
  }, [org, pro])

  const patch = (w: number, p: Partial<Av>) => { setSaved(false); setRows((rs) => rs.map((r) => (r.weekday === w ? { ...r, ...p } : r))) }

  async function save() {
    setError(null)
    for (const r of rows) {
      if (r.active && r.end_time.slice(0, 5) <= r.start_time.slice(0, 5)) { setError(`${WEEKDAYS_LONG[r.weekday]}: o fim precisa ser depois do início.`); return }
    }
    for (const r of rows) {
      const payload = { weekday: r.weekday, start_time: r.start_time, end_time: r.end_time, active: r.active, professional_id: r.professional_id, organization_id: org }
      const { error } = r.id
        ? await supabase.from('availability').update(payload).eq('id', r.id)
        : r.active ? await supabase.from('availability').insert(payload) : { error: null }
      if (error) { setError(errorMessage(error)); return }
    }
    setSaved(true)
  }

  return (
    <div className="stack">
      <h2>Horários de atendimento</h2>
      {pros.length > 1 && (
        <div className="chips">{pros.map((p) => <button key={p.id} className={'chip' + (p.id === pro ? ' on' : '')} onClick={() => setPro(p.id)}>{p.display_name}</button>)}</div>
      )}
      <div className="list">
        {rows.map((r) => (
          <div key={r.weekday} className={'card hours' + (r.active ? '' : ' off')}>
            <label className="check"><input type="checkbox" checked={r.active} onChange={(e) => patch(r.weekday, { active: e.target.checked })} /> {WEEKDAYS_LONG[r.weekday]}</label>
            {r.active ? (
              <div className="times">
                <input type="time" step="900" value={r.start_time.slice(0, 5)} onChange={(e) => patch(r.weekday, { start_time: e.target.value })} />
                <span>às</span>
                <input type="time" step="900" value={r.end_time.slice(0, 5)} onChange={(e) => patch(r.weekday, { end_time: e.target.value })} />
              </div>
            ) : <span className="muted small">Fechado</span>}
          </div>
        ))}
      </div>
      {error && <p className="alert">{error}</p>}
      {saved && <p className="note">Horários salvos.</p>}
      <button className="btn primary" onClick={save}>Salvar horários</button>
      <p className="muted small">O último horário oferecido é o fim do expediente menos a duração do serviço.</p>
    </div>
  )
}
