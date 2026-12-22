import { Route, Routes } from 'react-router-dom'
import type { MySalon } from '../lib'
import Agenda from './Agenda'
import Clients from './Clients'
import Reports from './Reports'
import SalonSettings from './SalonSettings'
import Services from './Services'
import Team from './Team'

/** Painel administrativo do salão (dona/o ou gestor). */
export default function Panel({ salon }: { salon: MySalon }) {
  return (
    <Routes>
      <Route index element={<Agenda salon={salon} scope="org" />} />
      <Route path="clientes" element={<Clients salon={salon} scope="org" />} />
      <Route path="servicos" element={<Services salon={salon} />} />
      <Route path="equipe" element={<Team salon={salon} />} />
      <Route path="relatorios" element={<Reports salon={salon} scope="org" />} />
      <Route path="salao" element={<SalonSettings salon={salon} />} />
    </Routes>
  )
}
