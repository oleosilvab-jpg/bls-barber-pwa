import { Route, Routes } from 'react-router-dom'
import type { MySalon } from '../lib'
import Agenda from './Agenda'
import Clients from './Clients'
import Hours from './Hours'
import Reports from './Reports'

/** Painel do profissional: só a própria agenda, os próprios clientes e o próprio horário (o banco garante). */
export default function ProPanel({ salon }: { salon: MySalon }) {
  const p = salon.permissions ?? {}
  return (
    <Routes>
      <Route index element={<Agenda salon={salon} scope="mine" />} />
      <Route path="clientes" element={p.view_clients === false ? <p className="muted">O salão não liberou a lista de clientes para você.</p> : <Clients salon={salon} scope="mine" />} />
      <Route path="horarios" element={salon.professional_id
        ? <Hours orgId={salon.organization_id} professionalId={salon.professional_id} name="você" canEdit={!!p.edit_own_hours} canBlock={p.block_own_hours !== false} />
        : <p className="muted">Seu cadastro de profissional ainda não está ativo.</p>} />
      <Route path="resumo" element={p.view_own_reports === false ? <p className="muted">O salão não liberou o resumo para você.</p> : <Reports salon={salon} scope="mine" />} />
    </Routes>
  )
}
