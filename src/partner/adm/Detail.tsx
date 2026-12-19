import { useCallback, useEffect, useState } from 'react'
import { Link, Route, Routes, useParams } from 'react-router-dom'
import { errorMessage, supabase } from '../../lib/supabase'
import { fmtPhone, whatsappLink } from '../../lib/format'
import { publicOrgUrl } from '../../lib/org'
import { KIND_LABEL, type AccountKind, type MyOrg } from '../../lib/myOrgs'
import { OrgPanel } from '../../pages/admin/Admin'
import OrgActions from './OrgActions'
import { dateBR, orgLabel, useAdmOrgs, useOrgActions } from './orgs'

type Info = {
  id: string; name: string; slug: string; organization_type: string; account_kind?: AccountKind; owner_attends?: boolean
  city: string | null; region: string | null; address?: string | null; phone?: string | null; status: string
  approval_status: string; listed: boolean; created_at: string; approved_at: string | null
  owner: { name: string | null; email: string | null; phone: string | null } | null
  settings: { travel_minutes: number | null; barbers_manage_own_appointments: boolean | null } | null
  hours: { weekday: number; start: string; end: string; professional: string | null }[]
  services: { name: string; price: number; duration_minutes: number }[]
  areas: { city: string; region: string | null }[]
  team: { barbers: number; professionals: number }
  subscription: { plan_code: string; status: string; current_period_end: string | null; access_active: boolean; price_cents: Price | number | null } | null
  stats: { clients: number; appointments: number; upcoming: number; completed: number; last_appointment: string | null }
}

type Price = { tier_code: string | null; tier_name: string | null; price_cents: number | null; team_size: number | null }
type Tier = { code: string; name: string; max_barbers: number | null; price_cents: number; sort_order: number }
const priceOf = (p: Price | number | null | undefined) => (p == null ? null : typeof p === 'number' ? { tier_code: null, tier_name: null, price_cents: p, team_size: null } : p)

const WEEK = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
const brl = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const hm = (t: string) => t.slice(0, 5)

/** Ficha da barbearia e o espelho do painel do dono. */
export default function Detail({ base }: { base: string }) {
  const { id = '' } = useParams()
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { rows, reload } = useAdmOrgs()
  const load = useCallback(async () => {
    let { data, error } = await supabase.rpc('admin_get_organization_v2', { p_organization_id: id })
    if (error && /admin_get_organization_v2|schema cache/i.test(error.message)) ({ data, error } = await supabase.rpc('admin_get_organization_v1', { p_organization_id: id }))
    if (error) setError(errorMessage(error)); else setInfo(data as Info)
  }, [id])
  useEffect(() => { load() }, [load])
  const actions = useOrgActions(() => { reload(); load() })
  const row = rows?.find((r) => r.id === id)
  const self = `${base}/b/${id}`

  if (error) return <div className="stack"><Link to={base} className="link left">← Barbearias</Link><p className="alert">{error}</p></div>
  if (!info) return <div className="card skeleton" />

  const myOrg: MyOrg = {
    organization_id: info.id, name: info.name, slug: info.slug, organization_type: info.organization_type as MyOrg['organization_type'],
    account_kind: info.account_kind, owner_attends: info.owner_attends, role: 'owner', professional_id: null,
    approval_status: info.approval_status as MyOrg['approval_status'], listed: info.listed, status: info.status,
    barbers_manage_own_appointments: info.settings?.barbers_manage_own_appointments ?? true, permissions: null,
  }

  return (
    <Routes>
      <Route path="painel/*" element={
        <div className="stack">
          <Link to={self} className="link left">← Ficha de {info.name}</Link>
          <p className="note">Você está no painel de <b>{info.name}</b> como equipe BLS. O que você mudar aqui vale para a barbearia.</p>
          <OrgPanel org={info.id} myOrg={myOrg} base={self + '/painel'} />
        </div>
      } />
      <Route path="*" element={
        <div className="stack">
          <Link to={base} className="link left">← Barbearias</Link>
          <div>
            <p className="eyebrow">{info.account_kind ? KIND_LABEL[info.account_kind] : info.organization_type === 'solo' ? 'A domicílio' : 'Barbearia'}</p>
            <h1>{info.name}</h1>
            {row && <span className={'badge ' + orgLabel(row)[0]}>{orgLabel(row)[1]}</span>}
          </div>
          <Link to={self + '/painel'} className="btn primary big">Abrir painel da barbearia</Link>
          <Link to={self + '/painel/conta/importar'} className="btn">Importar planilha do dono</Link>
          {actions.error && <p className="alert">{actions.error}</p>}
          {row && <OrgActions r={row} a={actions} />}

          <div className="stats">
            <div className="card stat"><b>{info.stats.clients}</b><span className="muted small">clientes</span></div>
            <div className="card stat"><b>{info.stats.upcoming}</b><span className="muted small">agendamentos futuros</span></div>
            <div className="card stat"><b>{info.stats.completed}</b><span className="muted small">atendimentos concluídos</span></div>
            <div className="card stat"><b>{info.team.professionals}</b><span className="muted small">profissionais ativos</span></div>
          </div>

          <section className="card stack tight">
            <strong>Contato</strong>
            <div className="muted small">
              Responsável: {info.owner?.name ?? '—'}<br />
              E-mail: {info.owner?.email ?? '—'}<br />
              Telefone: {info.owner?.phone ? fmtPhone(info.owner.phone) : '—'}{info.phone && <> · Barbearia: {fmtPhone(info.phone)}</>}
            </div>
            <div className="actions">
              {(info.phone || info.owner?.phone) && <a className="btn small ghost" target="_blank" rel="noreferrer" href={whatsappLink((info.phone || info.owner?.phone)!, `Olá! Aqui é a equipe BLS Barber.`)}>WhatsApp</a>}
              {info.owner?.email && <a className="btn small ghost" href={`mailto:${info.owner.email}`}>E-mail</a>}
            </div>
          </section>

          <section className="card stack tight">
            <strong>Endereço e região</strong>
            <div className="muted small">
              {info.address || 'Endereço não informado'}<br />
              {[info.region, info.city].filter(Boolean).join(', ') || 'Região não informada'}
              {info.areas.length > 0 && <><br />Atende a domicílio em: {info.areas.map((a) => [a.region, a.city].filter(Boolean).join(', ')).join(' · ')}</>}
              <br />Link para clientes: {publicOrgUrl(info.slug)}
            </div>
          </section>

          <section className="card stack tight">
            <strong>Horário de funcionamento</strong>
            {info.hours.length === 0 ? <p className="muted small">Nenhum horário cadastrado.</p> : (
              <div className="muted small">
                {info.hours.map((h, i) => <div key={i}>{WEEK[h.weekday]}: {hm(h.start)} às {hm(h.end)}{h.professional ? ` · ${h.professional}` : ''}</div>)}
              </div>
            )}
          </section>

          <section className="card stack tight">
            <strong>Serviços ({info.services.length})</strong>
            {info.services.length === 0 ? <p className="muted small">Nenhum serviço cadastrado.</p> : (
              <div className="muted small">{info.services.map((s, i) => <div key={i}>{s.name} · {s.duration_minutes} min · {brl(Number(s.price))}</div>)}</div>
            )}
          </section>

          <section className="card stack tight">
            <strong>Plano e mensalidade</strong>
            <div className="muted small">
              {info.subscription ? <>
                Plano {info.subscription.plan_code === 'white_label' ? 'White Label' : priceOf(info.subscription.price_cents)?.tier_name ?? 'padrão'}{info.subscription.status === 'trial' ? ' (teste grátis)' : ''}
                {' · '}{priceOf(info.subscription.price_cents)?.price_cents != null ? brl(priceOf(info.subscription.price_cents)!.price_cents! / 100) + '/mês' : 'sem preço'}<br />
                {info.subscription.current_period_end ? `${info.subscription.access_active ? 'Vence' : 'Venceu'} em ${dateBR(info.subscription.current_period_end)}` : 'Sem vencimento'}
              </> : 'Sem plano'}
              <br />Cadastrada em {dateBR(info.created_at)}{info.approved_at ? ` · aprovada em ${dateBR(info.approved_at)}` : ''}
              <br />Equipe: {info.team.barbers} barbeiro(s) convidado(s) · último agendamento {dateBR(info.stats.last_appointment)}
            </div>
          </section>

          <Category info={info} onDone={() => { reload(); load() }} />
        </div>
      } />
    </Routes>
  )
}

const KINDS: AccountKind[] = ['owner_barber', 'owner_team', 'exclusive']

/** Troca de categoria: só a central BLS faz. A mensalidade acompanha a categoria. */
function Category({ info, onDone }: { info: Info; onDone: () => void }) {
  const current = info.account_kind ?? (info.organization_type === 'solo' ? 'exclusive' : 'owner_barber')
  const [kind, setKind] = useState<AccountKind>(current)
  const [tiers, setTiers] = useState<Tier[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => { setKind(current) }, [current])
  useEffect(() => { supabase.from('price_tiers').select('*').order('sort_order').then(({ data }) => setTiers((data ?? []) as Tier[])) }, [])

  const white = info.subscription?.plan_code === 'white_label'
  const team = priceOf(info.subscription?.price_cents)?.team_size ?? info.team.barbers
  const tierFor = (k: AccountKind) => k !== 'owner_team'
    ? tiers.find((t) => t.code === 'individual')
    : tiers.find((t) => t.code !== 'individual' && (t.max_barbers == null || team <= t.max_barbers))
  const now = priceOf(info.subscription?.price_cents)?.price_cents
  const next = white ? now : tierFor(kind)?.price_cents

  async function save() {
    if (kind === current) return
    if (!confirm(`Trocar ${info.name} de "${KIND_LABEL[current]}" para "${KIND_LABEL[kind]}"?`)) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('set_account_kind_v1', { p_organization_id: info.id, p_account_kind: kind, p_owner_attends: kind === 'owner_team' ? (info.owner_attends ?? true) : null })
    setBusy(false)
    if (error) setMsg({ ok: false, text: errorMessage(error) })
    else { setMsg({ ok: true, text: 'Categoria trocada. A próxima mensalidade já sai com o novo valor.' }); onDone() }
  }

  return (
    <section className="card stack tight">
      <strong>Categoria da conta</strong>
      <p className="muted small">Só a central BLS troca a categoria. O barbeiro pede a troca para vocês.</p>
      <label>Categoria
        <select value={kind} onChange={(e) => { setKind(e.target.value as AccountKind); setMsg(null) }}>
          {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}{k === current ? ' (atual)' : ''}</option>)}
        </select>
      </label>
      <div className="muted small">
        Mensalidade atual: {now != null ? brl(now / 100) : '—'}
        {kind !== current && <><br />Nova mensalidade: <b>{next != null ? brl(next / 100) : '—'}</b>{white ? ' (White Label mantém o preço)' : kind === 'owner_team' ? ` · ${tierFor(kind)?.name ?? ''}` : ''}</>}
        {kind === 'exclusive' && current !== 'exclusive' && <><br />Ao entrar, o dono passa a abrir o BLS Barber Exclusive.</>}
        {current === 'exclusive' && kind !== 'exclusive' && <><br />Ao entrar, o dono passa a abrir o BLS Barber Pro.</>}
      </div>
      {msg && <p className={msg.ok ? 'note' : 'alert'}>{msg.text}</p>}
      <button className="btn primary" disabled={busy || kind === current} onClick={save}>{busy ? 'Salvando…' : 'Trocar categoria'}</button>
    </section>
  )
}
