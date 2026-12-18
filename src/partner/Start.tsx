import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { publicOrgUrl } from '../lib/org'

type Org = { name: string; slug: string; city: string | null; region: string | null; listed?: boolean; approval_status?: string }

export default function Start({ org }: { org: string }) {
  const [info, setInfo] = useState<Org | null>(null)
  const [services, setServices] = useState<number | null>(null)
  const [hours, setHours] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    // "listed" só existe depois do SQL de cadastro; sem ele, cai na consulta básica.
    supabase.from('organizations').select('name, slug, city, region, listed, approval_status').eq('id', org).maybeSingle()
      .then(async ({ data, error }) => {
        if (!error) { setInfo(data as Org); return }
        const r = await supabase.from('organizations').select('name, slug, city, region').eq('id', org).maybeSingle()
        setInfo(r.data as Org)
      })
    supabase.from('services').select('id', { count: 'exact', head: true }).eq('organization_id', org).eq('active', true)
      .then(({ count }) => setServices(count ?? 0))
    supabase.from('availability').select('id', { count: 'exact', head: true }).eq('organization_id', org).eq('active', true)
      .then(({ count }) => setHours(count ?? 0))
  }, [org])

  const clientApp = info?.slug ? publicOrgUrl(info.slug) : window.location.origin
  const pending = info?.approval_status ? info.approval_status !== 'approved' : info?.listed === false
  const steps = [
    { done: true, title: 'Barbearia cadastrada', sub: info ? [info.region, info.city].filter(Boolean).join(' · ') : '', to: '/painel/ajustes', cta: 'Editar' },
    { done: (services ?? 0) > 0, title: 'Serviços e preços', sub: services ? `${services} serviço${services > 1 ? 's' : ''} ativo${services > 1 ? 's' : ''}` : 'Cadastre pelo menos um serviço', to: '/painel/servicos', cta: services ? 'Editar' : 'Adicionar' },
    { done: (hours ?? 0) > 0, title: 'Dias e horários de atendimento', sub: hours ? `${hours} dia${hours > 1 ? 's' : ''} por semana` : 'Marque os dias em que você atende', to: '/painel/horarios', cta: hours ? 'Editar' : 'Definir' },
  ]
  const ready = steps.every((s) => s.done)

  function share() {
    const text = `Agende seu horário na ${info?.name ?? 'minha barbearia'} pelo app BLS Barber.`
    if (navigator.share) navigator.share({ title: info?.name, text, url: clientApp }).catch(() => {})
    else navigator.clipboard.writeText(`${text} ${clientApp}`).then(() => setCopied(true))
  }

  return (
    <div className="stack">
      <div>
        <p className="eyebrow">Sua barbearia</p>
        <h1>{info?.name ?? '…'}</h1>
      </div>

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

      <Link to="/painel" className="btn primary big">Abrir agenda</Link>
    </div>
  )
}
