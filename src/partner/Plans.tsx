import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

type Tier = { code: string; price_cents: number }
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// Valores de referência (os do banco têm prioridade).
const FALLBACK: Record<string, number> = { individual: 4990, equipe_5: 9990, equipe_mais: 19990, white_label: 29990 }

const CARDS = [
  { code: 'individual', title: 'Individual', tag: 'BLS Barber Pro ou Exclusive', items: ['1 profissional', 'Agenda e página de agendamento', 'Despesas, horários e clientes', 'A domicílio: apareça na sua região'] },
  { code: 'equipe_5', title: 'Equipe', tag: 'Gestor + até 5 profissionais', items: ['Convite de barbeiros por link', 'Comissões e vendas por barbeiro', 'Dashboard da equipe', 'Permissões para cada barbeiro'], best: true },
  { code: 'equipe_mais', title: 'Equipe Plus', tag: 'Gestor + acima de 5 profissionais', items: ['Tudo do plano Equipe', 'Profissionais sem limite de quantidade', 'Ideal para redes e unidades grandes'] },
  { code: 'white_label', title: 'White Label', tag: 'Sua marca, sem limite de profissionais', items: ['Seu nome, logotipo e cores', 'Endereço próprio (domínio)', 'Tudo do plano Equipe Plus'] },
]

/** Vitrine dos planos na tela inicial do app Pro (antes do cadastro). */
export default function Plans({ only }: { only?: string[] } = {}) {
  const [prices, setPrices] = useState<Record<string, number>>(FALLBACK)
  useEffect(() => {
    Promise.all([
      supabase.from('price_tiers').select('code, price_cents'),
      supabase.from('plans').select('code, price_cents').eq('code', 'white_label'),
    ]).then(([t, p]) => {
      const next = { ...FALLBACK }
      for (const r of [...((t.data ?? []) as Tier[]), ...((p.data ?? []) as Tier[])]) if (r.price_cents != null) next[r.code] = r.price_cents
      setPrices(next)
    })
  }, [])

  return (
    <section className="plans stack">
      <div>
        <p className="eyebrow">{only ? 'Plano' : 'Planos BLS Barber Pro'}</p>
        <h2>Comece com 30 dias grátis</h2>
        <p className="muted small">Depois, uma mensalidade simples. Sem taxa por agendamento.</p>
      </div>
      <div className="plan-grid">
        {CARDS.filter((c) => !only || only.includes(c.code)).map((c) => (
          <article key={c.code} className={'plan-card' + (c.best ? ' best' : '')}>
            {c.best && <span className="plan-badge">Mais escolhido</span>}
            <h3>{c.title}</h3>
            <p className="plan-tag">{c.tag}</p>
            <p className="plan-price"><b>{brl(prices[c.code])}</b><span>/mês</span></p>
            <ul>{c.items.map((i) => <li key={i}>{i}</li>)}</ul>
          </article>
        ))}
      </div>
    </section>
  )
}
