import { useEffect, useState } from 'react'
import { Link, Route, Routes } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useMySubscription } from '../../lib/subscription'
import { KIND_LABEL, type MyOrg } from '../../lib/myOrgs'
import Start from '../../partner/Start'
import { ICO } from '../../lib/icones'
import Business from './Business'
import { Areas } from './Team'
import Hours from './Hours'
import Blocks from './Blocks'
import Settings from './Settings'
import BrandPage from './Brand'
import Import from './Import'
import Portability from './Portability'
import MyShowcase from './MyShowcase'
import VisagismoAtivar from './VisagismoAtivar'

const dateBR = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('pt-BR') : '—')

/** Minha Conta: dados do estabelecimento, horários com folgas, ajustes e plano. visagismo: endereço da ferramenta (não vale no espelho do ADM). */
export default function Account({ org, myOrg, base, visagismo }: { org: string; myOrg: MyOrg | null; base: string; visagismo?: string }) {
  const back = <Link to={base} className="link left">← Minha Conta</Link>
  return (
    <Routes>
      <Route index element={<AccountHome org={org} myOrg={myOrg} base={base} visagismo={!!visagismo} />} />
      <Route path="dados" element={<div className="stack">{back}<Business org={org} exclusive={myOrg?.account_kind === 'exclusive'} /></div>} />
      <Route path="regioes" element={<div className="stack">{back}<Areas org={org} /></div>} />
      <Route path="trabalhos" element={<div className="stack">{back}<MyShowcase org={org} /></div>} />
      <Route path="horarios" element={<div className="stack">{back}<Hours org={org} /><hr className="sep" /><Blocks org={org} /></div>} />
      <Route path="ajustes" element={<div className="stack">{back}<Settings org={org} /></div>} />
      {visagismo && <Route path="visagismo" element={<div className="stack">{back}<VisagismoAtivar org={org} tela={visagismo} /></div>} />}
      <Route path="importar" element={<div className="stack">{back}<Import org={org} /></div>} />
      <Route path="levar-clientes" element={<div className="stack">{back}<Portability org={org} myOrg={myOrg} /></div>} />
      <Route path="plano" element={<div className="stack">{back}<PlanInfo org={org} myOrg={myOrg} /><BrandPage org={org} /></div>} />
    </Routes>
  )
}

function AccountHome({ org, myOrg, base, visagismo }: { org: string; myOrg: MyOrg | null; base: string; visagismo: boolean }) {
  const exclusive = myOrg?.account_kind === 'exclusive'
  const items: [string, string, string][] = [
    exclusive ? ['dados', 'Meus dados', 'Foto, texto sobre você, nome e telefone'] : ['dados', 'Dados do estabelecimento', 'Logo, texto de apresentação, nome, endereço, telefone e região'],
    ...(exclusive ? [['regioes', 'Regiões que você atende', 'Cidades e bairros em que os clientes encontram você'] as [string, string, string]] : []),
    ['trabalhos', 'Meus trabalhos', exclusive ? 'Fotos dos seus cortes na vitrine que o cliente vê' : 'Foto e apresentação de cada barbeiro e as fotos dos cortes'],
    ['horarios', 'Horário de funcionamento e folgas', 'Dias e horários de atendimento; bloqueios na agenda'],
    ['ajustes', 'Ajustes', 'Deslocamento, permissões da equipe e link de agendamento'],
    ...(visagismo ? [['visagismo', 'Visagismo', 'Ligue para registrar diagnóstico e fotos dos clientes'] as [string, string, string]] : []),
    ['plano', 'Meu plano', 'Plano contratado, valor, vencimento e marca'],
    ['importar', 'Importar dados', 'Traga clientes, serviços e faturamento do sistema que você usa hoje'],
    ['levar-clientes', 'Levar clientes para outro app BLS', 'Exporte ou importe a lista de clientes entre o Barber PRO, o Exclusive e o Salon PRO'],
  ]
  return (
    <div className="stack">
      <div>
        <p className="eyebrow">Minha Conta</p>
        <h1>{myOrg?.name ?? '…'}</h1>
        {myOrg?.account_kind && <p className="muted small">{KIND_LABEL[myOrg.account_kind]}</p>}
      </div>
      <div className="list">
        {items.map(([to, title, sub]) => (
          <Link key={to} to={`${base}/${to}`} className="card row selectable">
            <span className="ico ico-big" aria-hidden="true">{(ICO as Record<string, string>)[to] ?? '•'}</span>
            <div style={{ flex: 1 }}><strong>{title}</strong><div className="muted small">{sub}</div></div>
            <span className="btn small">Abrir</span>
          </Link>
        ))}
      </div>
      <Start org={org} base={base} exclusive={exclusive} />
    </div>
  )
}

function PlanInfo({ org, myOrg }: { org: string; myOrg: MyOrg | null }) {
  const { sub } = useMySubscription(org)
  const [price, setPrice] = useState<{ tier_name: string; price_cents: number } | null>(null)
  useEffect(() => {
    supabase.rpc('get_my_price_v1', { p_organization_id: org }).then(({ data }) => setPrice(((data ?? []) as { tier_name: string; price_cents: number }[])[0] ?? null))
  }, [org])
  return (
    <section className="card stack tight">
      <strong>Meu plano</strong>
      <div className="muted small">
        Tipo de conta: {myOrg?.account_kind ? KIND_LABEL[myOrg.account_kind] : '—'}<br />
        Plano: {price?.tier_name ?? sub?.plan_name ?? '—'}{sub?.status === 'trial' ? ' (teste grátis)' : ''}<br />
        Mensalidade: {price ? (price.price_cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—'}<br />
        {sub?.current_period_end ? `${sub.access_active ? 'Vence' : 'Venceu'} em ${dateBR(sub.current_period_end)}${sub.days_left != null && sub.access_active ? ` (faltam ${sub.days_left} dia(s))` : ''}` : 'Sem vencimento'}
      </div>
    </section>
  )
}
