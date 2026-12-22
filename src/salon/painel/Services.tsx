import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { brl, dur, errorMessage, SUGGESTED_CATEGORIES, type MySalon } from '../lib'
import { Err, Modal, usePros, useServices, type Svc } from './ui'

type Form = Omit<Svc, 'id' | 'sort_order'> & { id?: string; pros: string[]; hasProcessing: boolean }

const EMPTY: Form = {
  name: '', description: '', category_id: null, price: 0, duration_minutes: 60, buffer_before_minutes: 0, buffer_after_minutes: 0,
  processing_offset_minutes: null, processing_minutes: 0, online_booking: true, active: true, pros: [], hasProcessing: false,
}

export default function Services({ salon }: { salon: MySalon }) {
  const orgId = salon.organization_id
  const { svcs, cats, links, reload } = useServices(orgId)
  const { pros } = usePros(orgId)
  const [form, setForm] = useState<Form | null>(null)
  const [catName, setCatName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function addCat(name: string) {
    setErr(null)
    const { error } = await supabase.from('service_categories').insert({ organization_id: orgId, name: name.trim(), sort_order: cats.length })
    if (error) setErr(errorMessage(error)); else { setCatName(''); reload() }
  }
  async function toggleCat(id: string, active: boolean) {
    const { error } = await supabase.from('service_categories').update({ active }).eq('id', id)
    if (error) setErr(errorMessage(error)); else reload()
  }

  function edit(s?: Svc) {
    setErr(null)
    setForm(s ? { ...s, description: s.description ?? '', pros: links.filter((l) => l.service_id === s.id).map((l) => l.professional_id), hasProcessing: s.processing_minutes > 0 } : { ...EMPTY })
  }

  async function save() {
    if (!form) return
    setBusy(true); setErr(null)
    try {
      const row = {
        organization_id: orgId, name: form.name.trim(), description: form.description?.trim() || null, category_id: form.category_id || null,
        price: Number(form.price) || 0, duration_minutes: Number(form.duration_minutes), buffer_before_minutes: Number(form.buffer_before_minutes) || 0,
        buffer_after_minutes: Number(form.buffer_after_minutes) || 0,
        processing_offset_minutes: form.hasProcessing ? Number(form.processing_offset_minutes) : null,
        processing_minutes: form.hasProcessing ? Number(form.processing_minutes) : 0,
        online_booking: form.online_booking, active: form.active,
      }
      if (row.name.length < 2) throw new Error('Informe o nome do serviço.')
      if (!(row.duration_minutes >= 5)) throw new Error('Informe a duração (em minutos).')
      if (form.hasProcessing && !(row.processing_offset_minutes! > 0 && row.processing_minutes > 0 && row.processing_offset_minutes! + row.processing_minutes < row.duration_minutes))
        throw new Error('A pausa precisa começar depois do início e terminar antes do fim do serviço.')
      let id = form.id
      if (id) {
        const { error } = await supabase.from('services').update(row).eq('id', id)
        if (error) throw error
      } else {
        const { data, error } = await supabase.from('services').insert({ ...row, sort_order: svcs.length }).select('id').single()
        if (error) throw error
        id = (data as { id: string }).id
      }
      const before = links.filter((l) => l.service_id === id).map((l) => l.professional_id)
      const add = form.pros.filter((p) => !before.includes(p))
      const del = before.filter((p) => !form.pros.includes(p))
      if (del.length) { const { error } = await supabase.from('service_professionals').delete().eq('service_id', id!).in('professional_id', del); if (error) throw error }
      if (add.length) { const { error } = await supabase.from('service_professionals').insert(add.map((p) => ({ organization_id: orgId, service_id: id, professional_id: p }))); if (error) throw error }
      setForm(null); reload()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const byCat = [...cats.map((c) => ({ id: c.id as string | null, name: c.name })), { id: null, name: 'Sem categoria' }]
  const set = (p: Partial<Form>) => setForm((f) => f && { ...f, ...p })

  return (
    <div className="stack">
      <div className="row wrap"><h1>Serviços</h1><button className="btn accent" onClick={() => edit()}>Novo serviço</button></div>
      {!form && <Err e={err} />}

      <div className="card stack tight">
        <h2>Categorias</h2>
        <div className="chips" style={{ flexWrap: 'wrap' }}>
          {cats.map((c) => <button key={c.id} className={'chip' + (c.active ? '' : ' off')} title={c.active ? 'Desativar' : 'Ativar'} onClick={() => toggleCat(c.id, !c.active)} style={c.active ? undefined : { opacity: .5 }}>{c.name}</button>)}
        </div>
        <div className="row">
          <input placeholder="Nova categoria" value={catName} onChange={(e) => setCatName(e.target.value)} maxLength={60} />
          <button className="btn" disabled={catName.trim().length < 2} onClick={() => addCat(catName)}>Adicionar</button>
        </div>
        {SUGGESTED_CATEGORIES.some((n) => !cats.some((c) => c.name.toLowerCase() === n.toLowerCase())) && (
          <div className="stack tight">
            <p className="small muted">Sugestões:</p>
            <div className="chips" style={{ flexWrap: 'wrap' }}>
              {SUGGESTED_CATEGORIES.filter((n) => !cats.some((c) => c.name.toLowerCase() === n.toLowerCase())).map((n) => <button key={n} className="chip" onClick={() => addCat(n)}>+ {n}</button>)}
            </div>
          </div>
        )}
        <p className="small muted">Toque numa categoria para ativar ou desativar.</p>
      </div>

      {svcs.length === 0 ? <p className="muted">Nenhum serviço cadastrado ainda.</p> : byCat.map((c) => {
        const list = svcs.filter((s) => (s.category_id ?? null) === c.id)
        if (!list.length) return null
        return (
          <div key={c.id ?? 'none'} className="stack tight">
            <h2>{c.name}</h2>
            {list.map((s) => (
              <button key={s.id} className={'card pick row' + (s.active ? '' : ' off')} onClick={() => edit(s)}>
                <div>
                  <h3>{s.name}</h3>
                  <p className="small muted">{dur(s.duration_minutes)}{s.processing_minutes > 0 ? ` · pausa de ${s.processing_minutes} min` : ''}{!s.online_booking ? ' · só pelo salão' : ''}{!s.active ? ' · inativo' : ''}</p>
                </div>
                <span className="price">{brl(Number(s.price))}</span>
              </button>
            ))}
          </div>
        )
      })}

      {form && (
        <Modal title={form.id ? 'Editar serviço' : 'Novo serviço'} onClose={() => setForm(null)}>
          <label>Nome<input value={form.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} /></label>
          <label>Descrição<textarea value={form.description ?? ''} maxLength={300} onChange={(e) => set({ description: e.target.value })} /></label>
          <label>Categoria
            <select value={form.category_id ?? ''} onChange={(e) => set({ category_id: e.target.value || null })}>
              <option value="">Sem categoria</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <div className="grid2">
            <label>Preço (R$)<input type="number" min={0} step="0.01" value={form.price} onChange={(e) => set({ price: Number(e.target.value) })} /></label>
            <label>Duração (min)<input type="number" min={5} step={5} value={form.duration_minutes} onChange={(e) => set({ duration_minutes: Number(e.target.value) })} /></label>
            <label>Preparo antes (min)<input type="number" min={0} max={120} step={5} value={form.buffer_before_minutes} onChange={(e) => set({ buffer_before_minutes: Number(e.target.value) })} /></label>
            <label>Intervalo depois (min)<input type="number" min={0} max={120} step={5} value={form.buffer_after_minutes} onChange={(e) => set({ buffer_after_minutes: Number(e.target.value) })} /></label>
          </div>
          <label className="inline"><input type="checkbox" checked={form.hasProcessing} onChange={(e) => set({ hasProcessing: e.target.checked, processing_offset_minutes: e.target.checked ? 30 : null, processing_minutes: e.target.checked ? 30 : 0 })} />Tem pausa no meio (ex.: tempo de ação da coloração), com a profissional livre</label>
          {form.hasProcessing && (
            <div className="grid2">
              <label>Pausa começa após (min)<input type="number" min={5} step={5} value={form.processing_offset_minutes ?? 0} onChange={(e) => set({ processing_offset_minutes: Number(e.target.value) })} /></label>
              <label>Pausa dura (min)<input type="number" min={5} step={5} value={form.processing_minutes} onChange={(e) => set({ processing_minutes: Number(e.target.value) })} /></label>
            </div>
          )}
          <h3>Quem faz este serviço</h3>
          <p className="small muted">Sem ninguém marcado, qualquer profissional pode fazer.</p>
          {pros.filter((p) => p.active).map((p) => (
            <label key={p.id} className="inline"><input type="checkbox" checked={form.pros.includes(p.id)} onChange={(e) => set({ pros: e.target.checked ? [...form.pros, p.id] : form.pros.filter((x) => x !== p.id) })} />{p.display_name}</label>
          ))}
          <label className="inline"><input type="checkbox" checked={form.online_booking} onChange={(e) => set({ online_booking: e.target.checked })} />Cliente pode agendar online</label>
          <label className="inline"><input type="checkbox" checked={form.active} onChange={(e) => set({ active: e.target.checked })} />Serviço ativo</label>
          <Err e={err} />
          <button className="btn primary block" disabled={busy} onClick={save}>{busy ? 'Salvando…' : 'Salvar serviço'}</button>
        </Modal>
      )}
    </div>
  )
}
