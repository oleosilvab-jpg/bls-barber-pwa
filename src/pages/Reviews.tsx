import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

type Review = { id: string; rating: number; comment: string | null; author: string; professional_name: string; service_name: string | null; created_at: string }
type Data = { count: number; average: number | null; reviews: Review[] }
const PAGE = 10

export function Stars({ n }: { n: number }) {
  return <span className="stars" role="img" aria-label={`${n.toLocaleString('pt-BR')} de 5 estrelas`}>{[1, 2, 3, 4, 5].map((i) => <span key={i} className={i <= Math.round(n) ? 'on' : ''}>★</span>)}</span>
}

/** Avaliações dos clientes na vitrine. professionalId null = todos os profissionais da barbearia. */
export default function Reviews({ orgSlug, professionalId }: { orgSlug: string; professionalId: string | null }) {
  const [data, setData] = useState<Data | null>(null)
  const [busy, setBusy] = useState(false)
  const fetchPage = async (offset: number) => (await supabase.rpc('get_public_reviews_v1', {
    p_organization_slug: orgSlug, p_professional_id: professionalId, p_limit: PAGE, p_offset: offset,
  })).data as Data | null

  useEffect(() => {
    let alive = true
    setData(null)
    fetchPage(0).then((d) => { if (alive) setData(d) })
    return () => { alive = false }
  }, [orgSlug, professionalId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function more() {
    if (!data) return
    setBusy(true)
    const d = await fetchPage(data.reviews.length)
    setBusy(false)
    if (d) setData({ ...d, reviews: [...data.reviews, ...d.reviews.filter((r) => !data.reviews.some((x) => x.id === r.id))] })
  }

  // Enquanto carrega, ou se a leitura falhar, a vitrine segue sem esta parte.
  if (!data) return null
  return (
    <section className="stack">
      <h2>Avaliações</h2>
      {data.count === 0 || data.average === null ? <p className="muted">Ainda não há avaliações.</p> : <>
        <div className="reviews-total">
          <strong>{Number(data.average).toLocaleString('pt-BR', { minimumFractionDigits: 1 })}</strong>
          <Stars n={Number(data.average)} />
          <span className="muted small">{data.count} {data.count === 1 ? 'avaliação' : 'avaliações'}</span>
        </div>
        <div className="list">
          {data.reviews.map((r) => (
            <div key={r.id} className="card">
              <div className="row"><strong>{r.author}</strong><Stars n={r.rating} /></div>
              <div className="muted small">
                {[r.service_name, professionalId ? null : r.professional_name, new Date(r.created_at).toLocaleDateString('pt-BR')].filter(Boolean).join(' · ')}
              </div>
              {r.comment && <p className="review-text">{r.comment}</p>}
            </div>
          ))}
        </div>
        {data.reviews.length < data.count && <button className="btn" disabled={busy} onClick={more}>{busy ? 'Carregando…' : 'Ver mais avaliações'}</button>}
      </>}
    </section>
  )
}
