import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { useAuth } from '../../auth'
import Agenda, { type View } from './Agenda'
import Services from './Services'
import Hours from './Hours'
import Blocks from './Blocks'
import Settings from './Settings'
import BrandPage from './Brand'
import Team from './Team'
import Clients from './Clients'
import { useMyOrg, type MyOrg } from '../../lib/myOrgs'

/** agendaView: aba da agenda que abre primeiro (o app das barbearias abre no dia de hoje). */
export default function Admin({ agendaView }: { agendaView?: View } = {}) {
  const { ready, session, membership, isManager } = useAuth()
  const myOrg = useMyOrg(membership?.organization_id)
  if (!ready) return null
  if (!session) return <Navigate to="/entrar?voltar=/painel" replace />
  if (membership === null) return <p className="muted">Carregando…</p>
  if (!isManager) return <p className="alert">Esta conta não tem acesso ao painel da barbearia.</p>
  return <OrgPanel org={membership.organization_id} myOrg={myOrg} base="/painel" agendaView={agendaView} />
}

/** Painel do gestor. O BLS Barber ADM usa o mesmo painel (espelho) para qualquer barbearia. */
export function OrgPanel({ org, myOrg, base, agendaView }: { org: string; myOrg: MyOrg | null; base: string; agendaView?: View }) {
  return (
    <div className="stack">
      <nav className="subtabs">
        <NavLink to={base} end>Agenda</NavLink>
        <NavLink to={base + '/clientes'}>Clientes</NavLink>
        <NavLink to={base + '/servicos'}>Serviços</NavLink>
        <NavLink to={base + '/horarios'}>Horários</NavLink>
        <NavLink to={base + '/bloqueios'}>Folgas</NavLink>
        <NavLink to={base + '/equipe'}>{myOrg?.account_kind === 'exclusive' ? 'Regiões' : 'Equipe'}</NavLink>
        <NavLink to={base + '/ajustes'}>Ajustes</NavLink>
        <NavLink to={base + '/marca'}>Plano</NavLink>
      </nav>
      <Routes>
        <Route index element={<Agenda org={org} initialView={agendaView} orgName={myOrg?.name} />} />
        <Route path="clientes" element={<Clients org={org} />} />
        <Route path="servicos" element={<Services org={org} />} />
        <Route path="horarios" element={<Hours org={org} />} />
        <Route path="bloqueios" element={<Blocks org={org} />} />
        <Route path="ajustes" element={<Settings org={org} />} />
        <Route path="marca" element={<BrandPage org={org} />} />
        <Route path="equipe" element={<Team org={org} myOrg={myOrg} />} />
      </Routes>
    </div>
  )
}
