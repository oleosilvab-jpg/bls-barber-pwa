// Parâmetros do proprietário: limites dos agendamentos feitos pelos clientes e acesso dos profissionais da equipe.
// Grava direto no Supabase (app_settings e permissões dos membros); o banco valida as regras (mínimo de 24 h etc.).
import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../lib/supabase'
import { publicOrgUrl } from '../lib/org'
import { Field } from './ui.tsx'

// Pelo app do cliente o mínimo é 24 horas (regra do banco); o proprietário pode pedir mais.
const ANTECEDENCIA: [number, string][] = [[1440, '24 horas (mínimo)'], [2880, '2 dias'], [4320, '3 dias'], [10080, '7 dias']]
const INTERVALO = [0, 10, 15, 20, 30, 45, 60, 90]
const PERMISSOES: [string, string][] = [
  ['manage_own_appointments', 'Aprovar, concluir e cancelar os próprios atendimentos'],
  ['block_own_hours', 'Bloquear os próprios horários (folgas)'],
  ['edit_own_hours', 'Mudar o próprio horário de atendimento'],
  ['view_own_commissions', 'Ver as próprias comissões'],
  ['view_own_sales', 'Ver as próprias vendas'],
  ['view_clients', 'Ver os clientes que atendeu'],
  ['close_comandas', 'Finalizar comandas pelo app (concluir o atendimento)'],
  ['reopen_comandas', 'Reabrir comanda (atendimento concluído volta a confirmado)'],
  ['view_visagismo', 'Ver todo o visagismo (fotos, projeto e saúde) dos clientes com horário dele'],
]
type Membro = { kind: string; id: string; user_id: string | null; role: string; status: string; display_name: string | null; email: string | null; permissions: Record<string, boolean> | null }

export default function Parametros({ orgId, domicilio, say }: { orgId: string; domicilio: boolean; say: (s: string, erro?: boolean) => void }) {
  const [id, setId] = useState<string | null>(null)
  const [antecedencia, setAntecedencia] = useState(1440)
  const [intervalo, setIntervalo] = useState(30)
  const [barbeirosAprovam, setBarbeirosAprovam] = useState(true)
  const [slug, setSlug] = useState('')
  const [equipe, setEquipe] = useState<Membro[] | null>(null)
  const [eu, setEu] = useState<string | null>(null)
  const [aberto, setAberto] = useState<string | null>(null)

  const carregarEquipe = () => supabase.rpc('list_team_v1', { p_organization_id: orgId }).then(({ data }) =>
    setEquipe(((data ?? []) as Membro[]).filter((m) => m.kind === 'member' && (m.role === 'barber' || m.role === 'admin') && m.status !== 'removed')))

  useEffect(() => {
    supabase.from('app_settings').select('id, travel_minutes, barbers_manage_own_appointments, min_booking_notice_minutes').eq('organization_id', orgId).maybeSingle()
      .then(({ data }) => {
        if (!data) return
        setId(data.id); setIntervalo(data.travel_minutes ?? 30)
        setBarbeirosAprovam(data.barbers_manage_own_appointments ?? true)
        setAntecedencia(Math.max(1440, data.min_booking_notice_minutes ?? 0))
      })
    supabase.from('organizations').select('slug').eq('id', orgId).maybeSingle().then(({ data }) => { if (data) setSlug(data.slug) })
    supabase.auth.getSession().then(({ data }) => setEu(data.session?.user.id ?? null))
    carregarEquipe()
  }, [orgId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function salvar(campos: { travel_minutes?: number; barbers_manage_own_appointments?: boolean; min_booking_notice_minutes?: number }) {
    say('')
    const { data, error } = id
      ? await supabase.from('app_settings').update(campos).eq('id', id).select('id').maybeSingle()
      : await supabase.from('app_settings').insert({ organization_id: orgId, travel_minutes: intervalo, barbers_manage_own_appointments: barbeirosAprovam, min_booking_notice_minutes: antecedencia, ...campos }).select('id').maybeSingle()
    if (error) return say(errorMessage(error), true)
    if (data) setId(data.id)
    say('Parâmetro salvo.')
  }

  async function permissao(m: Membro, chave: string, valor: boolean) {
    say('')
    const { error } = await supabase.rpc('set_member_permissions_v1', { p_member_id: m.id, p_permissions: { [chave]: valor } })
    if (error) return say(errorMessage(error), true)
    say('Acesso atualizado.')
    carregarEquipe()
  }

  /** Gestor: tem o Caixa, a Gestão e as mesmas configurações do dono. */
  async function gestor(m: Membro, valor: boolean) {
    if (valor && !confirm(`Tornar ${m.display_name || m.email} gestor? Ele terá o Caixa, a Gestão, a equipe e as mesmas configurações do dono.`)) return
    say('')
    const { error } = await supabase.rpc('set_member_manager_v1', { p_member_id: m.id, p_manager: valor })
    if (error) return say(errorMessage(error), true)
    say(valor ? 'Agora é barbeiro gestor.' : 'Voltou a ser barbeiro, sem acesso ao Caixa.')
    carregarEquipe()
  }

  const link = slug ? publicOrgUrl(slug) : ''
  return (
    <>
      <h2>Parâmetros</h2>
      <p className="g-sub">Regras que valem para os agendamentos feitos pelos clientes no app BLS Barber e para o acesso dos seus profissionais.</p>

      <h3>Agendamentos dos clientes</h3>
      <div className="g-box" aria-label="Agendamentos dos clientes">
        <Field label="Antecedência mínima para o cliente agendar">
          <select value={antecedencia} onChange={(e) => { const v = Number(e.target.value); setAntecedencia(v); salvar({ min_booking_notice_minutes: v }) }}>
            {ANTECEDENCIA.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </Field>
        <small style={{ display: 'block', marginBottom: 10 }}>O cliente só vê os horários a partir desse tempo, e todo pedido fica pendente até a confirmação. O mínimo pelo app é 24 horas.</small>
        <Field label={domicilio ? 'Deslocamento entre clientes' : 'Intervalo entre atendimentos'}>
          <select value={intervalo} onChange={(e) => { const v = Number(e.target.value); setIntervalo(v); salvar({ travel_minutes: v }) }}>
            {[...new Set([...INTERVALO, intervalo])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v ? `${v} min` : 'Sem intervalo'}</option>)}
          </select>
        </Field>
        <small style={{ display: 'block' }}>Tempo livre que o app deixa antes e depois de cada atendimento nos horários oferecidos aos clientes.</small>
        <small style={{ display: 'block', marginTop: 6 }}>Na sua agenda você continua livre: agenda no mesmo dia, em horários próximos e com Encaixe.</small>
        {link && <div style={{ marginTop: 10 }}>
          <strong>Link de agendamento</strong>
          <code style={{ display: 'block', wordBreak: 'break-all', margin: '4px 0' }}>{link}</code>
          <button onClick={() => navigator.share ? navigator.share({ title: 'Agende comigo', url: link }) : navigator.clipboard.writeText(link).then(() => say('Link copiado.'))}>Compartilhar link</button>
        </div>}
      </div>

      <h3>Acesso dos profissionais</h3>
      <div className="g-box" aria-label="Acesso dos profissionais">
        <label className="g-label" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <input type="checkbox" checked={barbeirosAprovam} onChange={(e) => { setBarbeirosAprovam(e.target.checked); salvar({ barbers_manage_own_appointments: e.target.checked }) }} />
          Profissionais podem aprovar, recusar e concluir os pedidos dos próprios clientes
        </label>
        {equipe === null ? <small>Carregando a equipe…</small>
          : !equipe.length ? <small style={{ display: 'block' }}>{domicilio ? 'Você atende sozinho, então não há acessos de profissionais para ajustar.' : 'Nenhum profissional na equipe ainda. Convide em Minha conta › Equipe, no app.'}</small>
          : equipe.map((m) => (
            <div key={m.id} className="g-detail">
              <button style={{ width: '100%', textAlign: 'left' }} onClick={() => setAberto(aberto === m.id ? null : m.id)} aria-expanded={aberto === m.id}>
                <strong>{m.display_name || m.email || 'Profissional'}</strong>{m.role === 'admin' ? ' · gestor' : ''}{m.status === 'suspended' ? ' · suspenso' : ''} <span style={{ float: 'right' }}>{aberto === m.id ? '▴' : '▾'}</span>
              </button>
              {aberto === m.id && (m.user_id === eu
                ? <small style={{ display: 'block' }}>Este é o seu acesso. Só o dono ou outro gestor pode mudar.</small>
                : (m.role === 'admin' || m.status === 'active') && (
                  <label className="g-label" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <input type="checkbox" checked={m.role === 'admin'} onChange={(e) => gestor(m, e.target.checked)} /> Barbeiro gestor: acesso ao Caixa e às mesmas configurações do dono
                  </label>
                ))}
              {aberto === m.id && m.role === 'barber' && PERMISSOES.map(([k, rot]) => (
                <label key={k} className="g-label" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" checked={!!m.permissions?.[k]} onChange={(e) => permissao(m, k, e.target.checked)} /> {rot}
                </label>
              ))}
            </div>
          ))}
      </div>
    </>
  )
}
