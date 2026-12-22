import { getEstado } from './store.ts'
import { useEffect, useRef, type ReactNode } from 'react'
import type { SyncStatus } from './types.ts'

const fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const money = (v: number) => fmt.format(v || 0)
export const pct = (v: number | null) => (v == null ? '–' : `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`)
export const br = (iso: string | null | undefined) => (iso ? iso.split('-').reverse().join('/') : '–')
export const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
export const diaSemana = (iso: string) => WD[new Date(iso + 'T12:00:00Z').getUTCDay()]
export const somaDias = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const hh = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`
export const minutos = (t: string) => { const [a, b] = t.split(':').map(Number); return a * 60 + b }

export function Metrics({ items }: { items: [string, number | string][] }) {
  return (
    <div className="g-metrics">
      {items.map(([l, v]) => (
        <div key={l}><small>{l}</small><strong className="g-money">{typeof v === 'number' ? money(v) : v}</strong></div>
      ))}
    </div>
  )
}

export function DateBar({ day, setDay, hoje }: { day: string; setDay: (s: string) => void; hoje: string }) {
  return (
    <div className="g-days">
      <button aria-label="Dia anterior" onClick={() => setDay(somaDias(day, -1))}>‹</button>
      <span className="g-date g-primary">
        <span aria-hidden="true">{br(day)} ▾</span>
        <input type="date" aria-label="Data" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
      </span>
      <button aria-label="Próximo dia" onClick={() => setDay(somaDias(day, 1))}>›</button>
      <button onClick={() => setDay(hoje)}>Hoje</button>
    </div>
  )
}

export function Modal({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog ref={ref} className="g-dialog" aria-label={title} onClose={(e) => { if (e.target === e.currentTarget) onClose() /* fechar uma janela de dentro não fecha esta */ }}>
      <div className="g-modal-head"><h3>{title}</h3><button aria-label="Fechar janela" onClick={onClose}>Fechar</button></div>
      {open && children}
    </dialog>
  )
}

const SYNC_LABEL: Record<SyncStatus, string> = { pendente: 'Pendente', sincronizado: 'Sincronizado', erro: 'Erro' }
export function SyncBadge({ s, erro }: { s: SyncStatus; erro?: string }) {
  if (getEstado().producao) return null // status do Google Sheets aparece quando a planilha for conectada
  return <span className={`g-sync g-sync-${s}`} title={erro ?? `Google Sheets: ${SYNC_LABEL[s]}`}>{SYNC_LABEL[s]}</span>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="g-label">{label}{children}</label>
}

/** Campo de data que mostra DD/MM/AAAA e abre o seletor nativo. */
export function DateField({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <label className="g-label">{label}
      <span className="g-pick"><span aria-hidden="true">{value ? br(value) : 'Selecionar'}</span>
        <input type="date" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      </span>
    </label>
  )
}

export const options = (arr: { v: string; l: string }[], vazio?: string) => (
  <>{vazio != null && <option value="">{vazio}</option>}{arr.map((x) => <option key={x.v} value={x.v}>{x.l}</option>)}</>
)
