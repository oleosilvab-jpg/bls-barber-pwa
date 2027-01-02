import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth'
import { useLoginGoogle, useLoginIncompleto } from '../../lib/loginGoogle'
import { appUrl, errorMessage, supabase } from '../../lib/supabase'

const RETURN_KEY = 'bls.salon.return'

/** Volta para a tela de onde a pessoa veio depois do login (também no retorno do Google). */
export function useReturnAfterLogin() {
  const { session } = useAuth()
  const nav = useNavigate()
  useEffect(() => {
    const back = sessionStorage.getItem(RETURN_KEY)
    if (session && back) { sessionStorage.removeItem(RETURN_KEY); nav(back, { replace: true }) }
  }, [session, nav])
}

export default function Login() {
  const { session } = useAuth()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const back = params.get('voltar') || '/'
  const [mode, setMode] = useState<'in' | 'up' | 'reset'>('in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(useLoginIncompleto())
  const [info, setInfo] = useState<string | null>(null)

  useEffect(() => { if (session) nav(back, { replace: true }) }, [session]) // eslint-disable-line react-hooks/exhaustive-deps

  const { google, abrindo } = useLoginGoogle(() => { setError(null); sessionStorage.setItem(RETURN_KEY, back) }, setError)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null); setInfo(null)
    try {
      if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
      } else if (mode === 'up') {
        sessionStorage.setItem(RETURN_KEY, back)
        const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: name.trim() }, emailRedirectTo: appUrl() } })
        if (error) throw error
        if (!data.session) setInfo('Conta criada. Enviamos um link para o seu e-mail: abra o link para ativar e depois volte aqui.')
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: appUrl() })
        if (error) throw error
        setInfo('Se o e-mail tiver conta, você vai receber um link para criar uma nova senha.')
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack narrow">
      <div className="stack tight">
        <p className="eyebrow">BLS Salon PRO</p>
        <h1>{mode === 'up' ? 'Criar conta' : mode === 'reset' ? 'Recuperar senha' : 'Entrar'}</h1>
      </div>
      {mode !== 'reset' && (
        <>
          <button className="btn block" onClick={google} disabled={abrindo} type="button">
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
            {abrindo ? 'Abrindo o Google…' : 'Continuar com Google'}
          </button>
          <div className="divider">ou com e-mail</div>
        </>
      )}
      <form className="stack" onSubmit={submit}>
        {mode === 'up' && <label>Nome<input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>}
        <label>E-mail<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
        {mode !== 'reset' && (
          <label>Senha<input required type="password" minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'up' ? 'new-password' : 'current-password'} /></label>
        )}
        {error && <p className="alert">{error}</p>}
        {info && <p className="okmsg">{info}</p>}
        <button className="btn primary block" disabled={busy}>{busy ? 'Aguarde…' : mode === 'up' ? 'Criar conta' : mode === 'reset' ? 'Enviar link' : 'Entrar'}</button>
      </form>
      <div className="stack tight small" style={{ textAlign: 'center' }}>
        {mode !== 'in' && <button className="btn ghost sm" onClick={() => setMode('in')}>Já tenho conta</button>}
        {mode !== 'up' && <button className="btn ghost sm" onClick={() => setMode('up')}>Criar conta</button>}
        {mode !== 'reset' && <button className="btn ghost sm" onClick={() => setMode('reset')}>Esqueci a senha</button>}
      </div>
    </div>
  )
}
