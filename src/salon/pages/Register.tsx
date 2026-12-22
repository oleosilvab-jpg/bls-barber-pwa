import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../auth'
import { supabase } from '../../lib/supabase'
import { errorMessage } from '../lib'

export default function Register({ onDone }: { onDone: () => Promise<void> }) {
  const { session } = useAuth()
  const nav = useNavigate()
  const meta = session?.user.user_metadata as { full_name?: string; name?: string } | undefined
  const [name, setName] = useState('')
  const [city, setCity] = useState('')
  const [region, setRegion] = useState('')
  const [display, setDisplay] = useState(meta?.full_name || meta?.name || '')
  const [attends, setAttends] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null)
    const { error } = await supabase.rpc('register_salon_v1', { p_name: name, p_city: city, p_region: region, p_display_name: display, p_owner_attends: attends })
    if (error) { setBusy(false); setErr(errorMessage(error)); return }
    await onDone()
    setBusy(false)
    nav('/painel/salao', { replace: true })
  }

  return (
    <form className="stack narrow" onSubmit={submit}>
      <div className="stack tight">
        <p className="eyebrow">Para salões e profissionais da beleza</p>
        <h1>Cadastre seu salão</h1>
        <p className="muted small">Agenda, equipe, serviços e clientes em um só lugar. Este e-mail passa a ser do BLS Salon PRO.</p>
      </div>
      <label>Nome do salão<input required minLength={3} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="grid2">
        <label>Cidade<input required maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} /></label>
        <label>Bairro<input maxLength={80} value={region} onChange={(e) => setRegion(e.target.value)} /></label>
      </div>
      <label>Seu nome<input required minLength={2} maxLength={120} value={display} onChange={(e) => setDisplay(e.target.value)} /></label>
      <label className="inline"><input type="checkbox" checked={attends} onChange={(e) => setAttends(e.target.checked)} />Eu também atendo clientes</label>
      {err && <p className="alert">{err}</p>}
      <button className="btn primary block" disabled={busy}>{busy ? 'Cadastrando…' : 'Cadastrar salão'}</button>
      <p className="small muted">Depois do cadastro, a equipe BLS aprova o salão para ele aparecer na busca e receber agendamentos online.</p>
    </form>
  )
}
