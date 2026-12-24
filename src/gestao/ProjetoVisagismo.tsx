// Ficha do projeto: preenchida pelo profissional depois do atendimento.
import { PARTES, camposDoServico, type CampoProjeto, type Projeto } from '../lib/projetoVisagismo'
import { Field } from './ui.tsx'

export function PerguntasProjeto({ p, servico, mudar }: { p: Projeto; servico: string | undefined; mudar: (p: Projeto) => void }) {
  const trocar = (c: CampoProjeto, o: string) => {
    if (c.uma) return mudar({ [c.k]: p[c.k] === o ? '' : o })
    const tem = (p[c.k] as string[] | undefined) ?? []
    mudar({ [c.k]: tem.includes(o) ? tem.filter((x) => x !== o) : o === c.so ? [o] : [...tem.filter((x) => x !== c.so), o] })
  }
  const marcada = (c: CampoProjeto, o: string) => c.uma ? p[c.k] === o : !!(p[c.k] as string[] | undefined)?.includes(o)
  return PARTES.map(([parte, titulo]) => {
    const campos = camposDoServico(servico, parte)
    return campos.length > 0 && (
      <section className="g-diag" key={parte} aria-label={`Projeto: ${titulo}`}>
        <h4>{titulo}</h4>
        {campos.map((c) => c.opcoes ? (
          <div key={c.k} role="group" aria-label={c.rot}>
            <p className="g-sub">{c.rot}</p>
            <div className="g-chips">{c.opcoes.map((o) => <button key={o} type="button" className={marcada(c, o) ? 'active' : ''} aria-pressed={marcada(c, o)} onClick={() => trocar(c, o)}>{o}</button>)}</div>
          </div>
        ) : (
          <Field key={c.k} label={c.rot}>{c.linhas
            ? <textarea rows={c.linhas} maxLength={1000} placeholder={c.dica} value={p[c.k] ?? ''} onChange={(e) => mudar({ [c.k]: e.target.value })} />
            : <input maxLength={1000} placeholder={c.dica} value={p[c.k] ?? ''} onChange={(e) => mudar({ [c.k]: e.target.value })} />}</Field>
        ))}
      </section>
    )
  })
}
