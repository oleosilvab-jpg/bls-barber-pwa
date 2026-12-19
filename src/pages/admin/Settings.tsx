import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import { publicOrgUrl } from '../../lib/org'

export default function Settings({ org }: { org: string }) {
  const [travel, setTravel] = useState<number | ''>('')
  const [barbersManage, setBarbersManage] = useState(true)
  const [id, setId] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loc, setLoc] = useState({ city: '', region: '', address: '', phone: '' })
  const [slug, setSlug] = useState('')
  const [locMsg, setLocMsg] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('app_settings').select('id, travel_minutes, barbers_manage_own_appointments').eq('organization_id', org).maybeSingle()
      .then(({ data }) => { if (data) { setId(data.id); setTravel(data.travel_minutes ?? 30); setBarbersManage(data.barbers_manage_own_appointments ?? true) } })
    supabase.from('organizations').select('slug, city, region, address, phone').eq('id', org).maybeSingle()
      .then(async ({ data, error }) => {
        // Banco sem endereço/telefone ainda: lê só a região.
        if (error) ({ data } = await supabase.from('organizations').select('slug, city, region').eq('id', org).maybeSingle() as never)
        const d = data as { slug: string; city: string | null; region: string | null; address?: string | null; phone?: string | null } | null
        if (d) { setSlug(d.slug); setLoc({ city: d.city ?? '', region: d.region ?? '', address: d.address ?? '', phone: d.phone ?? '' }) }
      })
  }, [org])

  async function saveLoc(e: React.FormEvent) {
    e.preventDefault()
    setLocMsg(null); setError(null)
    const { error } = await supabase.from('organizations').update({
      city: loc.city.trim() || null, region: loc.region.trim() || null, address: loc.address.trim() || null, phone: loc.phone.trim() || null,
    }).eq('id', org)
    if (error) setError(errorMessage(error)); else setLocMsg('Dados salvos. Os clientes já encontram você pela busca.')
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setMsg(null); setError(null)
    const { error } = id
      ? await supabase.from('app_settings').update({ travel_minutes: Number(travel), barbers_manage_own_appointments: barbersManage }).eq('id', id)
      : await supabase.from('app_settings').insert({ organization_id: org, travel_minutes: Number(travel), barbers_manage_own_appointments: barbersManage })
    if (error) setError(errorMessage(error)); else setMsg('Ajustes salvos.')
  }

  const link = slug ? publicOrgUrl(slug) : window.location.origin
  return (
    <div className="stack">
      <h2>Ajustes</h2>
      <form className="card stack" onSubmit={saveLoc}>
        <strong>Endereço e contato</strong>
        <p className="muted small">Os clientes encontram sua barbearia buscando por esses nomes.</p>
        <label>Cidade<input value={loc.city} onChange={(e) => setLoc({ ...loc, city: e.target.value })} placeholder="Ex.: São Paulo" /></label>
        <label>Região ou bairros<input value={loc.region} onChange={(e) => setLoc({ ...loc, region: e.target.value })} placeholder="Ex.: Zona Sul, Moema, Vila Mariana" /></label>
        <label>Endereço<input value={loc.address} onChange={(e) => setLoc({ ...loc, address: e.target.value })} placeholder="Rua, número e bairro (deixe em branco se atende só a domicílio)" /></label>
        <label>Telefone da barbearia<input type="tel" inputMode="tel" value={loc.phone} onChange={(e) => setLoc({ ...loc, phone: e.target.value })} placeholder="(11) 99999-9999" /></label>
        {locMsg && <p className="note">{locMsg}</p>}
        <button className="btn primary">Salvar endereço e contato</button>
      </form>
      <form className="card stack" onSubmit={save}>
        <label>Tempo de deslocamento entre clientes (min)
          <input type="number" min="0" step="5" inputMode="numeric" value={travel} onChange={(e) => setTravel(e.target.value === '' ? '' : Number(e.target.value))} />
        </label>
        <p className="muted small">O app deixa esse intervalo livre antes e depois de cada atendimento.</p>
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
