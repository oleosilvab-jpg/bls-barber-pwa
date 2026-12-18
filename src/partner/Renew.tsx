import { useEffect, useState } from 'react'
import type { MySubscription } from '../lib/subscription'
import { errorMessage, supabase } from '../lib/supabase'

/** Tela de acesso vencido: o dono pede a renovação e a equipe BLS libera mais 30 dias. */
export default function Renew({ org, sub, isManager, onSent }: { org: string; sub: MySubscription; isManager: boolean; onSent: () => void }) {
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [price, setPrice] = useState<{ tier_name: string; price_cents: number } | null>(null)
  useEffect(() => {
    if (!isManager) return
    supabase.rpc('get_my_price_v1', { p_organization_id: org }).then(({ data }) => setPrice(((data ?? []) as { tier_name: string; price_cents: number }[])[0] ?? null))
  }, [org, isManager])

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('request_access_renewal_v1', { p_organization_id: org, p_message: msg.trim() || null })
    setBusy(false)
    if (error) setError(errorMessage(error)); else onSent()
  }

  const ended = sub.current_period_end ? new Date(sub.current_period_end).toLocaleDateString('pt-BR') : null
  return (
    <div className="stack">
      <h1>Seu acesso venceu</h1>
      <p className="muted">
        {sub.status === 'trial' ? 'O período de teste' : 'A mensalidade'} do BLS Barber Pro {ended ? `venceu em ${ended}` : 'não está ativa'}.
        Para voltar a usar agenda, serviços e horários, renove o acesso com a equipe BLS.
      </p>
      {price && (
        <div className="card">
          <span className="muted small">Seu plano</span><br />
          <strong>{price.tier_name}</strong> · {(price.price_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/mês
        </div>
      )}
      {!isManager && <p className="note">Peça ao dono da barbearia para renovar o acesso.</p>}
      {isManager && (sub.pending_request
        ? <p className="note">Pedido de renovação enviado. A equipe BLS libera seu acesso assim que confirmar o pagamento.</p>
        : (
          <form className="card stack" onSubmit={send}>
            <label>Mensagem para a equipe BLS (opcional)
              <textarea maxLength={500} rows={3} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Ex.: já fiz o Pix da mensalidade" />
            </label>
            {error && <p className="alert">{error}</p>}
            <button className="btn primary" disabled={busy}>Pedir renovação do acesso</button>
          </form>
        ))}
    </div>
  )
}
