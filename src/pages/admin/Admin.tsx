import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { useAuth } from '../../auth'
import Agenda, { type View } from './Agenda'
import Services from './Services'
import Hours from './Hours'
import Blocks from './Blocks'
import Settings from './Settings'
import BrandPage from './Brand'
import Team from './Team'
import { useMyOrg } from '../../lib/myOrgs'

/** agendaView: aba da agenda que abre primeiro (o app das barbearias abre no dia de hoje). */
export default function Admin({ agendaView }: { agendaView?: View } = {}) {
  const { ready, session, membership, isManager } = useAuth()
  const myOrg = useMyOrg(membership?.organization_id)
  if (!ready) return null
  if (!session) return <Navigate to="/entrar?voltar=/painel" replace />
  if (membership === null) return <p className="muted">Carregando…</p>
  if (!isManager) return <p className="alert">Esta conta não tem acesso ao painel da barbearia.</p>
  const org = membership.organization_id
  return (
    <div className="stack">
      <nav className="subtabs">
        <NavLink to="/painel" end>Agenda</NavLink>
        <NavLink to="/painel/servicos">Serviços</NavLink>
        <NavLink to="/painel/horarios">Horários</NavLink>
        <NavLink to="/painel/bloqueios">Folgas</NavLink>
        <NavLink to="/painel/equipe">{myOrg?.account_kind === 'exclusive' ? 'Regiões' : 'Equipe'}</NavLink>
        <NavLink to="/painel/ajustes">Ajustes</NavLink>
        <NavLink to="/painel/marca">Plano</NavLink>
      </nav>
      <Routes>
        <Route index element={<Agenda org={org} initialView={agendaView} orgName={myOrg?.name} />} />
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
