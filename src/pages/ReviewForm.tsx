import { useState } from 'react'
import Modal from './admin/Modal'
import { fmtDateTime } from '../lib/format'
import { errorMessage } from '../lib/supabase'
import { submitReview, type MyReview } from '../lib/reviews'

const LABELS = ['Ruim', 'Regular', 'Bom', 'Muito bom', 'Excelente']

/** Janela para o cliente avaliar o atendimento depois da comanda finalizada. */
export default function ReviewForm({ visit, onClose, onLater }: { visit: MyReview; onClose: () => void; onLater?: () => void }) {
  const [rating, setRating] = useState(visit.rating ?? 0)
  const [comment, setComment] = useState(visit.comment ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const close = sent ? onClose : onLater ?? onClose

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    const err = await submitReview(visit, rating, comment)
    setBusy(false)
    if (err) setError(errorMessage(err)); else setSent(true)
  }

  if (sent) return (
    <Modal title="Obrigado!" onClose={close}>
      <p>Sua avaliação foi enviada e aparece na vitrine de {visit.professional_name}.</p>
      <button className="btn primary" onClick={close}>Fechar</button>
    </Modal>
  )
  return (
    <Modal title="Como foi o atendimento?" onClose={close}>
      <form className="stack" onSubmit={submit}>
        <div>
          <strong>{visit.service_name ?? 'Atendimento'} com {visit.professional_name}</strong>
          <div className="muted small">{visit.organization_name} · {fmtDateTime(visit.starts_at)}</div>
        </div>
        <div>
          <div className="stars-input" role="radiogroup" aria-label="Nota de 1 a 5 estrelas">
            {LABELS.map((l, i) => (
              <label key={l} className={i < rating ? 'on' : ''}>
                <input type="radio" name="nota" value={i + 1} checked={rating === i + 1} onChange={() => setRating(i + 1)} aria-label={`${i + 1} de 5: ${l}`} />
                <span aria-hidden="true">★</span>
              </label>
            ))}
          </div>
          <p className="stars-label muted small">{rating ? LABELS[rating - 1] : 'Toque nas estrelas para dar a nota'}</p>
        </div>
        <label>Comentário (opcional)
          <textarea rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Conte como ficou o serviço" />
        </label>
        <p className="muted small">Seu primeiro nome, a nota e o comentário ficam visíveis na vitrine do barbeiro.</p>
        {error && <p className="alert">{error}</p>}
        <button className="btn primary" disabled={busy || !rating}>{busy ? 'Enviando…' : visit.rating ? 'Salvar avaliação' : 'Enviar avaliação'}</button>
        {onLater && <button type="button" className="btn ghost" onClick={onLater}>Agora não</button>}
      </form>
    </Modal>
  )
}
