import { useEffect, useMemo, useState } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import Login from '../pages/Login'
import NewPassword from '../pages/NewPassword'
import Admin from '../pages/admin/Admin'
import { supabase } from '../lib/supabase'
import Register from './Register'
import BlsAdmin, { AdmTabs } from './BlsAdmin'
import Agenda from '../pages/admin/Agenda'
import { permsOf, useMyOrg } from '../lib/myOrgs'
import { useMySubscription } from '../lib/subscription'
import Renew from './Renew'
import GestaoApp from '../gestao/GestaoApp'
import { ponteSupabase, remotoSupabase, useContaGestao } from '../gestao/conta'
import type { LinhaNuvem, Remoto } from '../gestao/store'
import type { AppLeitura, Ponte } from '../gestao/types'
import { perfilDaConta } from '../gestao/types'
import Notificacoes from './Notificacoes'
import Invite, { INVITE_KEY } from './Invite'
import Plans from './Plans'
import { APP_NAME, MODE } from './mode'
import Blocks from '../pages/admin/Blocks'
import Hours from '../pages/admin/Hours'
import MyShowcase from '../pages/admin/MyShowcase'
import VisagismoEquipe from '../pages/admin/VisagismoResumo'
import { appOfUser, goToApp, PRODUCT_LABEL, type AppKind } from '../lib/homeApp'
import { logoPublicUrl, useOrgLogo } from '../lib/orgLogo'
import { Ico, ICO, Selo } from '../lib/icones'

function Shell({ children, tabs, avisos }: { children: React.ReactNode; tabs?: React.ReactNode; avisos?: React.ReactNode }) {
  const { session, signOut, membership } = useAuth()
  const logo = logoPublicUrl(useOrgLogo(MODE === 'adm' || !session ? null : membership?.organization_id))
  return (
    <div className="app">
      <header className="topbar">
        <Link to={MODE === 'adm' ? '/bls' : '/painel'} className="brand with-logo">
          {logo ? <img className="brand-logo" src={logo} alt="" /> : <Selo />}
          <span className="brand-name">BLS <span>{APP_NAME[MODE]}</span></span>
        </Link>
        {session && <div className="topbar-acoes">{avisos}<button className="chip" onClick={signOut}>Sair</button></div>}
      </header>
      <main className="content">{children}</main>
      {tabs && <nav className="tabbar">{tabs}</nav>}
    </div>
  )
}

export default function PartnerApp() {
  const { ready, session, recovering, membership, membershipReady, isManager } = useAuth()
  const [blsAdmin, setBlsAdmin] = useState(false)
  const [blsAdminReady, setBlsAdminReady] = useState(false)
  const myOrg = useMyOrg(membership?.organization_id)
  const { sub, reload: reloadSub } = useMySubscription(membership?.organization_id)
  const { pathname, search } = useLocation()

  const nav = useNavigate()
  const loc = useLocation()
  // Agendamento tocado na central de notificações.
  const abrir = (loc.state as { agendamento?: string } | null)?.agendamento
  // Convite aberto antes de entrar/confirmar o e-mail: volta para ele depois do login.
  useEffect(() => {
    const pending = localStorage.getItem(INVITE_KEY)
    if (session && pending && !loc.pathname.startsWith('/convite/')) nav('/convite/' + pending, { replace: true })
  }, [session]) // eslint-disable-line react-hooks/exhaustive-deps

  // Cada conta abre só o app em que está cadastrada (Exclusive, Pro ou ADM).
  const [home, setHome] = useState<AppKind | null | undefined>(undefined)
  useEffect(() => {
    if (!session) { setHome(undefined); return }
    let alive = true
    appOfUser().then((k) => {
      if (!alive) return
      if (k && k !== MODE) goToApp(k); else setHome(k)
    })
    return () => { alive = false }
  }, [session, membership?.organization_id])

  useEffect(() => {
    if (!session) return
    let alive = true
    supabase.rpc('am_i_bls_admin').then(({ data }) => { if (alive) { setBlsAdmin(data === true); setBlsAdminReady(true) } })
    return () => { alive = false }
  }, [session])

  // Demonstração da gestão com dados fictícios, aberta sem login para a validação do piloto.
  if (pathname === '/demo-gestao') return <GestaoApp orgName="Barbearia Dom Marza" />
  // Mesma gestão do app, em branco e com a data de hoje (como fica para uma barbearia nova), sem login.
  if (pathname === '/demo-gestao-vazia') return <GestaoApp orgId="demo-vazia" orgName="Sua barbearia" voltar="#/" remoto={search.includes('nuvem=teste') ? REMOTO_TESTE : undefined} ponte={search.includes('app=teste') ? PONTE_TESTE : undefined} abrirAgendamento={new URLSearchParams(search).get('comanda') ?? undefined} />

  if (recovering) return <NewPassword />
  if (!ready) return <div className="app" />

  const inviteRoute = <Route path="/convite/:token" element={<Invite />} />
  // Enquanto descobre o app da conta (ou trocando de app), não mostra a tela de outro app.
  const routing = !!session && home === undefined && !loc.pathname.startsWith('/convite/')

  // BLS Barber ADM: só a administração da plataforma.
  if (MODE === 'adm') {
    if (!session) return (
      <Shell>
        <div className="stack">
          <section className="hero">
            <p className="eyebrow">Equipe BLS</p>
            <h1>BLS Barber ADM</h1>
            <p className="muted">Barbearias cadastradas, gestão, mensalidades e financeiro da plataforma.</p>
          </section>
          <Login />
        </div>
      </Shell>
    )
    if (!blsAdminReady || routing) return <Shell><div className="card skeleton" /></Shell>
    if (home === 'salon') return <WrongProduct product={PRODUCT_LABEL.salon} />
    if (!blsAdmin) return <Shell><p className="alert">Esta conta não tem acesso ao BLS Barber ADM.</p></Shell>
    return (
      <Shell tabs={<AdmTabs />}>
        <Routes>
          <Route path="/bls/*" element={<BlsAdmin />} />
          <Route path="*" element={<Navigate to="/bls" replace />} />
        </Routes>
      </Shell>
    )
  }

  if (!session) {
    if (loc.pathname.startsWith('/convite/')) return <Shell><Routes>{inviteRoute}</Routes></Shell>
    return (
      <Shell>
        <div className="stack">
          {MODE === 'exclusive' ? (
            <section className="hero">
              <p className="eyebrow">BLS Barber Exclusive</p>
              <h1>Atenda a domicílio na sua cidade</h1>
              <ul className="perks">
                <li>Clientes da sua cidade e dos seus bairros encontram você</li>
                <li>Agenda com o endereço de cada atendimento</li>
                <li>Você escolhe as cidades, os serviços e os horários</li>
              </ul>
            </section>
          ) : (
            <section className="hero">
              <p className="eyebrow">Gestão para barbearias</p>
              <h1>O melhor app de gestão para barbearias</h1>
              <ul className="perks">
                <li>Agenda, equipe, comissões e caixa num só lugar</li>
                <li>Seus clientes encontram você pelo nome ou pela cidade</li>
                <li>Você define serviços, preços e horários</li>
                <li>Aprova, remarca e acompanha a agenda pelo celular</li>
              </ul>
            </section>
          )}
          <Plans only={MODE === 'exclusive' ? ['individual'] : undefined} />
          <p className="muted">{MODE === 'exclusive' ? 'Entre ou crie sua conta para começar.' : 'Entre ou crie sua conta para começar. Barbeiro de equipe: abra o link de convite que o seu gestor enviou.'}</p>
          <Login />
        </div>
      </Shell>
    )
  }

  if (!membershipReady || routing) return <Shell><div className="card skeleton" /></Shell>

  // E-mail do BLS Salon PRO: cada e-mail profissional pertence a um produto só (regra do banco).
  if (home === 'salon') return <WrongProduct product={PRODUCT_LABEL.salon} />

  const adminTab = blsAdmin && MODE === 'pro' && <NavLink to="/bls"><Ico i={ICO.admin} />Admin BLS</NavLink>

  if (!membership) {
    return (
      <Shell tabs={adminTab ? <><NavLink to="/" end><Ico i={ICO.cadastro} />Cadastro</NavLink>{adminTab}</> : undefined}>
        <Routes>
          {blsAdmin && <Route path="/bls/*" element={<BlsAdmin topTabs />} />}
          {inviteRoute}
          <Route path="*" element={<Register fixed={MODE === 'exclusive' ? 'exclusive' : undefined} />} />
        </Routes>
      </Shell>
    )
  }

  // Mensalidade vencida: bloqueia o app Pro (o Admin BLS continua acessível para a equipe BLS).
  if (sub && !sub.access_active) {
    return (
      <Shell tabs={adminTab ? <><NavLink to="/" end><Ico i={ICO.acesso} />Acesso</NavLink>{adminTab}</> : undefined}>
        <Routes>
          {blsAdmin && <Route path="/bls/*" element={<BlsAdmin topTabs />} />}
          <Route path="*" element={<Renew org={membership.organization_id} sub={sub} isManager={isManager} onSent={reloadSub} />} />
        </Routes>
      </Shell>
    )
  }
  const avisos = <Notificacoes key={membership.organization_id} org={membership.organization_id} userId={session.user.id} destino={isManager ? '/painel' : '/'} comProfissional={isManager && myOrg?.account_kind === 'owner_team'} />

  // A gestão ocupa a tela toda, com a navegação própria (Agenda, Comanda, Clientes, Caixa, Resumo, Config…).
  if (isManager && pathname === '/gestao') return <GestaoConta avisos={avisos} orgId={membership.organization_id} orgName={myOrg?.name} papel={membership.role} abrirAgendamento={new URLSearchParams(search).get('comanda') ?? undefined} />

  const expiring = sub?.days_left != null && sub.days_left <= 5 && (
    <p className="note">Seu acesso vence em {sub.days_left} dia{sub.days_left === 1 ? '' : 's'}. Fale com a equipe BLS para renovar.</p>
  )

  if (!isManager) {
    // Barbeiro da equipe: app reduzido com a própria agenda e o que o gestor liberou.
    const perms = permsOf(myOrg)
    const pro = myOrg?.professional_id ?? null
    const ownHours = perms.block_own_hours || perms.edit_own_hours
    const tabs = (ownHours || pro || perms.view_visagismo) ? <>
      <NavLink to="/" end><Ico i={ICO.agenda} />Agenda</NavLink>
      {ownHours && <NavLink to="/horarios"><Ico i={ICO.horarios} />Horários</NavLink>}
      {pro && <NavLink to="/trabalhos"><Ico i={ICO.trabalhos} />Trabalhos</NavLink>}
      {perms.view_visagismo && <NavLink to="/visagismo"><Ico i={ICO.visagismo} />Visagismo</NavLink>}
    </> : undefined
    return (
      <Shell tabs={tabs} avisos={avisos}>
        {expiring}
        <Routes>
          {inviteRoute}
          {(perms.block_own_hours || perms.edit_own_hours) && pro && <Route path="/horarios" element={
            <div className="stack">
              {perms.edit_own_hours && <Hours org={membership.organization_id} professionalId={pro} />}
              {perms.edit_own_hours && perms.block_own_hours && <hr className="sep" />}
              {perms.block_own_hours && <Blocks org={membership.organization_id} professionalId={pro} />}
            </div>
          } />}
          {pro && <Route path="/trabalhos" element={<MyShowcase org={membership.organization_id} professionalId={pro} />} />}
          {perms.view_visagismo && <Route path="/visagismo" element={<VisagismoEquipe org={membership.organization_id} />} />}
          <Route path="/folgas" element={<Navigate to="/horarios" replace />} />
          <Route path="*" element={
            <div className="stack">
              <h1>Minha agenda{myOrg ? ` · ${myOrg.name}` : ''}</h1>
              {myOrg && !perms.manage_own_appointments && (
                <p className="muted small">Nesta barbearia, quem aprova os pedidos é o gestor.</p>
              )}
              <Agenda
                key={abrir ? loc.key : 'agenda'}
                abrir={abrir}
                org={membership.organization_id}
                initialView="today"
                orgName={myOrg?.name}
                canReschedule={false}
                canChangeStatus={perms.manage_own_appointments && (myOrg?.barbers_manage_own_appointments ?? false)}
                canComplete={perms.close_comandas}
                canReopen={perms.reopen_comandas}
                visagismo={perms.view_visagismo}
              />
            </div>
          } />
        </Routes>
      </Shell>
    )
  }

  return (
    <Shell avisos={avisos} tabs={<>
      <NavLink to="/painel" end><Ico i={ICO.agenda} />Agenda</NavLink>
      <NavLink to="/gestao"><Ico i={ICO.gestao} />Gestão</NavLink>
      <NavLink to="/painel/conta"><Ico i={ICO.conta} />Minha Conta</NavLink>
      {adminTab}
    </>}>
      {expiring}
      <Routes>
        <Route path="/configurar" element={<Navigate to="/painel/conta" replace />} />
        <Route path="/painel/*" element={<Admin agendaView="today" comanda />} />
        {blsAdmin && <Route path="/bls/*" element={<BlsAdmin topTabs />} />}
        {inviteRoute}
        <Route path="*" element={<Navigate to="/painel" replace />} />
      </Routes>
    </Shell>
  )
}

/** Conta de outro produto BLS que não tem app neste endereço. */
function WrongProduct({ product }: { product: string }) {
  const { signOut } = useAuth()
  return (
    <Shell>
      <div className="stack">
        <p className="alert">Este e-mail está cadastrado no {product}. Para usar o BLS {APP_NAME[MODE]}, entre com outro e-mail.</p>
        <div className="actions"><button className="btn" onClick={signOut}>Sair e entrar com outro e-mail</button></div>
      </div>
    </Shell>
  )
}

/** Gestão com o tipo de conta e as permissões do cadastro (get_my_organizations_v2). */
function GestaoConta({ orgId, orgName, papel, abrirAgendamento, avisos }: { avisos?: React.ReactNode; orgId: string; orgName?: string; papel: 'owner' | 'admin' | 'barber'; abrirAgendamento?: string }) {
  const conta = useContaGestao(orgId)
  const remoto = useMemo(() => remotoSupabase(orgId), [orgId])
  const ponte = useMemo(() => ponteSupabase(orgId), [orgId])
  return <GestaoApp avisos={avisos} remoto={remoto} ponte={ponte} orgId={orgId} orgName={orgName} papelInicial={papel} voltar="#/painel" perfilConta={perfilDaConta(conta?.account_kind)} permissoes={conta?.permissions ?? undefined} abrirAgendamento={abrirAgendamento} />
}

/** Só para o teste automático: imita o Supabase guardando as linhas em outra chave do aparelho. */
const REMOTO_TESTE: Remoto = {
  async carregar() { await new Promise((r) => setTimeout(r, 50)); return JSON.parse(localStorage.getItem('bls-nuvem-teste') ?? '[]') as LinhaNuvem[] },
  async salvar(linhas) {
    await new Promise((r) => setTimeout(r, 50))
    if ((window as unknown as { falharNuvem?: boolean }).falharNuvem) throw new Error('falha simulada')
    const m = new Map((JSON.parse(localStorage.getItem('bls-nuvem-teste') ?? '[]') as LinhaNuvem[]).map((l) => [l.entity + ':' + l.record_id, l]))
    linhas.forEach((l) => m.set(l.entity + ':' + l.record_id, l))
    localStorage.setItem('bls-nuvem-teste', JSON.stringify([...m.values()]))
  },
}

/** Só para o teste automático: imita as tabelas do app principal numa chave do aparelho. */
type AppTeste = AppLeitura
const lerAppTeste = (): AppTeste => JSON.parse(localStorage.getItem('bls-app-teste') ?? '{"profissionais":[],"servicos":[],"clientes":[],"disponibilidade":[],"agenda":[]}') as AppTeste
const gravarAppTeste = (a: AppTeste) => localStorage.setItem('bls-app-teste', JSON.stringify(a))
const PONTE_TESTE: Ponte = {
  async ler() { await new Promise((r) => setTimeout(r, 30)); return lerAppTeste() },
  async criarCliente(c) { const a = lerAppTeste(); const id = crypto.randomUUID(); a.clientes.push({ id, ...c }); gravarAppTeste(a); return id },
  async salvarTelefone(id, telefone) { const a = lerAppTeste(); a.clientes = a.clientes.map((c) => (c.id === id ? { ...c, telefone } : c)); gravarAppTeste(a) },
  async salvarServico(s) { const a = lerAppTeste(); const id = s.appId ?? crypto.randomUUID(); a.servicos = [...a.servicos.filter((x) => x.id !== id), { id, nome: s.nome, preco: s.preco, duracao: s.duracao, ativo: s.ativo }]; gravarAppTeste(a); return id },
  async agendar(p) { const a = lerAppTeste(); const ids = p.servicoIds.map(() => crypto.randomUUID()); ids.forEach((id, k) => a.agenda.push({ id, data: p.data, hora: p.hora, duracao: a.servicos.find((s) => s.id === p.servicoIds[k])?.duracao ?? 30, servicoId: p.servicoIds[k], clienteId: p.clienteId, profissionalId: p.profissionalId, encaixe: p.encaixe, status: 'approved', endereco: '' })); gravarAppTeste(a); return ids },
  async atualizarAgendamento(id, p) { const a = lerAppTeste(); a.agenda = a.agenda.map((x) => (x.id === id ? { ...x, ...(p.status ? { status: p.status } : {}), ...(p.data && p.hora ? { data: p.data, hora: p.hora } : {}) } : x)); gravarAppTeste(a) },
  async corrigirPelaComanda(ids, p) { const a = lerAppTeste(); a.agenda = a.agenda.map((x) => (ids.includes(x.id) ? { ...x, clienteId: p.clienteId ?? x.clienteId, profissionalId: p.profissionalId ?? x.profissionalId, ...(x.id === ids[0] && p.data && p.hora ? { data: p.data, hora: p.hora } : {}) } : x)); gravarAppTeste(a) },
  async sincronizarItens(ids, itens, duracao) { const a = lerAppTeste(); a.agenda = a.agenda.filter((x) => !ids.slice(1).includes(x.id)).map((x) => (x.id === ids[0] ? { ...x, itens, duracao, servicoId: itens.find((i) => i.servicoId)?.servicoId ?? x.servicoId } : x)); gravarAppTeste(a) },
}
