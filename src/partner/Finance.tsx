import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../lib/supabase'

type Overview = {
  organization_id: string; organization_name: string; owner_email: string | null; organization_status: string
  plan_code: string | null; price_cents: number | null; plan_status: string | null; current_period_end: string | null
  days_left: number | null; access_active: boolean; open_request: boolean
  last_paid_at: string | null; last_amount_cents: number | null; total_paid_cents: number; payments_count: number
  account_kind?: string; tier_code?: string | null; tier_name?: string | null; team_size?: number | null
}
type Payment = {
  id: string; organization_id: string; organization_name: string; owner_email: string | null; plan_code: string | null
  amount_cents: number; method: string; paid_at: string; days: number; period_end: string; note: string | null
  created_at: string; voided_at: string | null
}
type Plan = { code: string; name: string; price_cents: number | null; tier?: boolean }

const METHODS: Record<string, string> = { pix: 'Pix', dinheiro: 'Dinheiro', cartao: 'Cartão', transferencia: 'Transferência', boleto: 'Boleto', outro: 'Outro' }
const brl = (c: number | null | undefined) => (c == null ? '—' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const toCents = (s: string) => {
  const n = Number(s.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null
}
const centsToInput = (c: number | null) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','))
const dateBR = (d: string | null) => (d ? new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('pt-BR') : '—')
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const planName = (c: string | null) => (c === 'white_label' ? 'White Label' : 'Padrão')

export default function Finance() {
  const [orgs, setOrgs] = useState<Overview[] | null>(null)
  const [pays, setPays] = useState<Payment[]>([])
  const [plans, setPlans] = useState<Plan[]>([])
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [filterOrg, setFilterOrg] = useState('')
  const [form, setForm] = useState<{ org: string; amount: string; method: string; paid_at: string; days: string; note: string } | null>(null)
  const [prices, setPrices] = useState<Record<string, string>>({})

  const load = async () => {
    let [o, p, pl, tiers] = await Promise.all([
      supabase.rpc('admin_finance_overview_v2'),
      supabase.rpc('admin_list_payments_v1'),
      supabase.from('plans').select('code,name,price_cents').eq('code', 'white_label'),
      supabase.from('price_tiers').select('code,name,price_cents').order('sort_order'),
    ])
    if (o.error && /admin_finance_overview_v2|schema cache/i.test(o.error.message)) o = await supabase.rpc('admin_finance_overview_v1')
    const err = o.error || p.error || pl.error
    if (err) setError(errorMessage(err))
    setOrgs((o.data ?? []) as Overview[])
    setPays((p.data ?? []) as Payment[])
    const plansData = [...((tiers.data ?? []) as Plan[]).map((t) => ({ ...t, tier: true })), ...((pl.data ?? []) as Plan[]).map((x) => ({ ...x, name: 'White Label · sem limite' }))]
    setPlans(plansData)
    setPrices(Object.fromEntries(plansData.map((x) => [x.code, centsToInput(x.price_cents)])))
  }
  useEffect(() => { load() }, [])

  function openForm(org?: Overview) {
    setOk(null); setError(null)
    setForm({ org: org?.organization_id ?? '', amount: centsToInput(org?.price_cents ?? null), method: 'pix', paid_at: today(), days: '30', note: '' })
  }

  async function savePayment(e: React.FormEvent) {
    e.preventDefault()
    if (!form) return
    const cents = toCents(form.amount)
    if (!form.org) return setError('Escolha a barbearia.')
    if (cents == null) return setError('Informe o valor pago.')
    setBusy(true); setError(null)
    const { data, error } = await supabase.rpc('admin_record_payment_v1', {
      p_organization_id: form.org, p_amount_cents: cents, p_method: form.method,
      p_paid_at: form.paid_at || null, p_days: Number(form.days) || 30, p_note: form.note || null,
    })
    setBusy(false)
    if (error) return setError(errorMessage(error))
    const name = orgs?.find((o) => o.organization_id === form.org)?.organization_name
    setOk(`Pagamento de ${brl(cents)} registrado para ${name}. Acesso liberado até ${dateBR((data as { period_end: string }).period_end)}.`)
    setForm(null)
    load()
  }

  async function voidPayment(p: Payment) {
    if (!confirm(`Estornar o pagamento de ${brl(p.amount_cents)} de ${p.organization_name}? Ele sai dos totais. O vencimento não muda.`)) return
    const { error } = await supabase.rpc('admin_void_payment_v1', { p_payment_id: p.id })
    if (error) setError(errorMessage(error)); else load()
  }

  async function savePrice(pl: Plan) {
    const v = prices[pl.code]?.trim()
    const cents = v ? toCents(v) : null
    if ((v && cents == null) || (pl.tier && cents == null)) return setError('Preço inválido.')
    const { error } = pl.tier
      ? await supabase.rpc('admin_set_price_tier_v1', { p_code: pl.code, p_price_cents: cents })
      : await supabase.rpc('admin_set_plan_price_v1', { p_plan_code: pl.code, p_price_cents: cents })
    if (error) setError(errorMessage(error)); else { setOk('Preço salvo.'); load() }
  }

  function exportCsv() {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const head = ['Data do pagamento', 'Barbearia', 'E-mail do dono', 'Plano', 'Valor', 'Forma', 'Dias', 'Acesso até', 'Observação', 'Estornado']
    const lines = shownPays.map((p) => [dateBR(p.paid_at), p.organization_name, p.owner_email, planName(p.plan_code), (p.amount_cents / 100).toFixed(2).replace('.', ','),
      METHODS[p.method] ?? p.method, p.days, dateBR(p.period_end), p.note, p.voided_at ? 'sim' : ''].map(esc).join(';'))
    const blob = new Blob(['\ufeff' + [head.map(esc).join(';'), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `financeiro-bls-${today()}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const valid = pays.filter((p) => !p.voided_at)
  const month = today().slice(0, 7)
  const prev = (() => { const d = new Date(month + '-15'); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7) })()
  const sum = (list: Payment[]) => list.reduce((s, p) => s + p.amount_cents, 0)
  const thisMonth = sum(valid.filter((p) => p.paid_at.startsWith(month)))
  const lastMonth = sum(valid.filter((p) => p.paid_at.startsWith(prev)))
  const active = (orgs ?? []).filter((o) => o.organization_status === 'active' && o.plan_code)
  const due = active.filter((o) => o.days_left !== null && o.days_left <= 5)
  const dueValue = due.reduce((s, o) => s + (o.price_cents ?? 0), 0)
  const shownPays = filterOrg ? pays.filter((p) => p.organization_id === filterOrg) : pays

  const status = (o: Overview): [string, string] => {
    if (o.organization_status !== 'active') return ['rejected', 'Suspensa']
    if (o.days_left === null) return ['approved', 'Sem vencimento']
    if (!o.access_active) return ['rejected', `Em atraso há ${Math.abs(o.days_left)} dia(s)`]
    if (o.days_left <= 5) return ['pending', `Vence em ${o.days_left} dia(s)`]
    return ['approved', 'Em dia']
  }

  return (
    <div className="stack">
      <div className="row">
        <h1>Financeiro</h1>
        <button className="btn small primary" onClick={() => openForm()}>Registrar pagamento</button>
      </div>
      {error && <p className="alert">{error}</p>}
      {ok && <p className="card small">{ok}</p>}

      <div className="stats">
        <div className="card stat"><b>{brl(thisMonth)}</b><span className="muted small">recebido este mês</span></div>
        <div className="card stat"><b>{brl(lastMonth)}</b><span className="muted small">mês passado</span></div>
        <div className="card stat"><b>{brl(sum(valid))}</b><span className="muted small">total recebido</span></div>
        <div className="card stat"><b>{brl(dueValue)}</b><span className="muted small">a receber ({due.length} vencendo ou em atraso)</span></div>
      </div>

      {form && (
        <form className="card stack pay-form" onSubmit={savePayment}>
          <strong>Registrar pagamento da mensalidade</strong>
          <label>Barbearia
            <select value={form.org} onChange={(e) => {
              const o = orgs?.find((x) => x.organization_id === e.target.value)
              setForm({ ...form, org: e.target.value, amount: form.amount || centsToInput(o?.price_cents ?? null) })
            }}>
              <option value="">Escolha…</option>
              {(orgs ?? []).filter((o) => o.plan_code).map((o) => <option key={o.organization_id} value={o.organization_id}>{o.organization_name}</option>)}
            </select>
          </label>
          <div className="grid2">
            <label>Valor (R$)<input inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="0,00" /></label>
            <label>Forma
              <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label>Data do pagamento<input type="date" value={form.paid_at} onChange={(e) => setForm({ ...form, paid_at: e.target.value })} /></label>
            <label>Libera quantos dias<input type="number" min={1} max={366} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></label>
          </div>
          <label>Observação<input maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Opcional" /></label>
          <p className="muted small">Ao salvar, o acesso da barbearia é renovado: os dias são somados ao que ainda resta.</p>
          <div className="actions">
            <button className="btn primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar pagamento'}</button>
            <button type="button" className="btn ghost" onClick={() => setForm(null)}>Cancelar</button>
          </div>
        </form>
      )}

      <section className="stack tight">
        <h2>Mensalidades por cadastro</h2>
        {orgs === null && <div className="card skeleton" />}
        {orgs && active.length === 0 && <p className="muted small">Nenhuma barbearia com plano.</p>}
        <div className="list">
          {(orgs ?? []).filter((o) => o.plan_code).map((o) => {
            const [cls, text] = status(o)
            return (
              <div key={o.organization_id} className={'card stack tight' + (o.organization_status !== 'active' ? ' off' : '')}>
                <div className="row"><strong>{o.organization_name}</strong><span className={'badge ' + cls}>{text}</span></div>
                <div className="muted small">
                  {o.owner_email}<br />
                  {o.tier_name ?? `Plano ${planName(o.plan_code)}`}{o.team_size ? ` · ${o.team_size} barbeiro(s) na equipe` : ''}{o.plan_status === 'trial' ? ' · teste grátis' : ''}<br />
                  {brl(o.price_cents)}/mês · vencimento {dateBR(o.current_period_end)}<br />
                  Último pagamento: {o.last_paid_at ? `${brl(o.last_amount_cents)} em ${dateBR(o.last_paid_at)}` : 'nenhum'} · total pago {brl(o.total_paid_cents)} ({o.payments_count})
                  {o.open_request && <><br /><b>Pediu renovação</b></>}
                </div>
                <div className="actions">
                  <button className="btn small primary" onClick={() => openForm(o)}>Registrar pagamento</button>
                  {o.payments_count > 0 && <button className="btn small ghost" onClick={() => setFilterOrg(o.organization_id)}>Ver histórico</button>}
                </div>
              </div>
            )
          })}
        </div>
      </section>

      <section className="stack tight">
        <div className="row">
          <h2>Histórico de pagamentos</h2>
          <button className="btn small ghost" disabled={!shownPays.length} onClick={exportCsv}>Exportar planilha</button>
        </div>
        <select value={filterOrg} onChange={(e) => setFilterOrg(e.target.value)}>
          <option value="">Todas as barbearias</option>
          {(orgs ?? []).filter((o) => o.payments_count > 0).map((o) => <option key={o.organization_id} value={o.organization_id}>{o.organization_name}</option>)}
        </select>
        {shownPays.length === 0 && <p className="muted small">Nenhum pagamento registrado ainda.</p>}
        <div className="list">
          {shownPays.map((p) => (
            <div key={p.id} className="card stack tight">
              <div className={'row' + (p.voided_at ? ' void' : '')}>
                <strong>{brl(p.amount_cents)} · {p.organization_name}</strong>
                <span className="badge">{METHODS[p.method] ?? p.method}</span>
              </div>
              <div className="muted small">
                Pago em {dateBR(p.paid_at)} · {p.days} dias · acesso até {dateBR(p.period_end)}
                {p.note && <><br />{p.note}</>}
                {p.voided_at && <><br /><b>Estornado em {dateBR(p.voided_at)}</b></>}
              </div>
              {!p.voided_at && <div className="actions"><button className="btn small ghost" onClick={() => voidPayment(p)}>Estornar</button></div>}
            </div>
          ))}
        </div>
      </section>

      <section className="stack tight">
        <h2>Tabela de preços</h2>
        <div className="card stack tight">
          {plans.map((pl) => (
            <div key={pl.code} className="row">
              <label style={{ flex: 1 }}>{pl.name} (R$/mês)
                <input inputMode="decimal" value={prices[pl.code] ?? ''} onChange={(e) => setPrices({ ...prices, [pl.code]: e.target.value })} placeholder="0,00" />
              </label>
              <button className="btn small" onClick={() => savePrice(pl)}>Salvar</button>
            </div>
          ))}
          <p className="muted small">O preço de cada barbearia é calculado sozinho pelo tipo de conta e pelo tamanho da equipe, e já vem preenchido quando você registra um pagamento.</p>
        </div>
      </section>
    </div>
  )
}
