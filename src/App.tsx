import { useEffect } from 'react'
import { Navigate, NavLink, Route, Routes, Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useAuth } from './auth'
import Home from './pages/Home'
import Book from './pages/Book'
import Login from './pages/Login'
import MyBookings from './pages/MyBookings'
import MyAccount from './pages/MyAccount'
import Admin from './pages/admin/Admin'
import NewPassword from './pages/NewPassword'
import { RETURN_KEY } from './pages/Login'
import Shops from './pages/Shops'
import Regiao from './pages/Regiao'
import { useRegiao } from './lib/regiaoCliente'
import Showcase from './pages/Showcase'
import AvisosCliente from './lib/AvisosCliente'
import ReviewForm from './pages/ReviewForm'
import { postpone, postponed, useMyReviews, type MyReview } from './lib/reviews'
import { resolveHostOrg, useOrg, useOwnHost, veioPorLink } from './lib/org'
import { supabase } from './lib/supabase'
import { displayName, logoUrl, useCatalog } from './lib/catalog'
import { forgetBookings, preloadBookings } from './lib/bookings'
import { preloadShops } from './lib/shops'
import { appOfUser, goToApp } from './lib/homeApp'
import { useState } from 'react'
import { Ico, ICO, Selo } from './lib/icones'

export default function App() {
  const { session, isManager, recovering, ready } = useAuth()
  const nav = useNavigate()
  const org = useOrg()
  const { catalog } = useCatalog(org?.slug)
  const ownHost = useOwnHost()
  const { pathname, state } = useLocation()
  const navType = useNavigationType()
  // Tela nova começa do topo; no botão voltar do celular e na volta para a equipe, a posição é outra.
  useEffect(() => {
    if (navType !== 'POP' && !(state as { equipe?: boolean } | null)?.equipe) window.scrollTo(0, 0)
  }, [pathname, state, navType])
  // A lista de barbearias é da BLS: não usa as cores nem a marca da última barbearia aberta.
  const brand = pathname === '/' && !ownHost ? null : catalog?.branding ?? null
  const [hostChecked, setHostChecked] = useState(false)
  useEffect(() => {
    resolveHostOrg(async (host) => (await supabase.rpc('resolve_organization_host_v1', { p_hostname: host })).data as string | null)
      .catch(() => {}).finally(() => setHostChecked(true))
  }, [])
  // White Label: as cores da barbearia substituem o dourado BLS durante o agendamento.
  useEffect(() => {
    const root = document.documentElement.style
    if (brand?.primary_color) root.setProperty('--gold', brand.primary_color); else root.removeProperty('--gold')
    if (brand?.secondary_color || brand?.primary_color) root.setProperty('--gold-2', (brand.secondary_color || brand.primary_color)!); else root.removeProperty('--gold-2')
  }, [brand?.primary_color, brand?.secondary_color])
  // Conta de profissional ou da equipe BLS abre o app dela (Pro, Exclusive ou ADM), não o app do cliente.
  const [checked, setChecked] = useState(false)
  // Pela conta, não pela sessão: ao voltar para o app a sessão é renovada, e isso não precisa consultar tudo de novo.
  const uid = session?.user.id
  useEffect(() => {
    if (!uid) { setChecked(false); return }
    let alive = true
    appOfUser().then((k) => { if (!alive) return; if (k) goToApp(k); else setChecked(true) })
    return () => { alive = false }
  }, [uid])
  // Com a tela atual já aberta, deixa Início e Meus horários prontos para o primeiro toque.
  useEffect(() => {
    if (!uid || !checked) return
    const t = setTimeout(() => { preloadBookings(uid); if (!ownHost) preloadShops() }, 300)
    return () => clearTimeout(t)
  }, [uid, checked, ownHost])
  // Conta nova de cliente: pede o e-mail de cadastro. O servidor decide se vale e envia uma vez só; se falhar, a tela não muda.
  useEffect(() => { if (uid && checked) supabase.rpc('request_welcome_email_v1').then(() => {}, () => {}) }, [uid, checked])
  // Saiu da conta: as reservas dela não ficam na memória.
  useEffect(() => { if (uid) return () => forgetBookings(uid) }, [uid])
  useEffect(() => {
    const back = sessionStorage.getItem(RETURN_KEY)
    if (session && back) { sessionStorage.removeItem(RETURN_KEY); nav(back, { replace: true }) }
  }, [session, nav])
  // Depois do login, primeiro a região. Quem veio pelo link de uma barbearia, ou está no endereço próprio dela, segue direto nela.
  const regiao = useRegiao(uid)
  const askRegion = !regiao && !ownHost && (['/', '/barbearias'].includes(pathname) || (['/perfil', '/agendar', '/vitrine'].includes(pathname) && !veioPorLink()))
  // Comanda finalizada: pede a avaliação ao cliente ao abrir o app (nunca no meio de um agendamento).
  const reviews = useMyReviews(checked ? uid : undefined)
  const toReview = reviews.filter((r) => r.rating === null)
  const [asking, setAsking] = useState<MyReview | null>(null)
  useEffect(() => {
    if (asking || askRegion || !['/', '/perfil', '/conta'].includes(pathname)) return
    const later = postponed()
    const next = reviews.find((r) => r.rating === null && !r.appointment_ids.some((id) => later.includes(id)))
    if (next) setAsking(next)
  }, [reviews, pathname, asking, askRegion])
  if (recovering) return <NewPassword />
  if (!ready) return <div className="app" />
  if (session && !checked) return <div className="app"><header className="topbar"><span className="brand"><Selo />BLS <span>Barber</span></span></header><main className="content"><div className="card skeleton" /></main></div>
  if (!session) {
    return (
      <div className="app">
        <header className="topbar"><span className="brand"><Selo />BLS <span>Barber</span></span></header>
        <main className="content"><Login gate /></main>
      </div>
    )
  }
  return (
    <div className="app">
      <header className="topbar">
        {brand ? (
          <Link to="/" className="brand custom">
            {brand.logo_path && <img src={logoUrl(brand.logo_path)!} alt="" />}
            {displayName(catalog)}
            {!brand.hide_bls_branding && <span className="powered">com BLS Barber</span>}
          </Link>
        ) : <Link to="/" className="brand"><Selo />BLS <span>Barber</span></Link>}
        <Link to="/minha-conta" className="chip"><Ico i={ICO.conta} />Minha conta</Link>
      </header>
      <main className="content">
        {uid && <AvisosCliente key={uid} uid={uid} />}
        {askRegion ? (hostChecked ? <Regiao /> : <div className="card skeleton" />) : <Routes>
          <Route path="/regiao" element={<Regiao />} />
          <Route path="/" element={org && ownHost ? <Home /> : <Shops />} />
          <Route path="/perfil" element={org ? <Home /> : <Navigate to="/" replace />} />
          <Route path="/barbearias" element={<Shops />} />
          <Route path="/agendar" element={org ? <Book /> : <Shops />} />
          <Route path="/vitrine" element={org ? <Showcase /> : <Shops />} />
          <Route path="/entrar" element={<Login />} />
          <Route path="/conta" element={<MyBookings reviews={reviews} onReview={setAsking} />} />
          <Route path="/minha-conta" element={<MyAccount />} />
          <Route path="/painel/*" element={<Admin />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>}
      </main>
      <nav className="tabbar tabbar-cliente">
        <NavLink to="/" end><Ico i={ICO.inicio} />Início</NavLink>
        <NavLink to="/agendar"><Ico i={ICO.agendar} />Agendar</NavLink>
        <NavLink to="/conta"><Ico i={ICO.meusHorarios} />Meus horários{toReview.length > 0 && <span className="count" aria-label={`${toReview.length} para avaliar`}>{toReview.length}</span>}</NavLink>
        {isManager && <NavLink to="/painel"><Ico i={ICO.painel} />Painel</NavLink>}
      </nav>
      {asking && <ReviewForm key={asking.appointment_ids[0]} visit={asking} onClose={() => setAsking(null)}
        onLater={asking.rating === null ? () => { postpone(asking); setAsking(null) } : undefined} />}
    </div>
  )
}
