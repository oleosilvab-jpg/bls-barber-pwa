import { useState } from 'react'
import { Link } from 'react-router-dom'
import { orgLabel, useAdmOrgs } from './orgs'

const initials = (name: string) => name.replace(/^BLS Barber( Pro)?\s*-\s*/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

/** Início do ADM: as barbearias cadastradas, em ícones. Toque para abrir a ficha. */
export default function Home({ base }: { base: string }) {
  const { rows, error } = useAdmOrgs()
  const [q, setQ] = useState('')
  const term = q.trim().toLowerCase()
  const shown = (rows ?? []).filter((r) => !term || [r.name, r.slug, r.city, r.region, r.owner_email].some((v) => v?.toLowerCase().includes(term)))
  const pending = (rows ?? []).filter((r) => r.approval_status === 'pending' && r.status === 'active').length
  const overdue = (rows ?? []).filter((r) => r.plan_code && r.access_active === false && r.status === 'active').length

  return (
    <div className="stack">
      <div>
        <p className="eyebrow">Início</p>
        <h1>Barbearias cadastradas</h1>
      </div>
      <div className="stats">
        <div className="card stat"><b>{rows?.length ?? '…'}</b><span className="muted small">cadastros</span></div>
        <Link to={base + '/gestao'} className="card stat"><b>{pending}</b><span className="muted small">aguardando aprovação</span></Link>
        <Link to={base + '/gestao/inadimplentes'} className="card stat"><b>{overdue}</b><span className="muted small">inadimplentes</span></Link>
      </div>
      {error && <p className="alert">{error}</p>}
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome, cidade, bairro ou e-mail" />
      {rows === null && <div className="card skeleton" />}
      {rows && shown.length === 0 && <p className="muted small">{rows.length ? 'Nenhuma barbearia encontrada.' : 'Nenhuma barbearia cadastrada ainda.'}</p>}
      <div className="shop-grid">
        {shown.map((r) => {
          const [cls, text] = orgLabel(r)
          return (
            <Link key={r.id} to={`${base}/b/${r.id}`} className={'shop-tile' + (r.status !== 'active' ? ' off' : '')}>
              <span className="shop-icon">{initials(r.name) || 'B'}</span>
              <strong>{r.name}</strong>
              <span className="muted small">{r.organization_type === 'solo' ? 'A domicílio' : 'Barbearia'}{r.city ? ` · ${r.city}` : ''}</span>
              <span className={'badge ' + cls}>{text}</span>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
