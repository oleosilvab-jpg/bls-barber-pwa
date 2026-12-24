import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import FotoPrivada from '../../lib/FotoPrivada'
import { errorMessage } from '../../lib/supabase'
import { resumosVisagismo, type VisagismoResumo } from '../../lib/visagismo'

/** Versão resumida do visagismo: formato do rosto, recomendação e foto do resultado. O detalhe fica na Gestão. */
export function ResumoCard({ v }: { v: VisagismoResumo }) {
  return (
    <div className="card stack tight">
      <div className="row"><strong>Visagismo</strong><span className="badge">{v.attended_on.split('-').reverse().join('/')}</span></div>
      <div className="muted small">
        {v.professional_name && <>Com {v.professional_name}<br /></>}
        Formato do rosto: {v.face_shape ?? 'não informado'}<br />
        Recomendação: {v.recommendation ?? 'não informada'}
      </div>
      {v.result_path && <FotoPrivada className="feed-photo" path={v.result_path} alt="Resultado do visagismo" />}
    </div>
  )
}

/** No atendimento de quem já fez visagismo: lembra de tirar fotos atuais. */
export function LembreteFotos({ tela, registros, cliente, data }: { tela: string; registros: VisagismoResumo[]; cliente: { id: string; nome: string }; data: string }) {
  if (!registros.length) return null
  const feito = registros.some((v) => v.attended_on === data)
  const ultima = registros.map((v) => v.attended_on).sort().at(-1)!.split('-').reverse().join('/')
  return (
    <div className="note stack tight">
      <span>{feito ? 'O visagismo deste atendimento já foi registrado.' : `Cliente com visagismo. Tire fotos atualizadas neste atendimento. Último registro: ${ultima}.`}</span>
      <Link className="btn small" to={tela} state={{ atualizar: { ...cliente, data } }}>{feito ? 'Abrir visagismo' : 'Atualizar fotos'}</Link>
    </div>
  )
}

/** Barbeiro da equipe liberado pelo dono: só os clientes que ele atendeu (o banco filtra). */
export default function VisagismoEquipe({ org }: { org: string }) {
  const [lista, setLista] = useState<VisagismoResumo[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)
  useEffect(() => { resumosVisagismo(org).then(setLista, (e) => setErro(errorMessage(e))) }, [org])
  const clientes = [...new Map((lista ?? []).map((v) => [v.client_id, v.client_name]))].filter(([, n]) => n.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
  return (
    <div className="stack">
      <h1>Visagismo dos clientes</h1>
      <p className="muted small">Resumo dos clientes que você atendeu. Não publique nem compartilhe as fotos sem a autorização do cliente.</p>
      {erro && <p className="alert">{erro}</p>}
      {lista === null && !erro && <div className="card skeleton" />}
      {!!lista?.length && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente" />}
      {lista && !clientes.length && <p className="muted small">{lista.length ? 'Nenhum cliente encontrado.' : 'Nenhum cliente seu tem visagismo registrado.'}</p>}
      {clientes.map(([id, nome]) => (
        <div key={id} className="stack tight">
          <button type="button" className="btn ghost" aria-expanded={aberto === id} onClick={() => setAberto(aberto === id ? null : id)}>{nome}</button>
          {aberto === id && lista!.filter((v) => v.client_id === id).map((v) => <ResumoCard key={v.id} v={v} />)}
        </div>
      ))}
    </div>
  )
}
