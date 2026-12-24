import { useEffect, useState } from 'react'
import { Link, NavLink, Route, Routes } from 'react-router-dom'
import { errorMessage, supabase } from '../../lib/supabase'
import { Ico, ICO } from '../../lib/icones'
import Professionals from '../Professionals'
import OrgActions from './OrgActions'
import SheetButtons from './SheetButtons'
import Aulas from './Aulas'
import { dateBR, daysLeft, orgLabel, useAdmOrgs, useOrgActions, type AdmOrg } from './orgs'

/** Gestão e controle das barbearias: aprovações, inadimplentes, profissionais e relatórios. */
export default function Gestao({ base }: { base: string }) {
  const g = base + '/gestao'
  return (
    <div className="stack">
      <nav className="subtabs">
        <NavLink to={g} end><Ico i={ICO.aprovacoes} />Aprovações</NavLink>
        <NavLink to={g + '/inadimplentes'}><Ico i={ICO.inadimplentes} />Inadimplentes</NavLink>
        <NavLink to={g + '/profissionais'}><Ico i={ICO.profissionais} />Profissionais</NavLink>
        <NavLink to={g + '/relatorios'}><Ico i={ICO.relatorios} />Relatórios</NavLink>
        <NavLink to={g + '/videoaulas'}><Ico i={ICO.videoaulas} />Videoaulas</NavLink>
      </nav>
      <Routes>
        <Route index element={<Approvals base={base} />} />
        <Route path="inadimplentes" element={<Overdue base={base} />} />
        <Route path="profissionais" element={<Professionals />} />
        <Route path="relatorios" element={<Reports />} />
        <Route path="videoaulas" element={<Aulas />} />
      </Routes>
    </div>
  )
}

function OrgCard({ r, base, a, extra }: { r: AdmOrg; base: string; a: ReturnType<typeof useOrgActions>; extra?: React.ReactNode }) {
  const [cls, text] = orgLabel(r)
  return (
    <div className={'card stack tight' + (r.status !== 'active' ? ' off' : '')}>
      <div className="row"><Link to={`${base}/b/${r.id}`}><strong>{r.name}</strong></Link><span className={'badge ' + cls}>{text}</span></div>
      <div className="muted small">
        {r.organization_type === 'solo' ? 'A domicílio' : 'Barbearia'} · {[r.region, r.city].filter(Boolean).join(', ') || 'sem cidade'}<br />
        {r.owner_email} · desde {dateBR(r.created_at)}<br />
        {r.services_count} serviço(s) · {r.hours_count} dia(s) de atendimento
        {extra}
      </div>
      <OrgActions r={r} a={a} />
    </div>
  )
}

function Approvals({ base }: { base: string }) {
  const { rows, error, reload } = useAdmOrgs()
  const a = useOrgActions(reload)
  const requests = rows?.filter((r) => r.request_at) ?? []
  const pending = rows?.filter((r) => r.approval_status === 'pending' && r.status === 'active') ?? []
  const closed = rows?.filter((r) => r.status !== 'active' || r.approval_status === 'rejected') ?? []
  return (
    <div className="stack">
      {(error || a.error) && <p className="alert">{error || a.error}</p>}
      {rows === null && <div className="card skeleton" />}
      <section className="stack tight">
        <h2>Aguardando aprovação {pending.length > 0 && <span className="count">{pending.length}</span>}</h2>
        {rows && pending.length === 0 && <p className="muted small">Nenhum cadastro novo.</p>}
        <div className="list">{pending.map((r) => <OrgCard key={r.id} r={r} base={base} a={a} />)}</div>
      </section>
      <section className="stack tight">
        <h2>Pedidos de renovação {requests.length > 0 && <span className="count">{requests.length}</span>}</h2>
        {rows && requests.length === 0 && <p className="muted small">Nenhum pedido aberto.</p>}
        <div className="list">{requests.map((r) => <OrgCard key={r.id} r={r} base={base} a={a} extra={<><br /><b>Pediu renovação</b>{r.request_message ? `: “${r.request_message}”` : ''}</>} />)}</div>
      </section>
      {closed.length > 0 && (
        <section className="stack tight">
          <h2>Recusadas e suspensas</h2>
          <div className="list">{closed.map((r) => <OrgCard key={r.id} r={r} base={base} a={a} />)}</div>
        </section>
      )}
    </div>
  )
}

function Overdue({ base }: { base: string }) {
  const { rows, error, reload } = useAdmOrgs()
  const a = useOrgActions(reload)
  const withPlan = (rows ?? []).filter((r) => r.plan_code && r.status === 'active')
  const late = withPlan.filter((r) => r.access_active === false)
  const soon = withPlan.filter((r) => r.access_active !== false && (daysLeft(r.current_period_end) ?? 99) <= 5)
  const line = (r: AdmOrg) => {
    const d = daysLeft(r.current_period_end)
    return <><br />Vencimento {dateBR(r.current_period_end)}{d !== null ? (d < 0 ? ` · em atraso há ${-d} dia(s)` : ` · faltam ${d} dia(s)`) : ''}</>
  }
  return (
    <div className="stack">
      {(error || a.error) && <p className="alert">{error || a.error}</p>}
      <div className="stats">
        <div className="card stat"><b>{late.length}</b><span className="muted small">mensalidade vencida</span></div>
        <div className="card stat"><b>{soon.length}</b><span className="muted small">vencem em até 5 dias</span></div>
      </div>
      <p className="muted small">Com a mensalidade vencida, a barbearia some da busca e os clientes veem “indisponível”. Registre o pagamento em Financeiro ou use Renovar acesso.</p>
      <SheetButtons disabled={!late.length && !soon.length} sheet={() => ({
        name: 'inadimplentes-bls',
        head: ['Barbearia', 'E-mail do dono', 'Cidade', 'Plano', 'Vencimento', 'Dias (negativo = atraso)', 'Situação'],
        rows: [...late, ...soon].map((r) => [r.name, r.owner_email, r.city, r.plan_code === 'white_label' ? 'White Label' : 'Padrão', dateBR(r.current_period_end), daysLeft(r.current_period_end), r.access_active === false ? 'Vencida' : 'Vence logo']),
      })} />
      {rows === null && <div className="card skeleton" />}
      <section className="stack tight">
        <h2>Em atraso</h2>
        {rows && late.length === 0 && <p className="muted small">Nenhuma barbearia em atraso.</p>}
        <div className="list">{late.map((r) => <OrgCard key={r.id} r={r} base={base} a={a} extra={line(r)} />)}</div>
      </section>
      <section className="stack tight">
        <h2>Vencendo</h2>
        {rows && soon.length === 0 && <p className="muted small">Nenhuma vence nos próximos 5 dias.</p>}
        <div className="list">{soon.map((r) => <OrgCard key={r.id} r={r} base={base} a={a} extra={line(r)} />)}</div>
      </section>
    </div>
  )
}

type Overview = { organization_name: string; owner_email: string | null; tier_name?: string | null; plan_code: string | null; price_cents: number | null; current_period_end: string | null; days_left: number | null; access_active: boolean; last_paid_at: string | null; total_paid_cents: number; payments_count: number }

function Reports() {
  const { rows } = useAdmOrgs()
  const [fin, setFin] = useState<Overview[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    supabase.rpc('admin_finance_overview_v2').then(async (r) => {
      if (r.error && /admin_finance_overview_v2|schema cache/i.test(r.error.message)) r = await supabase.rpc('admin_finance_overview_v1')
      if (r.error) setError(errorMessage(r.error))
      setFin((r.data ?? []) as Overview[])
    })
  }, [])
  const money = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','))
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
  const reports = [
    {
      title: 'Barbearias cadastradas', sub: 'Nome, tipo, cidade, bairro, dono, situação, plano e vencimento.', ready: !!rows,
      sheet: () => ({
        name: 'barbearias-bls',
        head: ['Barbearia', 'Tipo', 'Cidade', 'Bairro', 'E-mail do dono', 'Cadastro', 'Situação', 'Na busca', 'Serviços', 'Dias de atendimento', 'Plano', 'Vencimento'],
        rows: (rows ?? []).map((r) => [r.name, r.organization_type === 'solo' ? 'A domicílio' : 'Barbearia', r.city, r.region, r.owner_email, dateBR(r.created_at), orgLabel(r)[1], r.listed, r.services_count, r.hours_count, r.plan_code === 'white_label' ? 'White Label' : r.plan_code ? 'Padrão' : '', dateBR(r.current_period_end)]),
      }),
    },
    {
      title: 'Mensalidades', sub: 'Preço, vencimento, último pagamento e total pago por barbearia.', ready: !!fin,
      sheet: () => ({
        name: 'mensalidades-bls',
        head: ['Barbearia', 'E-mail do dono', 'Plano', 'Mensalidade (R$)', 'Vencimento', 'Dias restantes', 'Acesso ativo', 'Último pagamento', 'Total pago (R$)', 'Pagamentos'],
        rows: (fin ?? []).map((o) => [o.organization_name, o.owner_email, o.tier_name ?? (o.plan_code === 'white_label' ? 'White Label' : 'Padrão'), money(o.price_cents), dateBR(o.current_period_end), o.days_left, o.access_active, dateBR(o.last_paid_at), money(o.total_paid_cents), o.payments_count]),
      }),
    },
    {
      title: 'Resumo do mês', sub: `Números gerais de ${month.split('-').reverse().join('/')}.`, ready: !!rows && !!fin,
      sheet: () => {
        const r = rows ?? []; const f = fin ?? []
        return {
          name: 'resumo-bls',
          head: ['Indicador', 'Valor'],
          rows: [
            ['Barbearias cadastradas', r.length],
            ['Aguardando aprovação', r.filter((x) => x.approval_status === 'pending' && x.status === 'active').length],
            ['Ativas na busca', r.filter((x) => x.listed && x.status === 'active').length],
            ['Mensalidade vencida', f.filter((x) => !x.access_active && x.plan_code).length],
            ['Mensalidade prevista (R$/mês)', money(f.filter((x) => x.plan_code).reduce((s, x) => s + (x.price_cents ?? 0), 0))],
            ['Total já recebido (R$)', money(f.reduce((s, x) => s + x.total_paid_cents, 0))],
          ],
        }
      },
    },
  ]
  return (
    <div className="stack">
      <p className="muted">Salve resumos e números em planilha. “Abrir no Google Sheets” copia a tabela e abre uma planilha nova: é só colar na célula A1.</p>
      {error && <p className="alert">{error}</p>}
      <div className="list">
        {reports.map((r) => (
          <div key={r.title} className="card stack tight">
            <strong>{r.title}</strong>
            <span className="muted small">{r.sub}</span>
            <SheetButtons disabled={!r.ready} sheet={r.sheet} />
          </div>
        ))}
      </div>
      <p className="muted small">Pagamentos e profissionais também têm planilha nas próprias telas (Financeiro e Profissionais).</p>
    </div>
  )
}
