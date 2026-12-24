import { useState } from 'react'
import FotoPrivada from './FotoPrivada'
import { GRUPOS_FOTOS, baixarPdf, dataBR, rotuloFoto, secoes, type Dossie } from './dossie'
import { errorMessage } from './supabase'

/** Dossiê na tela, com o PDF para baixar. Na conta do cliente e no atendimento. */
export default function DossieVisagismo({ d }: { d: Dossie }) {
  const [baixando, setBaixando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  async function baixar() {
    setBaixando(true); setErro(null)
    try { await baixarPdf(d) } catch (e) { setErro(`Não consegui montar o PDF: ${errorMessage(e)}`) }
    setBaixando(false)
  }
  return (
    <div className="stack">
      <p className="muted small">{d.shop}, {dataBR(d.attended_on)}{d.professional_name ? `, com ${d.professional_name}` : ''}</p>
      <button type="button" className="btn primary" disabled={baixando} onClick={baixar}>{baixando ? 'Montando o PDF…' : 'Baixar PDF'}</button>
      {erro && <p className="alert" role="alert">{erro}</p>}
      {GRUPOS_FOTOS.map(([titulo, slots]) => slots.some(([s]) => d.photos[s]) && (
        <section key={titulo} className="stack tight"><h3>{titulo}</h3>
          <div className="dossie-fotos">{slots.map(([s, rot]) => d.photos[s] && <figure key={s}><FotoPrivada path={d.photos[s]} alt={rot} /><figcaption className="muted small">{rotuloFoto(rot)}</figcaption></figure>)}</div>
        </section>
      ))}
      {secoes(d).map(([titulo, linhas]) => (
        <section key={titulo} className="stack tight"><h3>{titulo}</h3>
          <dl className="dossie">{linhas.map(([rot, t]) => <div key={rot}><dt className="muted small">{rot}</dt><dd>{t}</dd></div>)}</dl>
        </section>
      ))}
      {d.photos.termo && <section className="stack tight"><h3>Termo assinado</h3><p className="muted small">Só a barbearia vê. Não vai no PDF nem na conta do cliente.</p><FotoPrivada className="feed-photo" path={d.photos.termo} alt="Termo assinado" /></section>}
      {/* O banco não manda as observações para a conta do cliente. */}
      {d.diagnosis.observacoes && <section className="stack tight"><h3>Observações internas</h3><p className="muted small">Só a barbearia vê. Não vão no PDF nem na conta do cliente.</p><p style={{ whiteSpace: 'pre-wrap' }}>{d.diagnosis.observacoes}</p></section>}
    </div>
  )
}
