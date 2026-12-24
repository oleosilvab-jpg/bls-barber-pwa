import { useEffect, useState } from 'react'
import DossieVisagismo from '../lib/DossieVisagismo'
import { dataBR, meusDossies, type Dossie } from '../lib/dossie'

/** Só aparece para quem fez visagismo e teve o dossiê liberado pela barbearia. */
export default function MeuVisagismo() {
  const [lista, setLista] = useState<Dossie[]>([])
  const [aberto, setAberto] = useState<string | null>(null)
  useEffect(() => { meusDossies().then(setLista, () => { /* sem o dossiê, o resto da conta segue igual */ }) }, [])
  if (!lista.length) return null
  return (
    <section className="stack" aria-label="Meu visagismo">
      <h2>Meu projeto de visagismo</h2>
      {lista.map((x) => (
        <div key={x.id} className="card stack">
          <div><strong>{x.shop}</strong><div className="muted small">{dataBR(x.attended_on)}{typeof x.project.retorno === 'string' ? `. Voltar em ${x.project.retorno}.` : ''}</div></div>
          <button type="button" className="btn" aria-expanded={aberto === x.id} onClick={() => setAberto(aberto === x.id ? null : x.id)}>{aberto === x.id ? 'Fechar dossiê' : 'Ver dossiê'}</button>
          {aberto === x.id && <DossieVisagismo d={x} />}
        </div>
      ))}
    </section>
  )
}
