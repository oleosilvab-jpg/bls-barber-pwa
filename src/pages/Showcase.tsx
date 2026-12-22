import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import Avatar from '../lib/Avatar'
import { displayName, hasTeam, logoUrl, useCatalog } from '../lib/catalog'
import { useOrg, useOwnHost } from '../lib/org'
import { errorMessage, supabase } from '../lib/supabase'
import { showcaseUrl, type PublicPost } from '../lib/showcase'
import BackLinks from './BackLinks'
import Modal from './admin/Modal'
import Reviews, { Stars } from './Reviews'

const PAGE = 30

const fetchPosts = (slug: string, professionalId: string | null, limit: number, offset: number) =>
  supabase.rpc('get_public_showcase_v1', { p_organization_slug: slug, p_professional_id: professionalId, p_limit: limit, p_offset: offset })

function Grid({ posts, onOpen }: { posts: PublicPost[]; onOpen: (p: PublicPost) => void }) {
  return (
    <div className="feed-grid">
      {posts.map((p) => (
        <button key={p.id} type="button" onClick={() => onOpen(p)} aria-label={p.caption ? `Ver foto: ${p.caption}` : `Ver trabalho de ${p.professional_name}`}>
          <img src={showcaseUrl(p.image_path)} alt="" loading="lazy" />
        </button>
      ))}
    </div>
  )
}

function Photo({ post, onClose }: { post: PublicPost; onClose: () => void }) {
  return (
    <Modal title={post.professional_name} onClose={onClose}>
      <img className="feed-photo" src={showcaseUrl(post.image_path)} alt={post.caption ?? `Trabalho de ${post.professional_name}`} />
      {post.caption && <p>{post.caption}</p>}
      <Link to={`/agendar?profissional=${post.professional_id}`} className="btn primary">Agendar com {post.professional_name}</Link>
    </Modal>
  )
}

/** Prévia na página da barbearia: as fotos mais novas e a média das avaliações. Some quando não há nenhuma das duas.
 *  photos=false: só as avaliações (na equipe, as fotos ficam em "Meus trabalhos" de cada barbeiro). */
export function ShowcasePreview({ slug, photos = true }: { slug: string; photos?: boolean }) {
  const [posts, setPosts] = useState<PublicPost[]>([])
  const [rating, setRating] = useState<{ count: number; average: number | null } | null>(null)
  const [open, setOpen] = useState<PublicPost | null>(null)
  const close = useCallback(() => setOpen(null), [])
  useEffect(() => {
    let alive = true
    setPosts([]); setRating(null)
    supabase.rpc('get_public_reviews_v1', { p_organization_slug: slug, p_professional_id: null, p_limit: 1, p_offset: 0 })
      .then(({ data }) => { if (alive) setRating(data as { count: number; average: number | null } | null) })
    if (photos) fetchPosts(slug, null, 6, 0).then(({ data }) => { if (alive) setPosts((data ?? []) as PublicPost[]) })
    return () => { alive = false }
  }, [slug, photos])
  const rated = !!rating && rating.count > 0 && rating.average !== null
  if (posts.length === 0 && !rated) return null
  return (
    <section className="stack tight">
      <div className="row"><h2>{posts.length ? 'Trabalhos' : 'Avaliações'}</h2><Link to="/vitrine">{posts.length ? 'Ver todos' : 'Ver todas'}</Link></div>
      {posts.length > 0 && <Grid posts={posts} onOpen={setOpen} />}
      {rated && (
        <Link to="/vitrine" className="card row">
          <span><strong className="price">{Number(rating.average).toLocaleString('pt-BR', { minimumFractionDigits: 1 })}</strong> <Stars n={Number(rating.average)} /></span>
          <span className="muted small">{rating.count} {rating.count === 1 ? 'avaliação' : 'avaliações'}</span>
        </Link>
      )}
      {open && <Photo post={open} onClose={close} />}
    </section>
  )
}

/** Vitrine: /vitrine (barbearia toda) ou /vitrine?profissional=<id>. */
export default function Showcase() {
  const org = useOrg()
  const ownHost = useOwnHost()
  const slug = org?.slug ?? ''
  const { catalog, error: catalogError } = useCatalog(org?.slug)
  const [params, setParams] = useSearchParams()
  const professionalId = params.get('profissional')
  const [posts, setPosts] = useState<PublicPost[] | null>(null)
  const [more, setMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<PublicPost | null>(null)
  const close = useCallback(() => setOpen(null), [])

  useEffect(() => {
    let alive = true
    setPosts(null); setMore(false); setError(null)
    fetchPosts(slug, professionalId, PAGE, 0).then(({ data, error }) => {
      if (!alive) return
      if (error) setError(errorMessage(error))
      const rows = (data ?? []) as PublicPost[]
      setPosts(rows); setMore(rows.length === PAGE)
    })
    return () => { alive = false }
  }, [slug, professionalId])

  async function loadMore() {
    setLoadingMore(true)
    const { data, error } = await fetchPosts(slug, professionalId, PAGE, posts?.length ?? 0)
    setLoadingMore(false)
    if (error) { setError(errorMessage(error)); return }
    const rows = (data ?? []) as PublicPost[]
    setPosts((old) => [...(old ?? []), ...rows.filter((r) => !old?.some((o) => o.id === r.id))])
    setMore(rows.length === PAGE)
  }

  const pros = catalog?.professionals ?? []
  const pro = pros.find((p) => p.id === professionalId) ?? (pros.length === 1 ? pros[0] : undefined)
  const team = hasTeam(catalog)
  const own = team ? pro : undefined // na equipe, a foto e o texto são de cada barbeiro
  const name = pro?.display_name ?? displayName(catalog) ?? org?.name ?? ''

  return (
    <div className="stack">
      {own ? <BackLinks ownHost={ownHost} /> : <Link to="/perfil" className="link left">← Voltar</Link>}
      <div className="feed-head">
        <Avatar url={own ? own.photo_path && showcaseUrl(own.photo_path) : logoUrl(catalog?.organization.logo_path)} name={name} />
        <div>
          <h1>{name}</h1>
          {pro && <p className="muted small">{displayName(catalog)}</p>}
        </div>
      </div>
      {(own ?? catalog?.organization)?.bio && <p className="bio">{(own ?? catalog!.organization).bio}</p>}
      {pros.length > 1 && (
        <div className="chips">
          <button type="button" className={'chip' + (professionalId ? '' : ' on')} onClick={() => setParams({}, { replace: true })}>Todos</button>
          {pros.map((p) => <button key={p.id} type="button" className={'chip' + (p.id === professionalId ? ' on' : '')} onClick={() => setParams({ profissional: p.id }, { replace: true })}>{p.display_name}</button>)}
        </div>
      )}
      <Link to={pro ? `/agendar?profissional=${pro.id}` : '/agendar'} className="btn primary">{pro ? `Agendar com ${pro.display_name}` : 'Agendar agora'}</Link>

      {(error ?? (!catalog && catalogError)) && <p className="alert">{error ?? catalogError}</p>}
      {posts === null && <div className="card skeleton" />}
      {posts?.length === 0 && !error && <p className="muted">Nenhum trabalho publicado ainda.</p>}
      {posts && <Grid posts={posts} onOpen={setOpen} />}
      {more && <button type="button" className="btn ghost" disabled={loadingMore} onClick={loadMore}>{loadingMore ? 'Carregando…' : 'Ver mais fotos'}</button>}

      <Reviews orgSlug={slug} professionalId={pro?.id ?? null} />

      {open && <Photo post={open} onClose={close} />}
    </div>
  )
}
