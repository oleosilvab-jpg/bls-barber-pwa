import { useEffect, useState } from 'react'
import { brl } from '../../lib/format'
import { errorMessage, supabase } from '../../lib/supabase'

type Svc = { id: string; name: string; price: number; duration_minutes: number; active: boolean }

export default function Services({ org }: { org: string }) {
  const [rows, setRows] = useState<Svc[] | null>(null)
  const [edit, setEdit] = useState<Partial<Svc> | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = () => supabase.from('services').select('id, name, price, duration_minutes, active').eq('organization_id', org).order('name')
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

  return (
    <div className="stack">
      <div className="row"><h2>Serviços</h2><button className="btn small" onClick={() => setEdit({ name: '', price: 0, duration_minutes: 60, active: true })}>+ Novo</button></div>
      {error && <p className="alert">{error}</p>}
      {edit && (
        <form className="card stack" onSubmit={save}>
          <label>Nome<input required value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <div className="grid2">
            <label>Preço (R$)<input required type="number" min="0" step="0.01" inputMode="decimal" value={edit.price ?? ''} onChange={(e) => setEdit({ ...edit, price: e.target.value as unknown as number })} /></label>
            <label>Duração (min)<input required type="number" min="5" step="5" inputMode="numeric" value={edit.duration_minutes ?? ''} onChange={(e) => setEdit({ ...edit, duration_minutes: e.target.value as unknown as number })} /></label>
          </div>
          <label className="check"><input type="checkbox" checked={edit.active ?? true} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Aparece para os clientes</label>
          <div className="actions"><button className="btn primary">Salvar</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancelar</button></div>
        </form>
      )}
      <div className="list">
        {rows?.map((s) => (
          <button key={s.id} className={'card row selectable' + (s.active ? '' : ' off')} onClick={() => setEdit(s)}>
            <div><strong>{s.name}</strong><div className="muted small">{s.duration_minutes} min{s.active ? '' : ' · oculto'}</div></div>
            <span className="price">{brl(Number(s.price))}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
