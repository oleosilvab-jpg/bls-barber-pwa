import { SetupBanner } from '../../partner/Start'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from '../../auth'
import Agenda, { type View } from './Agenda'
import DayAgenda from './DayAgenda'
import Services from './Services'
import Team from './Team'
import Clients from './Clients'
import Account from './Account'
import { useMyOrg, type MyOrg } from '../../lib/myOrgs'
import { perfilDaConta } from '../../gestao/types'
import { Ico, ICO } from '../../lib/icones'
import { useVisagismoAtivo } from '../../lib/visagismoAtivo'

// O caixa usa os dados da Gestão; carrega só quando abre.
const CaixaNoApp = lazy(() => import('../../gestao/CaixaNoApp'))
const VisagismoNoApp = lazy(() => import('../../gestao/VisagismoNoApp'))

/** comanda: comanda na janela da agenda e botão Caixa (só no app das barbearias, onde a Gestão existe). */
export default function Admin({ agendaView, comanda }: { agendaView?: View; comanda?: boolean } = {}) {
  const { ready, session, membership, isManager } = useAuth()
  const myOrg = useMyOrg(membership?.organization_id)
  if (!ready) return null
  if (!session) return <Navigate to="/entrar?voltar=/painel" replace />
  if (membership === null) return <p className="muted">Carregando…</p>
  if (!isManager) return <p className="alert">Esta conta não tem acesso ao painel da barbearia.</p>
  // No app Pro/Exclusive, a Minha Conta fica no rodapé.
  return <OrgPanel org={membership.organization_id} myOrg={myOrg} base="/painel" agendaView={agendaView} accountTab={false} comanda={comanda} />
}

/** Agenda: o dia em linhas de horário; os pedidos dos clientes e a lista ficam na segunda aba. */
export function AgendaHome({ org, orgName, agendaView, comanda, visagismo }: { org: string; orgName?: string; agendaView?: View; comanda?: boolean; /** Endereço da ferramenta, quando está ligada: lembra de atualizar as fotos. */ visagismo?: string }) {
  const [tab, setTab] = useState<'day' | 'list'>('day')
  // Veio da central de notificações: abre o dia e a janela daquele agendamento.
  const loc = useLocation()
  const abrir = (loc.state as { agendamento?: string } | null)?.agendamento
  useEffect(() => { if (abrir) setTab('day') }, [abrir, loc.key])
  return (
    <div className="stack">
      <div className="chips">
        <button className={'chip' + (tab === 'day' ? ' on' : '')} onClick={() => setTab('day')}>Agenda do dia</button>
        <button className={'chip' + (tab === 'list' ? ' on' : '')} onClick={() => setTab('list')}>Pedidos e lista</button>
      </div>
      {tab === 'day'
        ? <DayAgenda key={abrir ? loc.key : 'dia'} abrir={abrir} org={org} orgName={orgName} comanda={comanda} visagismo={visagismo} />
        : <Agenda org={org} initialView={agendaView === 'today' ? 'pending' : agendaView} orgName={orgName} />}
    </div>
  )
}

/** Painel do gestor. O BLS Barber ADM usa o mesmo painel (espelho) para qualquer barbearia. */
export function OrgPanel({ org, myOrg, base, agendaView, accountTab = true, comanda }: { org: string; myOrg: MyOrg | null; base: string; agendaView?: View; accountTab?: boolean; comanda?: boolean }) {
  // Exclusive não tem equipe: as regiões ficam na Minha Conta.
  const exclusive = myOrg?.account_kind === 'exclusive'
  // Ferramenta que o dono liga em Minha Conta; só existe no app dele.
  const visagismo = useVisagismoAtivo(comanda ? org : undefined)
  const abas = 3 + [comanda, myOrg && !exclusive, visagismo, accountTab].filter(Boolean).length
  return (
    <div className="stack">
      <nav className={'subtabs' + (comanda && abas > 4 ? ` subtabs-${abas}` : '')}>
        <NavLink to={base} end><Ico i={ICO.agenda} />Agenda</NavLink>
        <NavLink to={base + '/clientes'}><Ico i={ICO.clientes} />Clientes</NavLink>
        <NavLink to={base + '/servicos'}><Ico i={ICO.servicos} />Serviços</NavLink>
        {comanda && <NavLink to={base + '/caixa'}><Ico i={ICO.caixa} />Caixa</NavLink>}
        {myOrg && !exclusive && <NavLink to={base + '/equipe'}><Ico i={ICO.equipe} />Equipe</NavLink>}
        {visagismo && <NavLink to={base + '/visagismo'}><Ico i={ICO.visagismo} />Visagismo</NavLink>}
        {accountTab && <NavLink to={base + '/conta'}><Ico i={ICO.conta} />Minha Conta</NavLink>}
      </nav>
      <Routes>
        <Route index element={<><SetupBanner org={org} exclusive={exclusive} to={base + '/conta'} /><AgendaHome org={org} orgName={myOrg?.name} agendaView={agendaView} comanda={comanda} visagismo={visagismo ? base + '/visagismo' : undefined} /></>} />
        <Route path="clientes" element={<Clients org={org} visagismo={comanda} />} />
        <Route path="servicos" element={<Services org={org} />} />
        {comanda && <Route path="caixa" element={<Suspense fallback={<p className="muted small">Carregando o caixa…</p>}><CaixaNoApp key={org} orgId={org} perfil={perfilDaConta(myOrg?.account_kind)} nome={myOrg?.name} /></Suspense>} />}
        {visagismo && <Route path="visagismo" element={<Suspense fallback={<p className="muted small">Carregando…</p>}><VisagismoNoApp key={org} org={org} loja={myOrg?.name ?? ''} profissionalId={myOrg?.professional_id} /></Suspense>} />}
        <Route path="equipe" element={exclusive ? <Navigate to={base + '/conta/regioes'} replace /> : <Team org={org} myOrg={myOrg} />} />
        <Route path="conta/*" element={<Account org={org} myOrg={myOrg} base={base + '/conta'} visagismo={comanda ? base + '/visagismo' : undefined} />} />
        {/* Endereços antigos */}
        <Route path="horarios" element={<Navigate to={base + '/conta/horarios'} replace />} />
        <Route path="bloqueios" element={<Navigate to={base + '/conta/horarios'} replace />} />
        <Route path="ajustes" element={<Navigate to={base + '/conta/ajustes'} replace />} />
        <Route path="marca" element={<Navigate to={base + '/conta/plano'} replace />} />
      </Routes>
    </div>
  )
}
