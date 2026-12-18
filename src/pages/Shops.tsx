import { useEffect, useState } from 'react'
import { setOrg } from '../lib/org'
import { ORG_SLUG, errorMessage, supabase } from '../lib/supabase'

type Shop = { name: string; slug: string; organization_type: string; city: string | null; region: string | null }

export default function Shops() {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<Shop[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('search_public_organizations', { p_query: q.trim() })
      if (!alive) return
      if (!error) { setError(null); setRows((data ?? []) as Shop[]); return }
      // Enquanto a busca não existe no banco, mostra a barbearia padrão.
      if (/search_public_organizations|function|schema cache/i.test(error.message)) {
        const { data: cat } = await supabase.rpc('get_public_booking_catalog', { p_organization_slug: ORG_SLUG })
        if (!alive) return
        const o = cat?.organization
        const list: Shop[] = o ? [{ name: o.name, slug: o.slug, organization_type: o.organization_type, city: null, region: null }] : []
        setRows(list.filter((s) => !q.trim() || s.name.toLowerCase().includes(q.trim().toLowerCase())))
        return
      }
      setError(errorMessage(error)); setRows([])
    }, q ? 300 : 0)
    return () => { alive = false; clearTimeout(t) }
  }, [q])

  return (
    <div className="stack">
      <div>
        <h1>Escolha a barbearia</h1>
        <p className="muted">Busque pelo nome ou pela sua região.</p>
      </div>
      <input type="search" placeholder="Nome da barbearia, cidade ou bairro" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      {error && <p className="alert">{error}</p>}
      {rows === null && <div className="card skeleton" />}
      {rows?.length === 0 && !error && <p className="muted">Nenhuma barbearia encontrada{q ? ` para “${q}”` : ''}.</p>}
      <div className="list">
        {rows?.map((s) => (
          <button key={s.slug} className="card row selectable" onClick={() => setOrg({ slug: s.slug, name: s.name })}>
            <div>
              <strong>{s.name}</strong>
              <div className="muted small">{[s.region, s.city].filter(Boolean).join(' · ') || (s.organization_type === 'solo' ? 'Barbeiro a domicílio' : 'Barbearia')}</div>
            </div>
            <span className="price">›</span>
          </button>
        ))}
      </div>
    </div>
  )
}
