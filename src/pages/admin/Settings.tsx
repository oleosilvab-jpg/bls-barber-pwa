import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'

export default function Settings({ org }: { org: string }) {
  const [travel, setTravel] = useState<number | ''>('')
  const [id, setId] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('app_settings').select('id, travel_minutes').eq('organization_id', org).maybeSingle()
      .then(({ data }) => { if (data) { setId(data.id); setTravel(data.travel_minutes ?? 30) } })
  }, [org])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setMsg(null); setError(null)
    const { error } = id
      ? await supabase.from('app_settings').update({ travel_minutes: Number(travel) }).eq('id', id)
      : await supabase.from('app_settings').insert({ organization_id: org, travel_minutes: Number(travel) })
    if (error) setError(errorMessage(error)); else setMsg('Ajustes salvos.')
  }

  const link = window.location.origin + window.location.pathname + '#/agendar'
  return (
    <div className="stack">
      <h2>Ajustes</h2>
      <form className="card stack" onSubmit={save}>
        <label>Tempo de deslocamento entre clientes (min)
          <input type="number" min="0" step="5" inputMode="numeric" value={travel} onChange={(e) => setTravel(e.target.value === '' ? '' : Number(e.target.value))} />
        </label>
        <p className="muted small">O app deixa esse intervalo livre antes e depois de cada atendimento.</p>
        {error && <p className="alert">{error}</p>}
        {msg && <p className="note">{msg}</p>}
        <button className="btn primary">Salvar</button>
      </form>
      <div className="card stack">
        <strong>Link de agendamento para os clientes</strong>
        <code className="link-box">{link}</code>
        <button className="btn" onClick={() => navigator.share ? navigator.share({ title: 'Agende comigo', url: link }) : navigator.clipboard.writeText(link).then(() => setMsg('Link copiado.'))}>Compartilhar link</button>
      </div>
    </div>
  )
}
