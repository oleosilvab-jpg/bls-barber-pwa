import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, Navigate, useParams } from 'react-router-dom'
import { recomecarDemo, VISAO_URL, type Visao } from '../../lib/demo'

type App = { id: string; nome: string; para: string; difere: string; icone: string | null; visoes: [Visao, string][] }
const APPS: App[] = [
  { id: 'cliente', nome: 'BLS Barber', para: 'App do cliente', difere: 'O cliente escolhe a cidade, encontra a barbearia, agenda e avalia.', icone: 'cliente', visoes: [['cliente', 'Cliente']] },
  { id: 'pro', nome: 'BLS Barber Pro', para: 'Barbearia com equipe', difere: 'Agenda, comanda, caixa, comissões e equipe num só lugar.', icone: 'pro', visoes: [['pro', 'Dono da barbearia']] },
  { id: 'exclusive', nome: 'BLS Barber Exclusive', para: 'Barbeiro a domicílio', difere: 'Um profissional só, com endereço do cliente e preço por cidade.', icone: 'exclusive', visoes: [['exclusive', 'Barbeiro']] },
  { id: 'white', nome: 'White Label', para: 'App com a marca do cliente', difere: 'Nome, logotipo e cores da barbearia. Mude a marca no painel e veja no app.', icone: null, visoes: [['white', 'App do cliente'], ['white-painel', 'Painel da barbearia']] },
  { id: 'salon-pro', nome: 'BLS Salon PRO', para: 'Salão e profissional', difere: 'Vários serviços na mesma visita, com agenda para cada profissional.', icone: null, visoes: [['salon-pro', 'Dona do salão'], ['salon-profissional', 'Profissional']] },
  { id: 'salon', nome: 'BLS Salon', para: 'App da cliente do salão', difere: 'A cliente junta serviços e escolhe a profissional de cada um.', icone: null, visoes: [['salon', 'Cliente']] },
]

/** Todos os apps, para ver como funcionam e mostrar a quem vai contratar. Abrem com dados de exemplo (src/demo). */
export default function Apps({ base }: { base: string }) {
  const [feito, setFeito] = useState(false)
  return (
    <div className="stack">
      <div>
        <p className="eyebrow">Demonstração</p>
        <h1>Ver os apps</h1>
        <p className="muted">Abra cada app como quem usa. Os dados são de exemplo: pode agendar, fechar comanda e mudar a marca que nada é gravado nas barbearias de verdade.</p>
      </div>
      <div className="demo-grid">
        {APPS.map((a) => (
          <Link key={a.id} to={`${base}/apps/${a.id}`} className="card selectable demo-card">
            {a.icone ? <img src={`/icons/${a.icone}/icon-192.png`} alt="" /> : <span className="demo-marca" aria-hidden="true">{a.id === 'white' ? 'DE' : 'S'}</span>}
            <div><strong>{a.nome}</strong><div className="small demo-para">{a.para}</div><div className="muted small">{a.difere}</div></div>
          </Link>
        ))}
      </div>
      <div className="card stack tight">
        <span className="muted small">O que você faz num app aparece no outro: um horário pedido no BLS Barber chega na agenda da Barbearia Modelo, no Barber Pro. Os dados de exemplo ficam até você fechar esta aba.</span>
        <button className="btn small ghost" onClick={() => { recomecarDemo(); setFeito(true) }}>Recomeçar com os dados do início</button>
        {feito && <span className="small" role="status">Pronto. Os apps voltaram aos dados do início.</span>}
      </div>
    </div>
  )
}

/** Um app aberto por cima do ADM. No computador, dá para ver no tamanho do celular ou na tela toda. */
export function AppAberto({ base }: { base: string }) {
  const { app } = useParams()
  const a = APPS.find((x) => x.id === app)
  const [visao, setVisao] = useState<Visao | undefined>(a?.visoes[0][0])
  const [largo, setLargo] = useState(false)
  if (!a || !visao) return <Navigate to={base + '/apps'} replace />
  return createPortal(
    <div className="demo-tela">
      <header className="demo-barra">
        <Link to={base + '/apps'} className="btn small">← ADM</Link>
        <div className="demo-nome"><strong>{a.nome}</strong><span className="muted small">Dados de exemplo</span></div>
        <button className="btn small ghost demo-tamanho" onClick={() => setLargo(!largo)}>{largo ? 'Ver no celular' : 'Ver no computador'}</button>
        {a.visoes.length > 1 && <div className="demo-visoes">{a.visoes.map(([v, nome]) => <button key={v} className={'chip' + (v === visao ? ' on' : '')} aria-pressed={v === visao} onClick={() => setVisao(v)}>{nome}</button>)}</div>}
      </header>
      <iframe key={visao} className={largo ? 'largo' : undefined} src={VISAO_URL[visao]} title={`${a.nome}, demonstração`} allow="clipboard-write; fullscreen" />
    </div>, document.body)
}
