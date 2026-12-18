import { useState } from 'react'
import { useAuth } from '../auth'
import { errorMessage, supabase } from '../lib/supabase'

export default function NewPassword() {
  const { clearRecovering } = useAuth()
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) { setError(errorMessage(error)); return }
    clearRecovering()
    window.location.hash = '#/conta'
  }
  return (
    <div className="app"><main className="content">
      <form className="stack narrow" onSubmit={submit}>
        <h1>Nova senha</h1>
        <label>Senha nova<input required type="password" minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></label>
        {error && <p className="alert">{error}</p>}
        <button className="btn primary" disabled={busy}>Salvar senha</button>
      </form>
    </main></div>
  )
}
