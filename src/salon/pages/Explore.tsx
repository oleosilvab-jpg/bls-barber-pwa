import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useReturnAfterLogin } from './Login'
import { barberClientUrl } from '../../lib/siteLinks'

type Salon = { name: string; slug: string; city: string | null; region: string | null }

export default function Explore() {
  useReturnAfterLogin()
  const [q, setQ] = useState('')
  const [list, setList] = useState<Salon[] | null>(null)
  useEffect(() => {
    let alive = true
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('search_salons_v1', { p_query: q })
      if (alive) setList((data ?? []) as Salon[])
    }, 250)
    return () => { alive = false; clearTimeout(t) }
  }, [q])
  return (
    <div className="stack">
      <section className="hero">
        <p className="eyebrow">Beleza com hora marcada</p>
        <h1>Encontre seu salão e agende em poucos toques</h1>
        <p className="muted">Escolha os serviços, a profissional e o horário. O salão confirma por aqui.</p>
      </section>
      <input placeholder="Buscar por nome, cidade ou bairro" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar salão" />
      <a className="small" href={barberClientUrl() + '#/barbearias'} style={{ textDecoration: 'underline', alignSelf: 'flex-start' }}>Pesquisar barbearias</a>
      {list === null ? <div className="card sk" /> : list.length === 0 ? (
        <p className="muted">Nenhum salão encontrado{q ? ' para essa busca' : ' ainda'}.</p>
      ) : (
        <div className="stack tight">
          {list.map((s) => (
            <Link key={s.slug} to={`/s/${s.slug}`} className="card pick row">
              <span className="s-avatar" aria-hidden>{s.name.trim().charAt(0).toUpperCase()}</span>
              <div style={{ flex: 1 }}>
                <h2>{s.name}</h2>
                <p className="small muted">{[s.region, s.city].filter(Boolean).join(' · ')}</p>
              </div>
              <span className="small" style={{ color: 'var(--rose)', fontWeight: 700 }}>Agendar</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
