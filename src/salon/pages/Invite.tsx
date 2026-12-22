import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../auth'
import { supabase } from '../../lib/supabase'
import { errorMessage } from '../lib'

export const INVITE_KEY = 'bls.salon.invite'
type Info = { organization_name: string; display_name: string; email_required: boolean; valid: boolean }

export default function Invite({ onJoined }: { onJoined: () => Promise<void> }) {
  const { token = '' } = useParams()
  const { session } = useAuth()
  const nav = useNavigate()
  const [info, setInfo] = useState<Info | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { supabase.rpc('get_invite_v1', { p_token: token }).then(({ data }) => setInfo((data as Info | null) ?? null)) }, [token])
  useEffect(() => { if (!session) localStorage.setItem(INVITE_KEY, token) }, [session, token])

  async function accept() {
    setBusy(true); setErr(null)
    const { error } = await supabase.rpc('accept_invite_v2', { p_token: token })
    if (error) { setBusy(false); setErr(errorMessage(error)); return }
    localStorage.removeItem(INVITE_KEY)
    await onJoined()
    setBusy(false)
    nav('/pro', { replace: true })
  }

  if (info === undefined) return <div className="card sk" />
  if (!info || !info.valid) return (
    <div className="stack narrow">
      <p className="alert">Convite inválido ou vencido. Peça um novo link ao salão.</p>
      <button className="btn" onClick={() => { localStorage.removeItem(INVITE_KEY); nav('/') }}>Voltar</button>
    </div>
  )
  return (
    <div className="stack narrow">
      <p className="eyebrow">Convite</p>
      <h1>{info.organization_name}</h1>
      <p className="muted">Você foi convidada(o) para a equipe como {info.display_name}.{info.email_required ? ' Use o e-mail para o qual o convite foi enviado.' : ''}</p>
      {!session ? (
        <Link className="btn primary block" to={'/entrar?voltar=' + encodeURIComponent('/convite/' + token)}>Entrar para aceitar</Link>
      ) : (
        <>
          {err && <p className="alert">{err}</p>}
          <button className="btn primary block" disabled={busy} onClick={accept}>{busy ? 'Entrando na equipe…' : 'Aceitar convite'}</button>
        </>
      )}
    </div>
  )
}
