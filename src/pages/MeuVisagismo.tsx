import { useCallback, useEffect, useState } from 'react'
import DossieVisagismo from '../lib/DossieVisagismo'
import { dataBR, meusDossies, usarCodigo, type Dossie } from '../lib/dossie'
import { errorMessage } from '../lib/supabase'

/** Só aparece para quem fez visagismo: o campo do código, enquanto há um esperando, e os dossiês. */
export default function MeuVisagismo() {
  const [d, setD] = useState<{ pending: boolean; dossiers: Dossie[] } | null>(null)
  const [codigo, setCodigo] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const carregar = useCallback(() => meusDossies().then(setD, () => { /* sem o dossiê, o resto da conta segue igual */ }), [])
  useEffect(() => { void carregar() }, [carregar])
  if (!d || (!d.pending && !d.dossiers.length)) return null
  async function abrir(e: React.FormEvent) {
    e.preventDefault()
    setOcupado(true); setErro(null)
    try {
      if (await usarCodigo(codigo)) { setCodigo(''); await carregar() }
      else setErro('Código não confere ou perdeu a validade. Confira os números ou peça outro na barbearia.')
    } catch (x) { setErro(errorMessage(x)) }
    setOcupado(false)
  }
  return (
    <section className="stack" aria-label="Meu visagismo">
      <h2>Meu projeto de visagismo</h2>
      {d.pending && (
        <form className="card stack" onSubmit={abrir}>
          <label>Código do dossiê<input inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="6 números" /></label>
          <p className="muted small">A barbearia mostra o código para você. Ele é pedido uma vez só.</p>
          {erro && <p className="alert" role="alert">{erro}</p>}
          <button className="btn primary" disabled={ocupado || codigo.replace(/\D/g, '').length !== 6}>{ocupado ? 'Abrindo…' : 'Abrir meu dossiê'}</button>
        </form>
      )}
      {d.dossiers.map((x) => (
        <div key={x.id} className="card stack">
          <div><strong>{x.shop}</strong><div className="muted small">{dataBR(x.attended_on)}{typeof x.project.retorno === 'string' ? `. Voltar em ${x.project.retorno}.` : ''}</div></div>
          <button type="button" className="btn" aria-expanded={aberto === x.id} onClick={() => setAberto(aberto === x.id ? null : x.id)}>{aberto === x.id ? 'Fechar dossiê' : 'Ver dossiê'}</button>
          {aberto === x.id && <DossieVisagismo d={x} />}
        </div>
      ))}
    </section>
  )
}
