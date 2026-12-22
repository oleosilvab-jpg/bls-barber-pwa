import { useEffect, useState } from 'react'
import { brl } from '../../lib/format'
import { errorMessage, supabase } from '../../lib/supabase'
import Modal from './Modal'

type Svc = { id: string; name: string; price: number; duration_minutes: number; active: boolean }

export default function Services({ org }: { org: string }) {
  const [rows, setRows] = useState<Svc[] | null>(null)
  const [edit, setEdit] = useState<Partial<Svc> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => supabase.from('services').select('id, name, price, duration_minutes, active').eq('organization_id', org).is('deleted_at', null).order('name')
    .then(({ data, error }) => { if (error) setError(errorMessage(error)); setRows((data ?? []) as Svc[]) })
  useEffect(() => { load() }, [org]) // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!edit) return
    const payload = { name: edit.name?.trim(), price: Number(edit.price), duration_minutes: Number(edit.duration_minutes), active: edit.active ?? true }
    const { error } = edit.id
      ? await supabase.from('services').update(payload).eq('id', edit.id)
      : await supabase.from('services').insert({ ...payload, organization_id: org })
    if (error) { setError(errorMessage(error)); return }
    setEdit(null); load()
  }

  /** O serviço sai das listas e do agendamento; o registro fica guardado porque horários, comandas e pacotes apontam para ele. */
  async function remove() {
    const s = rows?.find((r) => r.id === edit?.id)
    if (!s || !confirm(`Excluir o serviço "${s.name}"? Ele sai da lista e do agendamento. Os horários já marcados e o histórico continuam como estão.`)) return
    setBusy(true); setError(null)
    const { data, error } = await supabase.from('services').update({ deleted_at: new Date().toISOString(), active: false }).eq('id', s.id).select('id')
    setBusy(false)
    if (error || !data?.length) { setError(error ? errorMessage(error) : 'Não foi possível excluir. Só o dono ou gestor pode excluir serviços.'); return }
    setEdit(null); load()
  }

  return (
    <div className="stack">
      <div className="row"><h2>Serviços</h2><button className="btn small primary" onClick={() => { setError(null); setEdit({ name: '', price: 0, duration_minutes: 30, active: true }) }}>+ Novo serviço</button></div>
      {error && !edit && <p className="alert">{error}</p>}
      {rows?.length === 0 && <p className="muted">Nenhum serviço ainda. Toque em “Novo serviço” para cadastrar o primeiro.</p>}
      {edit && (
        <Modal title={edit.id ? 'Editar serviço' : 'Novo serviço'} onClose={() => setEdit(null)}>
        <form className="stack" onSubmit={save}>
          <label>Nome<input required value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <div className="grid2">
            <label>Preço (R$)<input required type="number" min="0" step="0.01" inputMode="decimal" value={edit.price ?? ''} onChange={(e) => setEdit({ ...edit, price: e.target.value as unknown as number })} /></label>
            <label>Duração (min)<input required type="number" min="5" step="5" inputMode="numeric" value={edit.duration_minutes ?? ''} onChange={(e) => setEdit({ ...edit, duration_minutes: e.target.value as unknown as number })} /></label>
          </div>
          <label className="check"><input type="checkbox" checked={edit.active ?? true} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Aparece para os clientes</label>
          {error && <p className="alert">{error}</p>}
          <div className="actions"><button className="btn primary">Salvar</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancelar</button></div>
          {edit.id && <button type="button" className="btn danger" disabled={busy} onClick={remove}>{busy ? 'Excluindo…' : 'Excluir serviço'}</button>}
        </form>
        </Modal>
      )}
      <div className="list">
        {rows?.map((s) => (
          <button key={s.id} className={'card row selectable' + (s.active ? '' : ' off')} onClick={() => { setError(null); setEdit(s) }}>
            <div><strong>{s.name}</strong><div className="muted small">{s.duration_minutes} min{s.active ? '' : ' · oculto'}</div></div>
            <span className="price">{brl(Number(s.price))}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
