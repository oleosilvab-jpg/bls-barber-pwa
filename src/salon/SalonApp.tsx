import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from '../auth'
import { supabase } from '../lib/supabase'
import { goToApp, PRODUCT_LABEL } from '../lib/homeApp'
import { errorMessage, isManager, useAccount, type Account, type MySalon } from './lib'
import Login from './pages/Login'
import Explore from './pages/Explore'
import SalonPage from './pages/SalonPage'
import MyVisits from './pages/MyVisits'
import Register from './pages/Register'
import Invite, { INVITE_KEY } from './pages/Invite'
import Panel from './painel/Panel'
import ProPanel from './painel/ProPanel'

/** Logo: "BLS Salon PRO" nas telas do salão e da profissional; "BLS Salon" nas telas da cliente. */
export function Brand({ pro }: { pro?: boolean }) {
  return (
    <Link to="/" className="s-brand">
      <img className="s-logo" src={pro ? '/icons/salon/logo-96.png' : '/icons/salon-cliente/logo-96.png'} alt="" width={36} height={36} />
      <span className="s-name"><span className="s-bls">BLS</span> <b>Salon</b>{pro && <span className="s-pro">PRO</span>}</span>
    </Link>
  )
}

export function Shell({ children, tabs, wide, right, pro }: { children: ReactNode; tabs?: ReactNode; wide?: boolean; right?: ReactNode; pro?: boolean }) {
  return (
    <div className={'s-app' + (wide ? ' wide' : '')}>
      <header className="s-top"><Brand pro={pro} />{right}</header>
      <main className="s-content">{children}</main>
      {tabs && <nav className="s-tabs">{tabs}</nav>}
    </div>
  )
}

const BARBER: Record<string, 'pro' | 'exclusive'> = { barber_pro: 'pro', barber_exclusive: 'exclusive' }

export default function SalonApp() {
  const { session, ready, recovering } = useAuth()
  const { acc, reload } = useAccount(session?.user.id)
  const loc = useLocation()

  // Convite aberto antes de entrar: volta para ele depois do login.
  useEffect(() => {
    const pending = localStorage.getItem(INVITE_KEY)
    if (session && pending && !loc.pathname.startsWith('/convite/')) location.hash = '#/convite/' + pending
  }, [session]) // eslint-disable-line react-hooks/exhaustive-deps

  if (recovering) return <Shell><NewPassword /></Shell>
  if (!ready || (session && acc === undefined)) return <Shell><div className="card sk" /></Shell>

  const a = acc ?? null
  const manager = isManager(a?.salon)
  const pro = !!a?.salon && !manager
  const tabs = manager ? <ManagerTabs /> : pro ? <ProTabs /> : <ClientTabs logged={!!session} />

  return (
    <Shell tabs={tabs} wide={manager || pro} pro={manager || pro} right={session ? <AccountMenu /> : <Link to="/entrar" className="btn sm">Entrar</Link>}>
      <Routes>
        <Route path="/" element={manager ? <Navigate to="/painel" replace /> : pro ? <Navigate to="/pro" replace /> : <Explore />} />
        <Route path="/saloes" element={<Explore />} />
        <Route path="/s/:slug" element={<SalonPage />} />
        <Route path="/entrar" element={<Login />} />
        <Route path="/minhas" element={session ? <MyVisits /> : <Navigate to="/entrar?voltar=/minhas" replace />} />
        <Route path="/convite/:token" element={<Invite onJoined={reload} />} />
        <Route path="/cadastrar" element={<Professional acc={a} logged={!!session}><Register onDone={reload} /></Professional>} />
        <Route path="/painel/*" element={<Professional acc={a} logged={!!session} need="manager"><Panel salon={a?.salon as MySalon} /></Professional>} />
        <Route path="/pro/*" element={<Professional acc={a} logged={!!session} need="pro"><ProPanel salon={a?.salon as MySalon} /></Professional>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  )
}

/** Telas profissionais: exigem login e um e-mail do Salon PRO (cada e-mail profissional pertence a um produto só). */
function Professional({ acc, logged, need, children }: { acc: Account | null; logged: boolean; need?: 'manager' | 'pro'; children: ReactNode }) {
  const { signOut } = useAuth()
  const loc = useLocation()
  if (!logged) return <Navigate to={'/entrar?voltar=' + encodeURIComponent(loc.pathname)} replace />
  const barber = acc?.product ? BARBER[acc.product] : undefined
  if (barber) {
    return (
      <div className="stack narrow">
        <p className="alert">Este e-mail está cadastrado no {PRODUCT_LABEL[barber]}. Cada e-mail profissional usa um app BLS só. Para o BLS Salon PRO, entre com outro e-mail.</p>
        <div className="actions">
          <button className="btn primary" onClick={() => goToApp(barber)}>Abrir o {PRODUCT_LABEL[barber]}</button>
          <button className="btn" onClick={signOut}>Sair e usar outro e-mail</button>
        </div>
      </div>
    )
  }
  if (need === 'manager' && !isManager(acc?.salon)) return <Navigate to={acc?.salon ? '/pro' : '/cadastrar'} replace />
  if (need === 'pro' && !acc?.salon) return <Navigate to="/cadastrar" replace />
  if (!need && acc?.salon) return <Navigate to={isManager(acc.salon) ? '/painel/salao' : '/pro'} replace />
  return <>{children}</>
}

function ClientTabs({ logged }: { logged: boolean }) {
  return (
    <>
      <NavLink to="/" end>Salões</NavLink>
      <NavLink to="/minhas">Meus horários</NavLink>
      <NavLink to={logged ? '/cadastrar' : '/entrar?voltar=/cadastrar'}>Tenho um salão</NavLink>
    </>
  )
}

function ManagerTabs() {
  return (
    <>
      <NavLink to="/painel" end>Agenda</NavLink>
      <NavLink to="/painel/clientes">Clientes</NavLink>
      <NavLink to="/painel/servicos">Serviços</NavLink>
      <NavLink to="/painel/equipe">Equipe</NavLink>
      <NavLink to="/painel/relatorios">Relatórios</NavLink>
      <NavLink to="/painel/salao">Salão</NavLink>
    </>
  )
}

function ProTabs() {
  return (
    <>
      <NavLink to="/pro" end>Minha agenda</NavLink>
      <NavLink to="/pro/clientes">Meus clientes</NavLink>
      <NavLink to="/pro/horarios">Horários</NavLink>
      <NavLink to="/pro/resumo">Resumo</NavLink>
    </>
  )
}

function AccountMenu() {
  const { signOut, session } = useAuth()
  const [open, setOpen] = useState(false)
  return (
    <div style={{ position: 'relative' }}>
      <button className="btn sm" onClick={() => setOpen(!open)}>Conta</button>
      {open && (
        <div className="card stack tight" style={{ position: 'absolute', right: 0, top: 44, width: 240, zIndex: 10 }}>
          <p className="small muted" style={{ wordBreak: 'break-all' }}>{session?.user.email}</p>
          <Link to="/minhas" className="btn sm" onClick={() => setOpen(false)}>Meus horários</Link>
          <button className="btn sm danger" onClick={() => { setOpen(false); signOut().then(() => { location.hash = '#/' }) }}>Sair</button>
        </div>
      )}
    </div>
  )
}

function NewPassword() {
  const { clearRecovering } = useAuth()
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null)
    const { error } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) setErr(errorMessage(error)); else clearRecovering()
  }
  return (
    <form className="stack narrow" onSubmit={save}>
      <h1>Nova senha</h1>
      <label>Senha nova<input type="password" required minLength={6} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></label>
      {err && <p className="alert">{err}</p>}
      <button className="btn primary" disabled={busy}>Salvar senha</button>
    </form>
  )
}
