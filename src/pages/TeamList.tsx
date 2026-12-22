import { Link } from 'react-router-dom'
import Avatar from '../lib/Avatar'
import type { Professional } from '../lib/catalog'
import { showcaseUrl } from '../lib/showcase'

/** Equipe da barbearia: tocar no barbeiro abre a agenda dele; "Meus trabalhos" abre as fotos dele. */
export default function TeamList({ professionals }: { professionals: Professional[] }) {
  return (
    <div className="list">
      {professionals.map((p) => (
        <article key={p.id} className="card team-card">
          <Link to={`/agendar?profissional=${p.id}`} className="team-pro" aria-label={`Ver horários de ${p.display_name}`}>
            <Avatar url={p.photo_path && showcaseUrl(p.photo_path)} name={p.display_name} />
            <div>
              <strong>{p.display_name}</strong>
              {p.bio && <p className="bio muted small">{p.bio}</p>}
              <span className="price small">Ver horários ›</span>
            </div>
          </Link>
          <Link to={`/vitrine?profissional=${p.id}`} className="btn small" aria-label={`Meus trabalhos, de ${p.display_name}`}>Meus trabalhos</Link>
        </article>
      ))}
    </div>
  )
}
