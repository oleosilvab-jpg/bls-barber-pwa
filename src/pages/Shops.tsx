import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Avatar from '../lib/Avatar'
import { displayName, logoUrl, useCatalog } from '../lib/catalog'
import { setOrg } from '../lib/org'
import { ORG_SLUG, errorMessage, supabase } from '../lib/supabase'

type Shop = { name: string; slug: string; organization_type: string; account_kind?: string; city: string | null; region: string | null; areas?: string[] | null }
type Kind = 'all' | 'fixed' | 'home'

/** Prévia da barbearia: a mesma apresentação da página dela (foto, nome e texto), sem os trabalhos. O cartão todo abre a página. */
function ShopCard({ shop: s, onOpen }: { shop: Shop; onOpen: () => void }) {
  // Foto e texto vêm do catálogo, que já fica guardado para a página seguinte abrir na hora.
  const { catalog } = useCatalog(s.slug)
  const name = displayName(catalog) ?? s.name
  const solo = s.organization_type === 'solo'
  const place = solo && s.areas?.length
    ? `atende ${s.areas.slice(0, 3).join(', ')}${s.areas.length > 3 ? '…' : ''}`
    : [s.region, s.city].filter(Boolean).join(' · ')
  return (
    <article className="hero shop-card">
      <div className="feed-head">
        <Avatar url={logoUrl(catalog?.organization.logo_path)} name={name} />
        <div>
          <h2>{name}</h2>
          <p className="muted small">{solo ? 'A domicílio' : 'Barbearia'}{place && ` · ${place}`}</p>
        </div>
      </div>
      {catalog?.organization.bio && <p className="bio">{catalog.organization.bio}</p>}
      <button type="button" className="btn primary big" aria-label={`Agendar: ${name}`} onClick={onOpen}>Agendar</button>
    </article>
  )
}

export default function Shops() {
  const nav = useNavigate()
  const open = (s: Shop) => { setOrg({ slug: s.slug, name: s.name }); nav('/perfil'); window.scrollTo(0, 0) }
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<Kind>('all')
  const [rows, setRows] = useState<Shop[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const t = setTimeout(async () => {
      let { data, error } = await supabase.rpc('search_public_organizations_v2', { p_query: q.trim(), p_kind: kind })
      if (error && /search_public_organizations_v2|schema cache/i.test(error.message)) {
        ({ data, error } = await supabase.rpc('search_public_organizations', { p_query: q.trim() }))
        if (!error && kind !== 'all') data = (data ?? []).filter((x: Shop) => (kind === 'home') === (x.organization_type === 'solo'))
      }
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
  }, [q, kind])

  return (
    <div className="stack">
      <div>
        <p className="eyebrow">A barbearia mais próxima de você</p>
        <h1>Escolha onde cortar</h1>
        <p className="muted">Barbearias com ponto fixo ou barbeiros que vão até você. Busque pelo nome ou pela sua região.</p>
      </div>
      <input type="search" placeholder="Nome da barbearia, cidade ou bairro" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="chips">
        <button type="button" className={'chip' + (kind === 'all' ? ' on' : '')} onClick={() => setKind('all')}>Todos</button>
        <button type="button" className={'chip' + (kind === 'fixed' ? ' on' : '')} onClick={() => setKind('fixed')}>Barbearias</button>
        <button type="button" className={'chip' + (kind === 'home' ? ' on' : '')} onClick={() => setKind('home')}>A domicílio</button>
      </div>
      {error && <p className="alert">{error}</p>}
      {rows === null && <div className="card skeleton" />}
      {rows?.length === 0 && !error && <p className="muted">Nada encontrado{q ? ` para “${q}”` : ''}.</p>}
      <div className="stack">
        {rows?.map((s) => <ShopCard key={s.slug} shop={s} onOpen={() => open(s)} />)}
      </div>
    </div>
  )
}
