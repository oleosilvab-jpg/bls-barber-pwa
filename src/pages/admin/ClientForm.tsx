import { useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import Modal from './Modal'

/** Cadastro completo, para editar. */
export type ClientData = { id: string; name: string; phone: string | null; email: string | null; address: string | null; number: string | null; neighborhood: string | null; city: string | null; notes: string | null }
export type NewClient = { id: string; name: string; phone: string; neighborhood?: string; city?: string
  /** Horários em aberto que passaram para o preço da região nova. */
  repriced?: number }

/** Cadastro de cliente: novo ou edição (com `client`). No novo, nome e telefone são obrigatórios; quem foi importado sem telefone pode ser editado sem ele. */
export default function ClientForm({ org, client, focoTelefone, onClose, onSaved, onDelete }: { org: string; client?: ClientData; /** Abre com o cursor no telefone (veio do aviso de cadastro sem telefone). */ focoTelefone?: boolean; onClose: () => void; onSaved: (c: NewClient, existing: boolean) => void; /** Exclui o cliente; devolve o erro, ou null se deu certo ou a pessoa desistiu. */ onDelete?: () => Promise<string | null> }) {
  const [f, setF] = useState({
    name: client?.name ?? '', phone: client?.phone ?? '', email: client?.email ?? '', address: client?.address ?? '', number: client?.number ?? '',
    neighborhood: client?.neighborhood ?? '', city: client?.city ?? '', notes: client?.notes ?? '',
  })
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy('save'); setError(null)
    const campos = {
      p_name: f.name, p_phone: f.phone, p_email: f.email || null,
      p_address: f.address || null, p_number: f.number || null, p_neighborhood: f.neighborhood || null, p_city: f.city || null, p_notes: f.notes || null,
    }
    const { data, error } = client
      ? await supabase.rpc('update_client_v1', { p_client_id: client.id, ...campos })
      : await supabase.rpc('create_client_v1', { p_organization_id: org, ...campos })
    setBusy(null)
    if (error) return setError(errorMessage(error))
    const r = data as { id: string; existing?: boolean; repriced?: number }
    onSaved({ id: r.id, name: f.name.trim(), phone: f.phone.trim(), neighborhood: f.neighborhood, city: f.city, repriced: r.repriced }, !!r.existing)
  }

  async function remove() {
    setBusy('delete'); setError(null)
    const erro = await onDelete!()
    setBusy(null); setError(erro)
  }

  return (
    <Modal title={client ? 'Editar cliente' : 'Novo cliente'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <label>Nome *<input required minLength={2} value={f.name} onChange={set('name')} autoComplete="off" autoFocus={!client} /></label>
        <label>Telefone{client ? '' : ' *'}<input required={!client} autoFocus={focoTelefone} type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="(11) 99999-9999" /></label>
        <label>E-mail<input type="email" value={f.email} onChange={set('email')} /></label>
        <label>Endereço<input value={f.address} onChange={set('address')} placeholder="Rua" /></label>
        <div className="grid2">
          <label>Número<input value={f.number} onChange={set('number')} /></label>
          <label>Bairro<input value={f.neighborhood} onChange={set('neighborhood')} /></label>
        </div>
        <label>Cidade<input value={f.city} onChange={set('city')} /></label>
        <label>Observações<input value={f.notes} onChange={set('notes')} placeholder="Preferências, alergias…" /></label>
        {error && <p className="alert">{error}</p>}
        <button className="btn primary" disabled={!!busy}>{busy === 'save' ? 'Salvando…' : client ? 'Salvar' : 'Cadastrar cliente'}</button>
        {client && onDelete && <button type="button" className="btn danger" disabled={!!busy} onClick={remove}>{busy === 'delete' ? 'Excluindo…' : 'Excluir cliente'}</button>}
      </form>
    </Modal>
  )
}
