import { useState } from 'react'
import { Link } from 'react-router-dom'
import { errorMessage } from '../../lib/supabase'
import { ligarVisagismo, useVisagismoAtivo } from '../../lib/visagismoAtivo'

/** Minha Conta: liga ou desliga a ferramenta de visagismo. */
export default function VisagismoAtivar({ org, tela }: { org: string; tela: string }) {
  const ativo = useVisagismoAtivo(org)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  async function mudar(v: boolean) {
    setSalvando(true); setErro(null)
    try { await ligarVisagismo(org, v) } catch (e) { setErro(errorMessage(e)) }
    setSalvando(false)
  }
  return (
    <div className="stack">
      <h2>Visagismo</h2>
      <div className="card stack">
        <label className="check"><input type="checkbox" checked={ativo} disabled={salvando} onChange={(e) => mudar(e.target.checked)} /> Usar visagismo</label>
        <p className="muted small">Mostra o botão Visagismo na tela inicial, com o diagnóstico e as fotos do cliente. Não precisa criar um serviço. Na comanda, aparece a opção de incluir o visagismo daquele atendimento.</p>
        <p className="muted small">Só o dono e o gestor preenchem. As fotos ficam na ficha do cliente e não aparecem no link da agenda. Se você desligar, o que já foi registrado continua guardado.</p>
        {erro && <p className="alert">{erro}</p>}
        {ativo && <Link to={tela} className="btn primary">Abrir visagismo</Link>}
      </div>
    </div>
  )
}
