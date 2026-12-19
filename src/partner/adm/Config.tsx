import { useAuth } from '../../auth'
import Finance from '../Finance'

const APPS = [
  ['BLS Barber', 'App do cliente', '/'],
  ['BLS Barber Pro', 'Gestão para barbearias', '/barbearia/'],
  ['BLS Barber Exclusive', 'Barbeiro a domicílio', '/exclusive/'],
  ['BLS Barber ADM', 'Administração da BLS', '/adm/'],
]

/** Configurações do ADM: preços dos planos, links dos apps e conta. Espaço para novas funções. */
export default function Config() {
  const { session, signOut } = useAuth()
  return (
    <div className="stack">
      <div>
        <p className="eyebrow">Configurações</p>
        <h1>Configurações</h1>
      </div>
      <Finance part="prices" />
      <section className="stack tight">
        <h2>Links dos apps</h2>
        <div className="list">
          {APPS.map(([name, sub, path]) => (
            <a key={path} className="card row" href={location.origin + path} target="_blank" rel="noreferrer">
              <div><strong>{name}</strong><div className="muted small">{sub} · {location.host}{path}</div></div>
              <span className="btn small">Abrir</span>
            </a>
          ))}
        </div>
      </section>
      <section className="card stack tight">
        <strong>Sua conta</strong>
        <span className="muted small">{session?.user.email}</span>
        <button className="btn ghost" onClick={signOut}>Sair</button>
      </section>
    </div>
  )
}
