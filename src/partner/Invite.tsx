import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth'
import Login from '../pages/Login'
import { errorMessage, supabase } from '../lib/supabase'

export const INVITE_KEY = 'bls.invite'
type Info = { organization_name: string; display_name: string; email_required: boolean; valid: boolean }

/** Tela do link de convite que o gestor envia ao barbeiro. */
export default function Invite() {
  const { token = '' } = useParams()
  const { session, refreshMembership } = useAuth()
  const nav = useNavigate()
  const [info, setInfo] = useState<Info | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    localStorage.setItem(INVITE_KEY, token)
    supabase.rpc('get_invite_v1', { p_token: token }).then(({ data }) => setInfo((data as Info) ?? null))
  }, [token])

  async function accept() {
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('accept_invite_v1', { p_token: token })
    setBusy(false)
    if (error) { setError(errorMessage(error)); return }
    localStorage.removeItem(INVITE_KEY)
    await refreshMembership()
    nav('/', { replace: true })
  }

  if (info === undefined) return <div className="card skeleton" />
  if (!info || !info.valid) {
    localStorage.removeItem(INVITE_KEY)
    return (
      <div className="stack">
        <h1>Convite indisponível</h1>
        <p className="muted">Este link venceu, já foi usado ou foi cancelado. Peça um novo convite ao gestor da barbearia.</p>
      </div>
    )
  }

  return (
    <div className="stack">
      <section className="hero">
        <p className="eyebrow">Convite para a equipe</p>
        <h1>{info.organization_name}</h1>
        <p>Você foi convidado como <b>{info.display_name}</b>. Ao entrar, você fica com a sua própria agenda nesta barbearia.</p>
      </section>
      {session ? (
        <>
          {error && <p className="alert">{error}</p>}
          <button className="btn primary big" disabled={busy} onClick={accept}>{busy ? 'Entrando…' : 'Entrar na equipe'}</button>
        </>
      ) : (
        <>
          <p className="muted">Entre ou crie sua conta para aceitar o convite{info.email_required ? ' (use o e-mail que você passou ao gestor)' : ''}.</p>
          <Login />
        </>
      )}
    </div>
  )
}
