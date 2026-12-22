import { useEffect, useState } from 'react'
import { WEEKDAYS_LONG } from '../../lib/format'
import { errorMessage, supabase } from '../../lib/supabase'
import { dividirTurno, erroNosTurnos, type Turno } from '../../lib/turnos'

/** Cada turno é uma linha de availability; o dia pode ter um ou dois. */
type TurnoSalvo = Turno & { id?: string }
type Dia = { weekday: number; active: boolean; turnos: TurnoSalvo[] }
type Linha = { id: string; weekday: number; start_time: string; end_time: string; active: boolean }

const MAX_TURNOS = 2

function montarDias(linhas: Linha[]): Dia[] {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => {
    const doDia = linhas.filter((l) => l.weekday === weekday)
    const ativas = doDia.filter((l) => l.active)
    const turnos = (ativas.length ? ativas : doDia)
      .map((l) => ({ id: l.id, inicio: l.start_time.slice(0, 5), fim: l.end_time.slice(0, 5) }))
      .sort((a, b) => a.inicio.localeCompare(b.inicio))
    return { weekday, active: ativas.length > 0, turnos: turnos.length ? turnos : [{ inicio: '09:00', fim: '18:00' }] }
  })
}

/** professionalId: barbeiro editando só o próprio horário. */
export default function Hours({ org, professionalId }: { org: string; professionalId?: string | null }) {
  const [pros, setPros] = useState<{ id: string; display_name: string }[]>([])
  const [pro, setPro] = useState<string | null>(null)
  const [dias, setDias] = useState<Dia[]>([])
  const [removidos, setRemovidos] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let q = supabase.from('professionals').select('id, display_name').eq('organization_id', org).eq('active', true)
    if (professionalId) q = q.eq('id', professionalId)
    q.order('display_name')
      .then(({ data }) => { setPros(data ?? []); if (data?.[0]) setPro(data[0].id) })
  }, [org, professionalId])

  useEffect(() => {
    if (!pro) return
    let atual = true
    setDias([]); setRemovidos([]); setError(null); setSaved(false)
    supabase.from('availability').select('id, weekday, start_time, end_time, active').eq('organization_id', org).eq('professional_id', pro)
      .then(({ data, error }) => {
        if (!atual) return
        if (error) setError(errorMessage(error))
        else setDias(montarDias((data ?? []) as Linha[]))
      })
    return () => { atual = false }
  }, [org, pro])

  const mudarDia = (weekday: number, f: (d: Dia) => Dia) => { setSaved(false); setError(null); setDias((ds) => ds.map((d) => (d.weekday === weekday ? f(d) : d))) }
  const mudarTurno = (weekday: number, i: number, p: Partial<Turno>) =>
    mudarDia(weekday, (d) => ({ ...d, turnos: d.turnos.map((t, j) => (j === i ? { ...t, ...p } : t)) }))

  function adicionarTurno(d: Dia) {
    const partes = dividirTurno(d.turnos[0])
    if (!partes) return setError(`${WEEKDAYS_LONG[d.weekday]}: não sobra espaço para outro turno. Termine o primeiro mais cedo.`)
    mudarDia(d.weekday, (x) => ({ ...x, turnos: [{ ...x.turnos[0], ...partes[0] }, partes[1]] }))
  }

  function removerTurno(d: Dia, i: number) {
    const { id } = d.turnos[i]
    if (id) setRemovidos((r) => [...r, id])
    mudarDia(d.weekday, (x) => ({ ...x, turnos: x.turnos.filter((_, j) => j !== i) }))
  }

  async function gravar() {
    // O id de cada turno novo é guardado na hora: se algo falhar no meio, salvar de novo não duplica.
    for (const d of dias) {
      for (const [i, t] of d.turnos.entries()) {
        // Dia fechado com horário incompleto: só marca como fechado.
        if (!d.active && erroNosTurnos([t])) {
          const { error } = t.id ? await supabase.from('availability').update({ active: false }).eq('id', t.id) : { error: null }
          if (error) return error
          continue
        }
        const linha = { weekday: d.weekday, start_time: t.inicio, end_time: t.fim, active: d.active, professional_id: pro, organization_id: org }
        if (t.id) {
          const { error } = await supabase.from('availability').update(linha).eq('id', t.id)
          if (error) return error
        } else if (d.active) {
          const { data, error } = await supabase.from('availability').insert(linha).select('id').single()
          if (error) return error
          setDias((ds) => ds.map((x) => (x.weekday === d.weekday ? { ...x, turnos: x.turnos.map((y, j) => (j === i ? { ...y, id: data.id } : y)) } : x)))
        }
      }
    }
    if (removidos.length) {
      const { error } = await supabase.from('availability').delete().in('id', removidos)
      if (error) return error
      setRemovidos([])
    }
    return null
  }

  async function save() {
    setError(null); setSaved(false)
    for (const d of dias) {
      const erro = d.active && erroNosTurnos(d.turnos)
      if (erro) return setError(`${WEEKDAYS_LONG[d.weekday]}: ${erro}`)
    }
    setBusy(true)
    const erro = await gravar()
    setBusy(false)
    if (erro) setError(errorMessage(erro)); else setSaved(true)
  }

  return (
    <div className="stack">
      <h2>Horários de atendimento</h2>
      <p className="muted small">Para no almoço? Toque em “+ 2º turno” e separe manhã e tarde. O intervalo não aparece para o cliente agendar.</p>
      {pros.length > 1 && (
        <div className="chips">{pros.map((p) => <button key={p.id} disabled={busy} className={'chip' + (p.id === pro ? ' on' : '')} onClick={() => setPro(p.id)}>{p.display_name}</button>)}</div>
      )}
      <fieldset className="list hours-list" disabled={busy}>
        {dias.map((d) => {
          const nome = WEEKDAYS_LONG[d.weekday], dois = d.turnos.length > 1
          return (
            <div key={d.weekday} className={'card hours' + (d.active ? '' : ' off')}>
              <label className="check"><input type="checkbox" checked={d.active} onChange={(e) => mudarDia(d.weekday, (x) => ({ ...x, active: e.target.checked }))} /> {nome}</label>
              {!d.active ? <span className="muted small">Fechado</span> : (
                <div className="turnos">
                  {d.turnos.map((t, i) => {
                    const rotulo = dois ? `${nome}, ${i + 1}º turno` : nome
                    return (
                      <div key={i} className="turno">
                        {i > 0 && d.turnos[i - 1].fim < t.inicio && <span className="muted small">Intervalo das {d.turnos[i - 1].fim} às {t.inicio}</span>}
                        <div className="times">
                          <input type="time" step="900" aria-label={`${rotulo}: início`} value={t.inicio} onChange={(e) => mudarTurno(d.weekday, i, { inicio: e.target.value })} />
                          <span>às</span>
                          <input type="time" step="900" aria-label={`${rotulo}: fim`} value={t.fim} onChange={(e) => mudarTurno(d.weekday, i, { fim: e.target.value })} />
                        </div>
                        {i > 0 && <button type="button" className="link small" aria-label={`Remover ${i + 1}º turno de ${nome}`} onClick={() => removerTurno(d, i)}>Remover {i + 1}º turno</button>}
                      </div>
                    )
                  })}
                  {d.turnos.length < MAX_TURNOS && <button type="button" className="link small" aria-label={`Adicionar 2º turno em ${nome}`} onClick={() => adicionarTurno(d)}>+ 2º turno</button>}
                </div>
              )}
            </div>
          )
        })}
      </fieldset>
      {error && <p className="alert">{error}</p>}
      {saved && <p className="note">Horários salvos.</p>}
      <button className="btn primary" disabled={busy || !dias.length} onClick={save}>{busy ? 'Salvando…' : 'Salvar horários'}</button>
      <p className="muted small">O último horário oferecido em cada turno é o fim dele menos a duração do serviço.</p>
    </div>
  )
}
