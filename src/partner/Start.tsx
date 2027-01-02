import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { publicOrgUrl } from '../lib/org'
import { siteCliente } from '../lib/siteLinks'

type Org = { name: string; slug: string; city: string | null; region: string | null; listed?: boolean; approval_status?: string; phone?: string | null; address?: string | null }

/** base: endereço da Minha Conta (os atalhos abrem as telas dela). */
export default function Start({ org, base = '/painel/conta', exclusive = false }: { org: string; base?: string; exclusive?: boolean }) {
  const [info, setInfo] = useState<Org | null>(null)
  const [services, setServices] = useState<number | null>(null)
  const [hours, setHours] = useState<number | null>(null)
  const [areas, setAreas] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    // "listed" só existe depois do SQL de cadastro; sem ele, cai na consulta básica.
    supabase.from('organizations').select('name, slug, city, region, listed, approval_status, phone, address').eq('id', org).maybeSingle()
      .then(async ({ data, error }) => {
        if (!error) { setInfo(data as Org); return }
        const r = await supabase.from('organizations').select('name, slug, city, region').eq('id', org).maybeSingle()
        setInfo(r.data as Org)
      })
    supabase.from('services').select('id', { count: 'exact', head: true }).eq('organization_id', org).eq('active', true)
      .then(({ count }) => setServices(count ?? 0))
    supabase.from('availability').select('id', { count: 'exact', head: true }).eq('organization_id', org).eq('active', true)
      .then(({ count }) => setHours(count ?? 0))
    supabase.from('organization_service_areas').select('id', { count: 'exact', head: true }).eq('organization_id', org)
      .then(({ count }) => setAreas(count ?? 0))
  }, [org])

  const clientApp = info?.slug ? publicOrgUrl(info.slug) : siteCliente()
  const pending = info?.approval_status ? info.approval_status !== 'approved' : info?.listed === false
  const steps = [
    exclusive
      ? { done: !!info?.phone, title: 'Seus dados de contato', sub: info?.phone ? 'Nome e telefone preenchidos' : 'Informe seu telefone (WhatsApp)', to: base + '/dados', cta: info?.phone ? 'Editar' : 'Preencher' }
      : { done: !!info?.phone && !!info?.address, title: 'Dados da barbearia', sub: info?.phone && info?.address ? [info.region, info.city].filter(Boolean).join(' · ') || 'Endereço e telefone preenchidos' : 'Informe o endereço e o telefone', to: base + '/dados', cta: info?.phone && info?.address ? 'Editar' : 'Preencher' },
    ...(exclusive ? [{ done: (areas ?? 0) > 0, title: 'Cidades de atendimento', sub: areas ? `${areas} ${areas > 1 ? 'cidades cadastradas' : 'cidade cadastrada'}` : 'Diga em quais cidades e bairros você atende', to: base + '/regioes', cta: areas ? 'Editar' : 'Definir' }] : []),
    { done: (services ?? 0) > 0, title: 'Serviços e preços', sub: services ? `${services} serviço${services > 1 ? 's' : ''} ativo${services > 1 ? 's' : ''}` : 'Cadastre pelo menos um serviço', to: base.replace(/\/conta$/, '') + '/servicos', cta: services ? 'Editar' : 'Adicionar' },
    { done: (hours ?? 0) > 0, title: 'Dias e horários de atendimento', sub: hours ? `${hours} dia${hours > 1 ? 's' : ''} por semana` : 'Marque os dias em que você atende', to: base + '/horarios', cta: hours ? 'Editar' : 'Definir' },
  ]
  const ready = info != null && steps.every((s) => s.done)

  function share() {
    const text = `Agende seu horário na ${info?.name ?? 'minha barbearia'} pelo app BLS Barber.`
    if (navigator.share) navigator.share({ title: info?.name, text, url: clientApp }).catch(() => {})
    else navigator.clipboard.writeText(`${text} ${clientApp}`).then(() => setCopied(true))
  }

  return (
    <div className="stack">

      {pending
        ? <p className="note">Cadastro recebido. A equipe BLS vai revisar e liberar sua barbearia na busca dos clientes. Enquanto isso, monte seus serviços e horários.</p>
        : info?.listed && ready && <p className="note">Sua barbearia já aparece para os clientes na busca do app.</p>}

      <section className="stack tight">
        <h2>{ready ? 'Tudo pronto' : 'Complete o cadastro'}</h2>
        <div className="list">
          {steps.map((s) => (
            <Link key={s.title} to={s.to} className={'card todo' + (s.done ? ' done' : '')}>
              <span className="mark">{s.done ? '✓' : ''}</span>
              <div><strong>{s.title}</strong><div className="muted small">{s.sub}</div></div>
              <span className="btn small">{s.cta}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="card stack">
        <strong>Divulgue para os clientes</strong>
        <p className="muted small">Mande este link para os clientes: ele abre o app já na sua barbearia. Eles também podem buscar pelo nome.</p>
        <code className="link-box">{clientApp}</code>
        <button className="btn" onClick={share}>{copied ? 'Copiado!' : 'Compartilhar'}</button>
      </section>

    </div>
  )
}

/** Aviso no topo do painel para contas que ainda não completaram o cadastro (inclusive as criadas antes). */
export function SetupBanner({ org, exclusive, to }: { org: string; exclusive: boolean; to: string }) {
  const [missing, setMissing] = useState<string[] | null>(null)
  useEffect(() => {
    let live = true
    Promise.all([
      supabase.from('organizations').select('phone, address').eq('id', org).maybeSingle(),
      supabase.from('organization_service_areas').select('id', { count: 'exact', head: true }).eq('organization_id', org),
      supabase.from('services').select('id', { count: 'exact', head: true }).eq('organization_id', org).eq('active', true),
      supabase.from('availability').select('id', { count: 'exact', head: true }).eq('organization_id', org).eq('active', true),
    ]).then(([o, a, sv, h]) => {
      if (!live || o.error) return
      const m: string[] = []
      if (!o.data?.phone) m.push('telefone')
      if (exclusive ? !a.count : !o.data?.address) m.push(exclusive ? 'cidades de atendimento' : 'endereço')
      if (!sv.count) m.push('serviços')
      if (!h.count) m.push('horários')
      setMissing(m)
    })
    return () => { live = false }
  }, [org, exclusive])
  if (!missing?.length) return null
  return (
    <Link to={to} className="card row selectable setup-banner">
      <div><strong>Complete seu cadastro</strong><div className="muted small">Falta: {missing.join(', ')}.</div></div>
      <span className="btn small primary">Completar</span>
    </Link>
  )
}
