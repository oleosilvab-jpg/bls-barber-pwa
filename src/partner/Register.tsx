import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { errorMessage, supabase } from '../lib/supabase'

type Kind = 'solo' | 'barbershop'

export default function Register() {
  const { session, refreshMembership } = useAuth()
  const nav = useNavigate()
  const meta = (session?.user.user_metadata ?? {}) as { full_name?: string; name?: string }
  const [f, setF] = useState({
    name: '',
    kind: '' as Kind | '',
    city: '',
    region: '',
    display: meta.full_name || meta.name || '',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!f.kind) { setError('Escolha como você atende.'); return }
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('register_organization_v1', {
      p_name: f.name.trim(),
      p_organization_type: f.kind,
      p_city: f.city.trim(),
      p_region: f.region.trim(),
      p_display_name: f.display.trim(),
    })
    if (error) {
      setBusy(false)
      setError(/register_organization_v1|schema cache/i.test(error.message)
        ? 'O cadastro de barbearias ainda está sendo ativado. Tente de novo mais tarde.'
        : errorMessage(error))
      return
    }
    await refreshMembership()
    nav('/configurar', { replace: true })
  }

  return (
    <form className="stack" onSubmit={submit}>
      <div>
        <p className="eyebrow">Passo 1 de 3</p>
        <h1>Cadastre sua barbearia</h1>
        <p className="muted">Depois você monta os serviços, os preços e os horários.</p>
      </div>

      <label>Nome da barbearia
        <input required minLength={3} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Barbearia do Zé" />
      </label>

      <div className="stack tight">
        <strong className="small">Como você atende?</strong>
        <div className="choice">
          <button type="button" className={'card selectable' + (f.kind === 'barbershop' ? ' selected' : '')} onClick={() => setF({ ...f, kind: 'barbershop' })}>
            <strong>Barbearia</strong><small>O cliente vem até o salão</small>
          </button>
          <button type="button" className={'card selectable' + (f.kind === 'solo' ? ' selected' : '')} onClick={() => setF({ ...f, kind: 'solo' })}>
            <strong>A domicílio</strong><small>Você vai até o cliente</small>
          </button>
        </div>
      </div>

      <div className="grid2">
        <label>Cidade<input required maxLength={80} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} placeholder="Ex.: São Paulo" /></label>
        <label>Bairro ou região<input maxLength={80} value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} placeholder="Ex.: Moema" /></label>
      </div>
      <p className="muted small">Os clientes encontram você buscando pelo nome, pela cidade ou pelo bairro.</p>

      <label>Seu nome como profissional
        <input required minLength={2} maxLength={120} value={f.display} onChange={(e) => setF({ ...f, display: e.target.value })} placeholder="Como o cliente vai ver você" />
      </label>

      {error && <p className="alert">{error}</p>}
      <button className="btn primary big" disabled={busy}>{busy ? 'Cadastrando…' : 'Cadastrar barbearia'}</button>
      <p className="muted small">Sua barbearia aparece na busca dos clientes depois que a equipe BLS aprovar o cadastro. Enquanto isso, você já pode montar tudo.</p>
    </form>
  )
}
