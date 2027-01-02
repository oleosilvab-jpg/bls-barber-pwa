import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import Finance from './Finance'
import { Ico, ICO } from '../lib/icones'
import Home from './adm/Home'
import Detail from './adm/Detail'
import Gestao from './adm/Gestao'
import Config from './adm/Config'
import Apps, { AppAberto } from './adm/Apps'

const BASE = '/bls'

/** Abas do BLS Barber ADM. No app ADM vão no rodapé; dentro do Pro, numa barra no topo. */
export function AdmTabs() {
  return <>
    <NavLink to={BASE} end><Ico i={ICO.inicio} />Início</NavLink>
    <NavLink to={BASE + '/financeiro'}><Ico i={ICO.financeiro} />Financeiro</NavLink>
    <NavLink to={BASE + '/gestao'}><Ico i={ICO.gestao} />Gestão</NavLink>
    <NavLink to={BASE + '/apps'}><Ico i={ICO.apps} />Apps</NavLink>
    <NavLink to={BASE + '/config'}><Ico i={ICO.config} />Configurações</NavLink>
  </>
}

export default function BlsAdmin({ topTabs = false }: { topTabs?: boolean }) {
  return (
    <div className="stack">
      {topTabs && <nav className="subtabs"><AdmTabs /></nav>}
      <Routes>
        <Route index element={<Home base={BASE} />} />
        <Route path="b/:id/*" element={<Detail base={BASE} />} />
        <Route path="financeiro" element={<Finance />} />
        <Route path="gestao/*" element={<Gestao base={BASE} />} />
        <Route path="apps" element={<Apps base={BASE} />} />
        <Route path="apps/:app" element={<AppAberto base={BASE} />} />
        <Route path="config" element={<Config />} />
        <Route path="profissionais" element={<Navigate to={BASE + '/gestao/profissionais'} replace />} />
        <Route path="*" element={<Navigate to={BASE} replace />} />
      </Routes>
    </div>
  )
}
