import { useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import Modal from './Modal'

export type NewClient = { id: string; name: string; phone: string }

/** Cadastro de novo cliente. Nome e telefone são obrigatórios. */
export default function ClientForm({ org, onClose, onSaved }: { org: string; onClose: () => void; onSaved: (c: NewClient, existing: boolean) => void }) {
  const [f, setF] = useState({ name: '', phone: '', email: '', address: '', number: '', neighborhood: '', city: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    const { data, error } = await supabase.rpc('create_client_v1', {
      p_organization_id: org, p_name: f.name, p_phone: f.phone, p_email: f.email || null,
      p_address: f.address || null, p_number: f.number || null, p_neighborhood: f.neighborhood || null, p_city: f.city || null,
    })
    setBusy(false)
    if (error) return setError(errorMessage(error))
    const r = data as { id: string; existing: boolean }
    onSaved({ id: r.id, name: f.name.trim(), phone: f.phone.trim() }, r.existing)
  }

  return (
    <Modal title="Novo cliente" onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <label>Nome *<input required minLength={2} value={f.name} onChange={set('name')} autoComplete="off" autoFocus /></label>
        <label>Telefone *<input required type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="(11) 99999-9999" /></label>
        <label>E-mail<input type="email" value={f.email} onChange={set('email')} /></label>
        <label>Endereço<input value={f.address} onChange={set('address')} placeholder="Rua" /></label>
        <div className="grid2">
          <label>Número<input value={f.number} onChange={set('number')} /></label>
          <label>Bairro<input value={f.neighborhood} onChange={set('neighborhood')} /></label>
        </div>
        <label>Cidade<input value={f.city} onChange={set('city')} /></label>
        {error && <p className="alert">{error}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Salvando…' : 'Cadastrar cliente'}</button>
      </form>
    </Modal>
  )
}
