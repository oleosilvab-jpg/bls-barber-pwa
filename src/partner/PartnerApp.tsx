import { useEffect, useState } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from '../auth'
import Login from '../pages/Login'
import NewPassword from '../pages/NewPassword'
import Admin from '../pages/admin/Admin'
import { supabase } from '../lib/supabase'
import Register from './Register'
import Start from './Start'
import BlsAdmin from './BlsAdmin'
import Agenda from '../pages/admin/Agenda'
import { useMyOrg } from '../lib/myOrgs'
import { useMySubscription } from '../lib/subscription'
import Renew from './Renew'
import GestaoApp from '../gestao/GestaoApp'
import { useContaGestao } from '../gestao/conta'
import { perfilDaConta } from '../gestao/types'

function Shell({ children, tabs }: { children: React.ReactNode; tabs?: React.ReactNode }) {
  const { session, signOut } = useAuth()
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/painel" className="brand">BLS <span>Barber Pro</span></Link>
        {session && <button className="chip" onClick={signOut}>Sair</button>}
      </header>
      <main className="content">{children}</main>
      {tabs && <nav className="tabbar">{tabs}</nav>}
    </div>
  )
}

export default function PartnerApp() {
  const { ready, session, recovering, membership, membershipReady, isManager } = useAuth()
  const [blsAdmin, setBlsAdmin] = useState(false)
  const myOrg = useMyOrg(membership?.organization_id)
  const { sub, reload: reloadSub } = useMySubscription(membership?.organization_id)
  const { pathname } = useLocation()

  useEffect(() => {
    if (!session) return
    let alive = true
    supabase.rpc('am_i_bls_admin').then(({ data }) => { if (alive) setBlsAdmin(data === true) })
    return () => { alive = false }
  }, [session])

  // Demonstração da gestão com dados fictícios, aberta sem login para a validação do piloto.
  if (pathname === '/demo-gestao') return <GestaoApp orgName="Barbearia Dom Marza" />

  if (recovering) return <NewPassword />
  if (!ready) return <div className="app" />

  if (!session) {
    return (
      <Shell>
        <div className="stack">
          <section className="hero">
            <p className="eyebrow">Para barbearias e barbeiros</p>
            <h1>Receba agendamentos pelo app</h1>
            <ul className="perks">
              <li>Seus clientes encontram você pelo nome ou pela região</li>
              <li>Você define serviços, preços e horários</li>
              <li>Aprova, remarca e acompanha a agenda pelo celular</li>
            </ul>
          </section>
          <p className="muted">Entre ou crie a conta do responsável pela barbearia para começar o cadastro.</p>
          <Login />
        </div>
      </Shell>
    )
  }

  if (!membershipReady) return <Shell><div className="card skeleton" /></Shell>

  const adminTab = blsAdmin && <NavLink to="/bls">Admin BLS</NavLink>

  if (!membership) {
    return (
      <Shell tabs={adminTab ? <><NavLink to="/" end>Cadastro</NavLink>{adminTab}</> : undefined}>
        <Routes>
          {blsAdmin && <Route path="/bls/*" element={<BlsAdmin />} />}
          <Route path="*" element={<Register />} />
        </Routes>
      </Shell>
    )
  }

  // Mensalidade vencida: bloqueia o app Pro (o Admin BLS continua acessível para a equipe BLS).
  if (sub && !sub.access_active) {
    return (
      <Shell tabs={adminTab ? <><NavLink to="/" end>Acesso</NavLink>{adminTab}</> : undefined}>
        <Routes>
          {blsAdmin && <Route path="/bls/*" element={<BlsAdmin />} />}
          <Route path="*" element={<Renew org={membership.organization_id} sub={sub} isManager={isManager} onSent={reloadSub} />} />
        </Routes>
      </Shell>
    )
  }
  // A gestão ocupa a tela toda, com a navegação própria (Agenda, Comanda, Clientes, Caixa, Resumo, Config…).
  if (isManager && pathname === '/gestao') return <GestaoConta orgId={membership.organization_id} orgName={myOrg?.name} papel={membership.role} />

  const expiring = sub?.days_left != null && sub.days_left <= 5 && (
    <p className="note">Seu acesso vence em {sub.days_left} dia{sub.days_left === 1 ? '' : 's'}. Fale com a equipe BLS para renovar.</p>
  )

  if (!isManager) {
    // Barbeiro da equipe: só a própria agenda (o banco já filtra pelos agendamentos dele).
    return (
      <Shell>
        <div className="stack">
          <h1>Minha agenda{myOrg ? ` · ${myOrg.name}` : ''}</h1>
          {myOrg && !myOrg.barbers_manage_own_appointments && (
            <p className="muted small">Nesta barbearia, quem aprova os pedidos é o dono ou o administrador.</p>
          )}
          <Agenda
            org={membership.organization_id}
            initialView="today"
            orgName={myOrg?.name}
            canReschedule={false}
            canChangeStatus={myOrg?.barbers_manage_own_appointments ?? false}
          />
        </div>
      </Shell>
    )
  }

  return (
    <Shell tabs={<>
      <NavLink to="/painel">Agenda</NavLink>
      <NavLink to="/gestao">Gestão</NavLink>
      <NavLink to="/configurar">Minha barbearia</NavLink>
      {adminTab}
    </>}>
      {expiring}
      <Routes>
        <Route path="/configurar" element={<Start org={membership.organization_id} />} />
        <Route path="/painel/*" element={<Admin agendaView="today" />} />
        {blsAdmin && <Route path="/bls/*" element={<BlsAdmin />} />}
        <Route path="*" element={<Navigate to="/painel" replace />} />
      </Routes>
    </Shell>
  )
}

/** Gestão com o tipo de conta e as permissões do cadastro (get_my_organizations_v2). */
function GestaoConta({ orgId, orgName, papel }: { orgId: string; orgName?: string; papel: 'owner' | 'admin' | 'barber' }) {
  const conta = useContaGestao(orgId)
  return <GestaoApp orgName={orgName} papelInicial={papel} voltar="#/painel" perfilConta={perfilDaConta(conta?.account_kind)} permissoes={conta?.permissions ?? undefined} />
}
