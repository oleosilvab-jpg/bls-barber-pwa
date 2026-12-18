import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../lib/supabase'

type Pro = {
  membership_id: string; user_id: string | null; full_name: string | null; email: string | null; phone: string | null
  role: string; member_status: string; joined_at: string; last_sign_in_at: string | null
  organization_id: string; organization_name: string; organization_slug: string; city: string | null
  organization_status: string; approval_status: string
  plan_code: string | null; plan_status: string | null; current_period_end: string | null
  days_left: number | null; access_active: boolean; open_request: boolean
}

type Filter = 'all' | 'expiring' | 'expired' | 'request' | 'noexpiry'

const ROLE: Record<string, string> = { owner: 'Dono', admin: 'Gerente', manager: 'Gerente', barber: 'Barbeiro', professional: 'Profissional' }
const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString('pt-BR') : '—')

function situation(p: Pro): [string, string] {
  if (p.organization_status !== 'active') return ['rejected', 'Suspensa']
  if (p.days_left === null) return ['approved', 'Sem vencimento']
  if (!p.access_active) return ['rejected', `Vencida há ${Math.abs(p.days_left)} dia(s)`]
  if (p.days_left <= 5) return ['pending', `Vence em ${p.days_left} dia(s)`]
  return ['approved', `${p.days_left} dia(s) restantes`]
}

export default function Professionals() {
  const [rows, setRows] = useState<Pro[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  const load = async () => {
    const { data, error } = await supabase.rpc('admin_list_professionals_v1')
    if (error) setError(errorMessage(error))
    setRows((data ?? []) as Pro[])
  }
  useEffect(() => { load() }, [])

  async function renew(p: Pro) {
    const days = Number(prompt(`Renovar ${p.organization_name} por quantos dias?`, '30'))
    if (!days) return
    setBusy(p.organization_id); setError(null)
    const { error } = await supabase.rpc('admin_renew_subscription_v1', { p_organization_id: p.organization_id, p_days: days })
    setBusy(null)
    if (error) setError(errorMessage(error)); else load()
  }

  const all = rows ?? []
  const counts = {
    all: all.length,
    expiring: all.filter((p) => p.access_active && p.days_left !== null && p.days_left <= 5).length,
    expired: all.filter((p) => !p.access_active).length,
    request: all.filter((p) => p.open_request).length,
    noexpiry: all.filter((p) => p.days_left === null).length,
  }

  const term = q.trim().toLowerCase()
  const shown = all.filter((p) => {
      if (filter === 'expiring' && !(p.access_active && p.days_left !== null && p.days_left <= 5)) return false
      if (filter === 'expired' && p.access_active) return false
      if (filter === 'request' && !p.open_request) return false
      if (filter === 'noexpiry' && p.days_left !== null) return false
      if (!term) return true
      return [p.full_name, p.email, p.phone, p.organization_name, p.organization_slug, p.city]
        .some((v) => v?.toLowerCase().includes(term))
    })

  function exportCsv() {
    const head = ['Nome', 'E-mail', 'Telefone', 'Função', 'Barbearia', 'Link', 'Cidade', 'Plano', 'Situação do plano', 'Vencimento', 'Dias restantes', 'Acesso ativo', 'Entrou em', 'Último acesso']
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines = shown.map((p) => [p.full_name, p.email, p.phone, ROLE[p.role] ?? p.role, p.organization_name, '/' + p.organization_slug, p.city,
      p.plan_code === 'white_label' ? 'White Label' : 'Padrão', p.plan_status, fmt(p.current_period_end), p.days_left ?? '', p.access_active ? 'sim' : 'não',
      fmt(p.joined_at), fmt(p.last_sign_in_at)].map(esc).join(';'))
    const blob = new Blob(['\ufeff' + [head.map(esc).join(';'), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `profissionais-bls-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const chip = (f: Filter, text: string) => (
    <button type="button" className={'chip' + (filter === f ? ' on' : '')} onClick={() => setFilter(f)}>{text} ({counts[f]})</button>
  )

  return (
    <div className="stack">
      <div className="row">
        <h1>Profissionais</h1>
        <button className="btn small ghost" disabled={!shown.length} onClick={exportCsv}>Exportar planilha</button>
      </div>
      {error && <p className="alert">{error}</p>}
      <div className="stats">
        <div className="card stat"><b>{counts.all}</b><span className="muted small">perfis</span></div>
        <div className="card stat"><b>{counts.expiring}</b><span className="muted small">vencem em até 5 dias</span></div>
        <div className="card stat"><b>{counts.expired}</b><span className="muted small">vencidos</span></div>
        <div className="card stat"><b>{counts.request}</b><span className="muted small">pediram renovação</span></div>
      </div>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome, e-mail, telefone ou barbearia" />
      <div className="chips">
        {chip('all', 'Todos')}
        {chip('expiring', 'Vencendo')}
        {chip('expired', 'Vencidos')}
        {chip('request', 'Pediram renovação')}
        {chip('noexpiry', 'Sem vencimento')}
      </div>
      {rows === null && <div className="card skeleton" />}
      {rows && shown.length === 0 && <p className="muted small">Nenhum profissional encontrado.</p>}
      <div className="list">
        {shown.map((p) => {
          const [cls, text] = situation(p)
          return (
            <div key={p.membership_id} className={'card stack tight' + (p.organization_status !== 'active' ? ' off' : '')}>
              <div className="row">
                <strong>{p.full_name || p.email || 'Sem nome'}</strong>
                <span className={'badge ' + cls}>{text}</span>
              </div>
              <div className="muted small">
                {ROLE[p.role] ?? p.role}{p.member_status !== 'active' ? ` (${p.member_status === 'invited' ? 'convite pendente' : p.member_status})` : ''} em <b>{p.organization_name}</b> · /{p.organization_slug}{p.city ? ` · ${p.city}` : ''}<br />
                {p.email && <><a href={`mailto:${p.email}`}>{p.email}</a> · </>}
                {p.phone ? <a href={`https://wa.me/55${p.phone.replace(/\D/g, '').replace(/^55/, '')}`} target="_blank" rel="noreferrer">{p.phone}</a> : 'sem telefone'}<br />
                Plano {p.plan_code === 'white_label' ? 'White Label' : 'padrão'}{p.plan_status === 'trial' ? ' (teste)' : ''} · vencimento {fmt(p.current_period_end)}<br />
                Entrou em {fmt(p.joined_at)} · último acesso {fmt(p.last_sign_in_at)}
                {p.open_request && <><br /><b>Pediu renovação</b></>}
              </div>
              {p.role === 'owner' && p.plan_code && (
                <div className="actions">
                  <button className="btn small" disabled={busy === p.organization_id} onClick={() => renew(p)}>Renovar acesso</button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
