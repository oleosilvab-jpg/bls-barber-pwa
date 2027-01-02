import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import { publicOrgUrl } from '../../lib/org'
import { siteCliente } from '../../lib/siteLinks'

// Pelo app do cliente o mínimo é 24 horas (regra do banco); o profissional pode pedir mais.
const NOTICE: [number, string][] = [[1440, '24 horas (mínimo)'], [2880, '2 dias'], [4320, '3 dias'], [10080, '7 dias']]

export default function Settings({ org }: { org: string }) {
  const [travel, setTravel] = useState<number | ''>('')
  const [barbersManage, setBarbersManage] = useState(true)
  const [notice, setNotice] = useState(1440)
  const [id, setId] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [slug, setSlug] = useState('')

  useEffect(() => {
    supabase.from('app_settings').select('id, travel_minutes, barbers_manage_own_appointments, min_booking_notice_minutes').eq('organization_id', org).maybeSingle()
      .then(({ data }) => { if (data) { setId(data.id); setTravel(data.travel_minutes ?? 30); setBarbersManage(data.barbers_manage_own_appointments ?? true); setNotice(Math.max(1440, data.min_booking_notice_minutes ?? 0)) } })
    supabase.from('organizations').select('slug').eq('id', org).maybeSingle()
      .then(({ data }) => { if (data) setSlug(data.slug) })
  }, [org])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setMsg(null); setError(null)
    const { error } = id
      ? await supabase.from('app_settings').update({ travel_minutes: Number(travel), barbers_manage_own_appointments: barbersManage, min_booking_notice_minutes: notice }).eq('id', id)
      : await supabase.from('app_settings').insert({ organization_id: org, travel_minutes: Number(travel), barbers_manage_own_appointments: barbersManage, min_booking_notice_minutes: notice })
    if (error) setError(errorMessage(error)); else setMsg('Ajustes salvos.')
  }

  const link = slug ? publicOrgUrl(slug) : siteCliente()
  return (
    <div className="stack">
      <h2>Ajustes</h2>
      <form className="card stack" onSubmit={save}>
        <label>Tempo de deslocamento entre clientes (min)
          <input type="number" min="0" step="5" inputMode="numeric" value={travel} onChange={(e) => setTravel(e.target.value === '' ? '' : Number(e.target.value))} />
        </label>
        <p className="muted small">O app deixa esse intervalo livre antes e depois de cada atendimento.</p>
        <label>Antecedência mínima para o agendamento online
          <select value={notice} onChange={(e) => setNotice(Number(e.target.value))}>
            {NOTICE.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </label>
        <p className="muted small">Os clientes só veem no app BLS Barber os horários a partir desse tempo, e todo pedido fica pendente até você confirmar. Pela sua agenda você agenda em qualquer horário, inclusive no mesmo dia e com Encaixe.</p>
        <label className="check"><input type="checkbox" checked={barbersManage} onChange={(e) => setBarbersManage(e.target.checked)} /> Barbeiros da equipe podem aprovar, recusar e concluir os próprios agendamentos</label>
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
