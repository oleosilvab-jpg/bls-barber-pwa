import { useEffect } from 'react'
import { NavLink, Route, Routes, Link, useNavigate } from 'react-router-dom'
import { useAuth } from './auth'
import Home from './pages/Home'
import Book from './pages/Book'
import Login from './pages/Login'
import MyBookings from './pages/MyBookings'
import Admin from './pages/admin/Admin'
import NewPassword from './pages/NewPassword'
import { RETURN_KEY } from './pages/Login'
import Shops from './pages/Shops'
import { useOrg } from './lib/org'

export default function App() {
  const { session, isManager, recovering, ready } = useAuth()
  const nav = useNavigate()
  const org = useOrg()
  useEffect(() => {
    const back = sessionStorage.getItem(RETURN_KEY)
    if (session && back) { sessionStorage.removeItem(RETURN_KEY); nav(back, { replace: true }) }
  }, [session, nav])
  if (recovering) return <NewPassword />
  if (!ready) return <div className="app" />
  if (!session) {
    return (
      <div className="app">
        <header className="topbar"><span className="brand">BLS <span>Barber PRO</span></span></header>
        <main className="content"><Login gate /></main>
      </div>
    )
  }
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">BLS <span>Barber PRO</span></Link>
        <Link to="/conta" className="chip">Minha conta</Link>
      </header>
      <main className="content">
        <Routes>
          <Route path="/" element={org ? <Home /> : <Shops />} />
          <Route path="/barbearias" element={<Shops />} />
          <Route path="/agendar" element={org ? <Book /> : <Shops />} />
          <Route path="/entrar" element={<Login />} />
          <Route path="/conta" element={<MyBookings />} />
          <Route path="/painel/*" element={<Admin />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </main>
      <nav className="tabbar">
        <NavLink to="/" end>Início</NavLink>
        <NavLink to="/agendar">Agendar</NavLink>
        <NavLink to="/conta">Meus horários</NavLink>
        {isManager && <NavLink to="/painel">Painel</NavLink>}
      </nav>
    </div>
  )
}
