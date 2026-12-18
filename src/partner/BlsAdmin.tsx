import { useEffect, useState } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import Professionals from './Professionals'
import Finance from './Finance'
import { errorMessage, supabase } from '../lib/supabase'

type Row = {
  id: string; name: string; slug: string; organization_type: string; city: string | null; region: string | null
  owner_email: string; status: string; approval_status?: 'pending' | 'approved' | 'rejected'; listed: boolean; created_at: string; services_count: number; hours_count: number
  plan_code?: string | null; plan_status?: string | null; current_period_end?: string | null; access_active?: boolean | null
  request_message?: string | null; request_at?: string | null
}

export default function BlsAdmin() {
  return (
    <div className="stack">
      <nav className="subtabs">
        <NavLink to="/bls" end>Barbearias</NavLink>
        <NavLink to="/bls/profissionais">Profissionais</NavLink>
        <NavLink to="/bls/financeiro">Financeiro</NavLink>
      </nav>
      <Routes>
        <Route index element={<Organizations />} />
        <Route path="profissionais" element={<Professionals />} />
        <Route path="financeiro" element={<Finance />} />
      </Routes>
    </div>
  )
}

function Organizations() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = async () => {
    let { data, error } = await supabase.rpc('admin_list_organizations_v4')
    if (error && /admin_list_organizations_v4|schema cache/i.test(error.message)) ({ data, error } = await supabase.rpc('admin_list_organizations_v2'))
    // Banco sem a Fase 2: lista antiga, onde "na busca" equivale a aprovada.
    if (error && /admin_list_organizations_v2|schema cache/i.test(error.message)) ({ data, error } = await supabase.rpc('admin_list_organizations_v1'))
    if (error) setError(errorMessage(error))
    setRows(((data ?? []) as Row[]).map((r) => ({ ...r, approval_status: r.approval_status ?? (r.listed ? 'approved' : 'pending') })))
  }
  useEffect(() => { load() }, [])

  async function set(r: Row, listed: boolean, status?: 'active' | 'suspended') {
    setBusy(r.id); setError(null)
    const { error } = await supabase.rpc('admin_set_organization_listing_v1', { p_organization_id: r.id, p_listed: listed, p_status: status ?? null })
    setBusy(null)
    if (error) setError(errorMessage(error)); else load()
  }

  async function setApproval(r: Row, status: 'approved' | 'rejected' | 'pending') {
    if (status === 'rejected' && !confirm(`Recusar o cadastro de ${r.name}?`)) return
    setBusy(r.id); setError(null)
    const { error } = await supabase.rpc('admin_set_organization_approval_v1', { p_organization_id: r.id, p_approval_status: status })
    setBusy(null)
    if (error) setError(errorMessage(error)); else load()
  }

  async function renew(r: Row) {
    const days = Number(prompt(`Renovar ${r.name} por quantos dias?`, '30'))
    if (!days) return
    setBusy(r.id); setError(null)
    const { error } = await supabase.rpc('admin_renew_subscription_v1', { p_organization_id: r.id, p_days: days })
    setBusy(null)
    if (error) setError(errorMessage(error)); else load()
  }

  async function setPlan(r: Row, plan: string) {
    setBusy(r.id); setError(null)
    const { error } = await supabase.rpc('admin_set_organization_plan_v1', { p_organization_id: r.id, p_plan_code: plan, p_status: r.plan_status === 'trial' ? 'trial' : 'active' })
    setBusy(null)
    if (error) setError(errorMessage(error)); else load()
  }

  const requests = rows?.filter((r) => r.request_at) ?? []
  const pending = rows?.filter((r) => r.approval_status === 'pending' && r.status === 'active') ?? []
  const others = rows?.filter((r) => !(r.approval_status === 'pending' && r.status === 'active')) ?? []
  const label = (r: Row) => r.status !== 'active' ? ['rejected', 'Suspensa']
    : r.approval_status === 'rejected' ? ['rejected', 'Recusada']
    : r.approval_status === 'pending' ? ['pending', 'Aguardando']
    : r.listed ? ['approved', 'Aprovada · na busca'] : ['approved', 'Aprovada · fora da busca']

  const card = (r: Row) => (
    <div key={r.id} className={'card stack tight' + (r.status !== 'active' ? ' off' : '')}>
      <div className="row">
        <strong>{r.name}</strong>
        <span className={'badge ' + label(r)[0]}>{label(r)[1]}</span>
      </div>
      <div className="muted small">
        {r.organization_type === 'solo' ? 'A domicílio' : 'Barbearia'} · {[r.region, r.city].filter(Boolean).join(', ') || 'sem região'}<br />
        {r.owner_email} · desde {new Date(r.created_at).toLocaleDateString('pt-BR')}<br />
        {r.services_count} serviço(s) · {r.hours_count} dia(s) de atendimento · /{r.slug}
        {r.plan_code && <><br />Plano {r.plan_code === 'white_label' ? 'White Label' : 'padrão'}{r.plan_status === 'trial' ? ' (teste)' : ''} · {r.current_period_end ? `${r.access_active ? 'vence' : 'venceu'} em ${new Date(r.current_period_end).toLocaleDateString('pt-BR')}` : 'sem vencimento'}</>}
        {r.request_at && <><br /><b>Pediu renovação</b>{r.request_message ? `: “${r.request_message}”` : ''}</>}
      </div>
      <div className="actions">
        {r.status === 'active' && !r.listed && r.approval_status !== 'rejected' && <button className="btn small primary" disabled={busy === r.id} onClick={() => set(r, true)}>{r.approval_status === 'approved' ? 'Colocar na busca' : 'Aprovar e publicar'}</button>}
        {r.status === 'active' && r.approval_status === 'pending' && <button className="btn small" disabled={busy === r.id} onClick={() => setApproval(r, 'approved')}>Aprovar sem busca</button>}
        {r.status === 'active' && r.approval_status === 'pending' && <button className="btn small danger" disabled={busy === r.id} onClick={() => setApproval(r, 'rejected')}>Recusar</button>}
        {r.status === 'active' && r.approval_status === 'rejected' && <button className="btn small" disabled={busy === r.id} onClick={() => setApproval(r, 'pending')}>Reabrir análise</button>}
        {r.status === 'active' && r.listed && <button className="btn small" disabled={busy === r.id} onClick={() => set(r, false)}>Tirar da busca</button>}
        {r.plan_code && <button className="btn small" disabled={busy === r.id} onClick={() => renew(r)}>Renovar acesso</button>}
        {r.plan_code && <button className="btn small ghost" disabled={busy === r.id} onClick={() => setPlan(r, r.plan_code === 'white_label' ? 'standard' : 'white_label')}>{r.plan_code === 'white_label' ? 'Voltar ao plano padrão' : 'Passar para White Label'}</button>}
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
      {requests.length > 0 && (
        <section className="stack tight">
          <h2>Pedidos de renovação <span className="count">{requests.length}</span></h2>
          <div className="list">{requests.map(card)}</div>
        </section>
      )}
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
