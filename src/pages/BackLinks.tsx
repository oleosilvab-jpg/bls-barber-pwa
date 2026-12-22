import { Link } from 'react-router-dom'

/** Caminhos de volta de quem está vendo um barbeiro da equipe. No endereço próprio da barbearia não há lista de barbearias. */
export default function BackLinks({ ownHost }: { ownHost: boolean }) {
  return (
    <nav className="back-links" aria-label="Voltar">
      <Link to="/perfil" state={{ equipe: true }} className="link left">← Ver os outros barbeiros</Link>
      <div>
        <Link to="/perfil" className="link left">Voltar para a barbearia</Link>
        {!ownHost && <Link to="/" className="link left">Outras barbearias</Link>}
      </div>
    </nav>
  )
}
