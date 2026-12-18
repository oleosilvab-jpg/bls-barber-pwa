import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../lib/supabase'

type Row = {
  id: string; name: string; slug: string; organization_type: string; city: string | null; region: string | null
  owner_email: string; status: string; listed: boolean; created_at: string; services_count: number; hours_count: number
}

export default function BlsAdmin() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = () => supabase.rpc('admin_list_organizations_v1').then(({ data, error }) => {
    if (error) setError(errorMessage(error))
    setRows((data ?? []) as Row[])
  })
  useEffect(() => { load() }, [])

  async function set(r: Row, listed: boolean, status?: 'active' | 'suspended') {
    setBusy(r.id); setError(null)
    const { error } = await supabase.rpc('admin_set_organization_listing_v1', { p_organization_id: r.id, p_listed: listed, p_status: status ?? null })
    setBusy(null)
    if (error) setError(errorMessage(error)); else load()
  }

  const pending = rows?.filter((r) => !r.listed && r.status === 'active') ?? []
  const others = rows?.filter((r) => r.listed || r.status !== 'active') ?? []

  const card = (r: Row) => (
    <div key={r.id} className={'card stack tight' + (r.status !== 'active' ? ' off' : '')}>
      <div className="row">
        <strong>{r.name}</strong>
        <span className={'badge ' + (r.status !== 'active' ? 'rejected' : r.listed ? 'approved' : 'pending')}>
          {r.status !== 'active' ? 'Suspensa' : r.listed ? 'Na busca' : 'Aguardando'}
        </span>
      </div>
      <div className="muted small">
        {r.organization_type === 'solo' ? 'A domicílio' : 'Barbearia'} · {[r.region, r.city].filter(Boolean).join(', ') || 'sem região'}<br />
        {r.owner_email} · desde {new Date(r.created_at).toLocaleDateString('pt-BR')}<br />
        {r.services_count} serviço(s) · {r.hours_count} dia(s) de atendimento
      </div>
      <div className="actions">
        {r.status === 'active' && !r.listed && <button className="btn small primary" disabled={busy === r.id} onClick={() => set(r, true)}>Aprovar</button>}
        {r.status === 'active' && r.listed && <button className="btn small" disabled={busy === r.id} onClick={() => set(r, false)}>Tirar da busca</button>}
        {r.status === 'active'
          ? <button className="btn small danger" disabled={busy === r.id} onClick={() => set(r, false, 'suspended')}>Suspender</button>
          : <button className="btn small" disabled={busy === r.id} onClick={() => set(r, false, 'active')}>Reativar</button>}
      </div>
    </div>
  )

  return (
    <div className="stack">
      <h1>Cadastros de barbearias</h1>
      {error && <p className="alert">{error}</p>}
      {rows === null && <div className="card skeleton" />}
      <section className="stack tight">
        <h2>Aguardando aprovação {pending.length > 0 && <span className="count">{pending.length}</span>}</h2>
        {rows && pending.length === 0 && <p className="muted small">Nenhum cadastro novo.</p>}
        <div className="list">{pending.map(card)}</div>
      </section>
      {others.length > 0 && (
        <section className="stack tight">
          <h2>Todas</h2>
          <div className="list">{others.map(card)}</div>
        </section>
      )}
    </div>
  )
}
