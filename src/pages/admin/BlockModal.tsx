import { useState } from 'react'
import { fmtDateTime, fmtTime, localDateOf, spToIso } from '../../lib/format'
import { errorMessage, supabase } from '../../lib/supabase'
import Modal from './Modal'

export type Block = { id: string; starts_at: string; ends_at: string; professional_id: string | null; reason: string | null }

type Props = {
  block: Block
  title: string
  /** Horário tocado dentro do bloqueio. */
  time: string
  /** O bloqueio sem profissional vale para a equipe toda; avisa quando há mais de um. */
  shared: boolean
  onFit?: () => void
  onClose: () => void
  onSaved: () => void
}

/** Toque no bloqueio da agenda: desbloquear, editar o horário ou lançar um encaixe (o bloqueio continua). */
export default function BlockModal({ block, title, time, shared, onFit, onClose, onSaved }: Props) {
  const ini = { date: localDateOf(block.starts_at), time: fmtTime(block.starts_at) }
  const fim = { date: localDateOf(block.ends_at), time: fmtTime(block.ends_at) }
  const variosDias = ini.date !== fim.date
  const [f, setF] = useState<{ d1: string; t1: string; d2: string; t2: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mudar = (p: Partial<NonNullable<typeof f>>) => { setF((x) => x && { ...x, ...p }); setError(null) }

  async function run(q: PromiseLike<{ data: unknown[] | null; error: unknown }>) {
    setBusy(true); setError(null)
    const { data, error } = await q
    setBusy(false)
    if (error) return setError(errorMessage(error))
    // Sem permissão, o banco não dá erro: só não muda nenhuma linha.
    if (!data?.length) return setError('Este bloqueio não pôde ser alterado. Atualize a agenda e tente de novo.')
    onSaved()
  }

  function save(e: React.FormEvent) {
    e.preventDefault()
    if (!f) return
    const starts_at = spToIso(f.d1, f.t1)
    const ends_at = spToIso(variosDias ? f.d2 : f.d1, f.t2 === '23:59' ? '23:59:59' : f.t2)
    if (new Date(ends_at) <= new Date(starts_at)) return setError('O fim precisa ser depois do início.')
    run(supabase.from('blocked_dates').update({ starts_at, ends_at }).eq('id', block.id).select('id'))
  }

  return (
    <Modal title={title} onClose={onClose}>
      {(block.reason || variosDias || shared) && (
        <div className="muted small">
          {block.reason && <div>Motivo: {block.reason}</div>}
          {variosDias && <div>Este bloqueio vai de {fmtDateTime(block.starts_at)} até {fmtDateTime(block.ends_at)}. Desbloquear libera todo esse período.</div>}
          {shared && <div>Vale para todos os profissionais.</div>}
        </div>
      )}
      {error && <p className="alert">{error}</p>}
      {f ? (
        <form className="stack tight" onSubmit={save}>
          {variosDias && (
            <div className="grid2">
              <label>Dia de início<input type="date" required value={f.d1} onChange={(e) => mudar({ d1: e.target.value })} /></label>
              <label>Dia do fim<input type="date" required min={f.d1} value={f.d2} onChange={(e) => mudar({ d2: e.target.value })} /></label>
            </div>
          )}
          <div className="grid2">
            <label>Hora de início<input type="time" required value={f.t1} onChange={(e) => mudar({ t1: e.target.value })} /></label>
            <label>Hora do fim<input type="time" required value={f.t2} onChange={(e) => mudar({ t2: e.target.value })} /></label>
          </div>
          <div className="actions">
            <button className="btn small primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>
            <button type="button" className="btn small ghost" onClick={() => { setF(null); setError(null) }}>Voltar</button>
          </div>
        </form>
      ) : (
        <div className="actions">
          <button className="btn small primary" disabled={busy} onClick={() => run(supabase.from('blocked_dates').delete().eq('id', block.id).select('id'))}>{busy ? 'Desbloqueando…' : 'Desbloquear'}</button>
          <button className="btn small" disabled={busy} onClick={() => setF({ d1: ini.date, t1: ini.time, d2: fim.date, t2: fim.time })}>Editar bloqueio</button>
          {onFit && <button className="btn small encaixe" disabled={busy} onClick={onFit}>Encaixe às {time}</button>}
        </div>
      )}
    </Modal>
  )
}
