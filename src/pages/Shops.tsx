import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import Avatar from '../lib/Avatar'
import { displayName, logoUrl, useCatalog } from '../lib/catalog'
import { setOrg } from '../lib/org'
import { atendeRegiao, nomeEscolha, useRegiao } from '../lib/regiaoCliente'
import { useShops, type Kind, type Shop } from '../lib/shops'
import { errorMessage } from '../lib/supabase'
import { BarraRegiao } from './Regiao'
import { salonClientUrl } from '../lib/siteLinks'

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
  // Espera a pessoa parar de digitar; sem busca, a lista já carregada aparece na hora.
  const [term, setTerm] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), q ? 300 : 0)
    return () => clearTimeout(t)
  }, [q])
  const { data, error: failure } = useShops(term, kind)
  const error = failure ? errorMessage(failure) : null
  // Enquanto a nova busca não chega, a lista anterior continua na tela.
  const [last, setLast] = useState<Shop[] | null>(null)
  if (data && data !== last) setLast(data)
  const found = data ?? (error ? [] : last)
  // A lista é a da região; a busca procura em todas, para achar uma barbearia pelo nome onde ela estiver.
  const regiao = useRegiao(useAuth().session?.user.id)
  const rows = found && (q.trim() ? found : found.filter((s) => atendeRegiao(s, regiao)))

  return (
    <div className="stack">
      <div>
        <p className="eyebrow">A barbearia mais próxima de você</p>
        <h1>Escolha onde cortar</h1>
        <p className="muted">Barbearias com ponto fixo ou barbeiros que vão até você. Busque pelo nome ou pela sua cidade.</p>
      </div>
      <BarraRegiao regiao={regiao} />
      <input type="search" placeholder="Nome da barbearia, cidade ou bairro" value={q} onChange={(e) => setQ(e.target.value)} />
      <a className="small" href={salonClientUrl()} style={{ textDecoration: 'underline', alignSelf: 'flex-start' }}>Procurar salões de beleza</a>
      <div className="chips">
        <button type="button" className={'chip' + (kind === 'all' ? ' on' : '')} onClick={() => setKind('all')}>Todos</button>
        <button type="button" className={'chip' + (kind === 'fixed' ? ' on' : '')} onClick={() => setKind('fixed')}>Barbearias</button>
        <button type="button" className={'chip' + (kind === 'home' ? ' on' : '')} onClick={() => setKind('home')}>A domicílio</button>
      </div>
      {error && <p className="alert">{error}</p>}
      {rows === null && <div className="card skeleton" />}
      {rows?.length === 0 && !error && <p className="muted">{q || !regiao?.city ? `Nada encontrado${q ? ` para “${q}”` : ''}.` : `Nenhuma opção ${kind === 'fixed' ? 'com ponto fixo ' : kind === 'home' ? 'a domicílio ' : ''}em ${nomeEscolha(regiao)} no momento. Você pode trocar a cidade.`}</p>}
      <div className="stack">
        {rows?.map((s) => <ShopCard key={s.slug} shop={s} onOpen={() => open(s)} />)}
      </div>
    </div>
  )
}
