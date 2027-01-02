import { useAuth } from '../../auth'
import Finance from '../Finance'
import { siteCliente, sitePro } from '../../lib/siteLinks'

const APPS = [
  ['BLS Barber', 'App do cliente', siteCliente() + '/'],
  ['BLS Barber Pro', 'Gestão para barbearias', sitePro() + '/barbearia/'],
  ['BLS Barber Exclusive', 'Barbeiro a domicílio', sitePro() + '/exclusive/'],
  ['BLS Barber ADM', 'Administração da BLS', sitePro() + '/adm/'],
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
          {APPS.map(([name, sub, url]) => (
            <a key={url} className="card row" href={url} target="_blank" rel="noreferrer">
              <div><strong>{name}</strong><div className="muted small">{sub} · {url.replace(/^https?:\/\//, '')}</div></div>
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
