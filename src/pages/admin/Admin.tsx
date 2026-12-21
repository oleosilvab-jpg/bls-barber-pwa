import { SetupBanner } from '../../partner/Start'
import { useState } from 'react'
import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { useAuth } from '../../auth'
import Agenda, { type View } from './Agenda'
import DayAgenda from './DayAgenda'
import Services from './Services'
import Team from './Team'
import Clients from './Clients'
import Account from './Account'
import { useMyOrg, type MyOrg } from '../../lib/myOrgs'
import { Ico, ICO } from '../../lib/icones'

/** comandaHref: link da comanda na Gestão (só no app das barbearias, onde a Gestão existe). */
export default function Admin({ agendaView, comandaHref }: { agendaView?: View; comandaHref?: (id: string) => string } = {}) {
  const { ready, session, membership, isManager } = useAuth()
  const myOrg = useMyOrg(membership?.organization_id)
  if (!ready) return null
  if (!session) return <Navigate to="/entrar?voltar=/painel" replace />
  if (membership === null) return <p className="muted">Carregando…</p>
  if (!isManager) return <p className="alert">Esta conta não tem acesso ao painel da barbearia.</p>
  // No app Pro/Exclusive, a Minha Conta fica no rodapé.
  return <OrgPanel org={membership.organization_id} myOrg={myOrg} base="/painel" agendaView={agendaView} accountTab={false} comandaHref={comandaHref} />
}

/** Agenda: o dia em linhas de horário; os pedidos dos clientes e a lista ficam na segunda aba. */
export function AgendaHome({ org, orgName, agendaView, comandaHref }: { org: string; orgName?: string; agendaView?: View; comandaHref?: (id: string) => string }) {
  const [tab, setTab] = useState<'day' | 'list'>('day')
  return (
    <div className="stack">
      <div className="chips">
        <button className={'chip' + (tab === 'day' ? ' on' : '')} onClick={() => setTab('day')}>Agenda do dia</button>
        <button className={'chip' + (tab === 'list' ? ' on' : '')} onClick={() => setTab('list')}>Pedidos e lista</button>
      </div>
      {tab === 'day'
        ? <DayAgenda org={org} orgName={orgName} comandaHref={comandaHref} />
        : <Agenda org={org} initialView={agendaView === 'today' ? 'pending' : agendaView} orgName={orgName} />}
    </div>
  )
}

/** Painel do gestor. O BLS Barber ADM usa o mesmo painel (espelho) para qualquer barbearia. */
export function OrgPanel({ org, myOrg, base, agendaView, accountTab = true, comandaHref }: { org: string; myOrg: MyOrg | null; base: string; agendaView?: View; accountTab?: boolean; comandaHref?: (id: string) => string }) {
  return (
    <div className="stack">
      <nav className="subtabs">
        <NavLink to={base} end><Ico i={ICO.agenda} />Agenda</NavLink>
        <NavLink to={base + '/clientes'}><Ico i={ICO.clientes} />Clientes</NavLink>
        <NavLink to={base + '/servicos'}><Ico i={ICO.servicos} />Serviços</NavLink>
        <NavLink to={base + '/equipe'}><Ico i={myOrg?.account_kind === 'exclusive' ? ICO.regioes : ICO.equipe} />{myOrg?.account_kind === 'exclusive' ? 'Regiões' : 'Equipe'}</NavLink>
        {accountTab && <NavLink to={base + '/conta'}><Ico i={ICO.conta} />Minha Conta</NavLink>}
      </nav>
      <Routes>
        <Route index element={<><SetupBanner org={org} exclusive={myOrg?.account_kind === 'exclusive'} to={base + '/conta'} /><AgendaHome org={org} orgName={myOrg?.name} agendaView={agendaView} comandaHref={comandaHref} /></>} />
        <Route path="clientes" element={<Clients org={org} />} />
        <Route path="servicos" element={<Services org={org} />} />
        <Route path="equipe" element={<Team org={org} myOrg={myOrg} />} />
        <Route path="conta/*" element={<Account org={org} myOrg={myOrg} base={base + '/conta'} />} />
        {/* Endereços antigos */}
        <Route path="horarios" element={<Navigate to={base + '/conta/horarios'} replace />} />
        <Route path="bloqueios" element={<Navigate to={base + '/conta/horarios'} replace />} />
        <Route path="ajustes" element={<Navigate to={base + '/conta/ajustes'} replace />} />
        <Route path="marca" element={<Navigate to={base + '/conta/plano'} replace />} />
      </Routes>
    </div>
  )
}
