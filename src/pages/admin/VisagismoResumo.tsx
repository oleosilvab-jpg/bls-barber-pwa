import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import FotoPrivada from '../../lib/FotoPrivada'
import DossieVisagismo from '../../lib/DossieVisagismo'
import { dossieDoAtendimento, type Dossie } from '../../lib/dossie'
import { errorMessage } from '../../lib/supabase'
import { imagensDe, respostasImagens, resumosVisagismo, type VisagismoResumo } from '../../lib/visagismo'

/** Abre o dossiê ali mesmo. O banco só entrega a quem pode: dono, gestor ou profissional liberado com horário com o cliente. */
function VerDossie({ id, pronto }: { id: string; pronto: boolean }) {
  const [d, setD] = useState<Dossie | null>(null)
  const [aberto, setAberto] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const alternar = () => {
    setAberto(!aberto); setErro(null)
    if (!aberto && !d) dossieDoAtendimento(id).then(setD, (e) => setErro(errorMessage(e)))
  }
  return (
    <>
      <button type="button" className="btn small" aria-expanded={aberto} onClick={alternar}>{aberto ? 'Fechar' : pronto ? 'Ver dossiê' : 'Ver fotos e projeto'}</button>
      {aberto && (erro ? <p className="alert" role="alert">{erro}</p> : d ? <DossieVisagismo d={d} /> : <p className="muted small">Carregando…</p>)}
    </>
  )
}

/** Versão resumida do visagismo: formato do rosto, recomendação e foto do resultado. O detalhe fica na Gestão. */
export function ResumoCard({ v }: { v: VisagismoResumo }) {
  return (
    <div className="card stack tight">
      <div className="row"><strong>Visagismo</strong><span className="badge">{v.attended_on.split('-').reverse().join('/')}</span></div>
      <div className="muted small">
        {v.professional_name && <>Com {v.professional_name}<br /></>}
        Formato do rosto: {v.face_shape ?? 'não informado'}<br />
        Recomendação: {v.recommendation ?? 'não informada'}
        {respostasImagens(imagensDe(v)).map(([rot, t]) => <div key={rot}>{rot}: {t.toLowerCase()}</div>)}
      </div>
      <VerDossie id={v.id} pronto={v.has_dossier} />
      {v.result_path && <FotoPrivada className="feed-photo" path={v.result_path} alt="Resultado do visagismo" />}
    </div>
  )
}

/** No atendimento: tudo o que já foi feito com o cliente, por qualquer profissional. */
export function HistoricoNoAtendimento({ registros }: { registros: VisagismoResumo[] }) {
  const [aberto, setAberto] = useState(false)
  if (!registros.length) return null
  const ultima = registros.reduce((a, b) => (b.attended_on > a.attended_on ? b : a)) // a escolha mais recente é a que vale
  return (
    <>
      <div className="muted small">{respostasImagens(imagensDe(ultima)).map(([rot, t]) => <div key={rot}>{rot}: {t.toLowerCase()}</div>)}</div>
      <button type="button" className="btn small" aria-expanded={aberto} onClick={() => setAberto(!aberto)}>{aberto ? 'Fechar histórico' : 'Ver histórico de visagismo'}</button>
      {aberto && registros.map((v) => <ResumoCard key={v.id} v={v} />)}
    </>
  )
}

/** No atendimento de quem já fez visagismo: lembra de tirar fotos atuais. */
export function LembreteFotos({ tela, registros, cliente, data }: { tela: string; registros: VisagismoResumo[]; cliente: { id: string; nome: string }; data: string }) {
  if (!registros.length) return null
  const feito = registros.some((v) => v.attended_on === data)
  const ultima = registros.map((v) => v.attended_on).sort().at(-1)!.split('-').reverse().join('/')
  return (
    <div className="note stack tight">
      <span>{feito ? 'O visagismo deste atendimento já foi registrado.' : `Cliente com visagismo. ${registros.reduce((a, b) => (b.attended_on > a.attended_on ? b : a)).allow_archive ? 'Tire fotos atualizadas neste atendimento.' : 'Ele não aceitou o arquivamento das fotos.'} Último registro: ${ultima}.`}</span>
      <Link className="btn small" to={tela} state={{ atualizar: { ...cliente, data } }}>{feito ? 'Abrir visagismo' : 'Atualizar visagismo'}</Link>
      <HistoricoNoAtendimento registros={registros} />
    </div>
  )
}

/** Barbeiro da equipe liberado pelo dono: só os clientes com horário dele (o banco filtra). */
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
      <p className="muted small">Histórico dos clientes que têm horário com você, mesmo que outro profissional tenha feito. Não publique nem compartilhe as fotos sem a autorização do cliente.</p>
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
