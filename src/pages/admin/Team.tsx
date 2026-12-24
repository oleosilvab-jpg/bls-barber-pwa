import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import type { MyOrg } from '../../lib/myOrgs'
import { useAuth } from '../../auth'
import { brl } from '../../lib/format'
import { nomeRegiao, precosComAjuste, REGIAO_COLS, rotuloAjuste, type Regiao, type TipoAjuste } from '../../lib/regioes'
import Modal from './Modal'

type Row = {
  kind: 'member' | 'invite'; id: string; user_id: string | null; role: string; status: string; display_name: string | null
  email: string | null; phone: string | null; professional_id: string | null; permissions: Record<string, boolean> | null
  created_at: string; expires_at: string | null; token: string | null
}

const PERMS: [string, string][] = [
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

const inviteUrl = (token: string) => `${location.origin}/barbearia/#/convite/${token}`

/** Equipe do gestor (convites, permissões). */
export default function Team({ org, myOrg, onChanged }: { org: string; myOrg: MyOrg | null; onChanged?: () => void }) {
  const { session } = useAuth()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [f, setF] = useState({ name: '', email: '' })
  const [link, setLink] = useState<{ url: string; name: string } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [attends, setAttends] = useState(myOrg?.owner_attends ?? true)

  const load = async () => {
    const { data, error } = await supabase.rpc('list_team_v1', { p_organization_id: org })
    if (error) setError(errorMessage(error))
    setRows((data ?? []) as Row[])
  }
  useEffect(() => { load() }, [org]) // eslint-disable-line react-hooks/exhaustive-deps

  async function invite(e: React.FormEvent) {
    e.preventDefault(); setError(null)
    const { data, error } = await supabase.rpc('create_invite_link_v1', { p_organization_id: org, p_display_name: f.name.trim(), p_email: f.email.trim() || null })
    if (error) return setError(errorMessage(error))
    setLink({ url: inviteUrl((data as { token: string }).token), name: f.name.trim() })
    setF({ name: '', email: '' })
    load(); onChanged?.()
  }

  async function setPerm(r: Row, key: string, value: boolean) {
    const { error } = await supabase.rpc('set_member_permissions_v1', { p_member_id: r.id, p_permissions: { [key]: value } })
    if (error) setError(errorMessage(error)); else load()
  }

  /** Gestor: tem o Caixa, a Gestão e as mesmas configurações do dono. */
  async function setManager(r: Row, manager: boolean) {
    if (manager && !confirm(`Tornar ${r.display_name || r.email} gestor? Ele terá o Caixa, a Gestão, a equipe e as mesmas configurações do dono.`)) return
    setError(null)
    const { error } = await supabase.rpc('set_member_manager_v1', { p_member_id: r.id, p_manager: manager })
    if (error) setError(errorMessage(error)); else load()
  }

  async function setStatus(r: Row, status: 'active' | 'suspended' | 'removed') {
    if (status === 'removed' && !confirm(`Tirar ${r.display_name} da equipe? A agenda e o histórico dele continuam guardados.`)) return
    const { error } = await supabase.rpc('set_member_status_v1', { p_member_id: r.id, p_status: status })
    if (error) setError(errorMessage(error)); else load()
  }

  async function revoke(r: Row) {
    const { error } = await supabase.rpc('revoke_invite_v1', { p_invite_id: r.id })
    if (error) setError(errorMessage(error)); else load()
  }

  async function saveAttends(v: boolean) {
    setAttends(v)
    const { error } = await supabase.rpc('set_account_kind_v1', { p_organization_id: org, p_account_kind: 'owner_team', p_owner_attends: v })
    if (error) { setError(errorMessage(error)); setAttends(!v) } else onChanged?.()
  }

  const share = (url: string, name: string) => {
    const text = `Olá, ${name}! Este é o seu convite para entrar na equipe da ${myOrg?.name ?? 'barbearia'} no BLS Barber Pro: ${url}`
    return `https://wa.me/?text=${encodeURIComponent(text)}`
  }

  const members = rows?.filter((r) => r.kind === 'member') ?? []
  const invites = rows?.filter((r) => r.kind === 'invite') ?? []

  return (
    <div className="stack">
      <h2>Equipe</h2>
      {error && <p className="alert">{error}</p>}

      <form className="card stack" onSubmit={invite}>
        <strong>Convidar barbeiro</strong>
        <div className="grid2">
          <label>Nome<input required minLength={2} maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: João" /></label>
          <label>E-mail (opcional)<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="Só ele poderá usar" /></label>
        </div>
        <button className="btn primary">Gerar link de convite</button>
        <p className="muted small">Envie o link ao barbeiro. Ao abrir, ele cria a conta e já entra na equipe com a própria agenda. O link vale 14 dias.</p>
      </form>

      {link && (
        <div className="card stack tight pay-form">
          <strong>Convite de {link.name} pronto</strong>
          <input readOnly value={link.url} onFocus={(e) => e.target.select()} />
          <div className="actions">
            <button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(link.url)}>Copiar link</button>
            <a className="btn small primary" href={share(link.url, link.name)} target="_blank" rel="noreferrer">Enviar pelo WhatsApp</a>
          </div>
        </div>
      )}

      {myOrg?.role === 'owner' && (
        <label className="check card"><input type="checkbox" checked={attends} onChange={(e) => saveAttends(e.target.checked)} /> Eu também atendo clientes (apareço na agenda)</label>
      )}

      {rows === null && <div className="card skeleton" />}
      <div className="list">
        {members.map((r) => (
          <div key={r.id} className={'card stack tight' + (r.status !== 'active' ? ' off' : '')}>
            <div className="row">
              <strong>{r.display_name || r.email}</strong>
              <span className={'badge ' + (r.role === 'barber' ? (r.status === 'active' ? 'approved' : 'pending') : 'completed')}>
                {r.role === 'barber' ? (r.status === 'active' ? 'Barbeiro' : 'Suspenso') : r.role === 'admin' ? 'Barbeiro gestor' : 'Dono'}
              </span>
            </div>
            <div className="muted small">{[r.email, r.phone].filter(Boolean).join(' · ')}</div>
            {(r.role === 'admin' || (r.role === 'barber' && r.status === 'active')) && r.user_id !== session?.user.id && (
              <label className="check"><input type="checkbox" checked={r.role === 'admin'} onChange={(e) => setManager(r, e.target.checked)} /> Barbeiro gestor: acesso ao Caixa e às mesmas configurações do dono</label>
            )}
            {r.role === 'barber' && (
              <>
                <div className="actions">
                  <button type="button" className="btn small ghost" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Fechar permissões' : 'Permissões'}</button>
                  {r.status === 'active'
                    ? <button type="button" className="btn small" onClick={() => setStatus(r, 'suspended')}>Suspender</button>
                    : <button type="button" className="btn small" onClick={() => setStatus(r, 'active')}>Reativar</button>}
                  <button type="button" className="btn small danger" onClick={() => setStatus(r, 'removed')}>Tirar da equipe</button>
                </div>
                {open === r.id && (
                  <div className="stack tight">
                    {PERMS.map(([k, label]) => (
                      <label key={k} className="check"><input type="checkbox" checked={!!r.permissions?.[k]} onChange={(e) => setPerm(r, k, e.target.checked)} /> {label}</label>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ))}
      </div>

      {invites.length > 0 && (
        <section className="stack tight">
          <h3>Convites aguardando</h3>
          <div className="list">
            {invites.map((r) => (
              <div key={r.id} className="card stack tight">
                <div className="row"><strong>{r.display_name}</strong><span className="badge pending">Convite enviado</span></div>
                <div className="muted small">{r.email ? `Só para ${r.email} · ` : ''}vale até {r.expires_at ? new Date(r.expires_at).toLocaleDateString('pt-BR') : '—'}</div>
                <div className="actions">
                  {r.token && <button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(inviteUrl(r.token!))}>Copiar link</button>}
                  {r.token && <a className="btn small ghost" href={share(inviteUrl(r.token), r.display_name ?? '')} target="_blank" rel="noreferrer">WhatsApp</a>}
                  <button type="button" className="btn small danger" onClick={() => revoke(r)}>Cancelar convite</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

/** Regiões que o Exclusive atende (Minha Conta). */
export function Areas({ org }: { org: string }) {
  const [rows, setRows] = useState<Regiao[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [f, setF] = useState({ city: '', region: '' })
  const [edit, setEdit] = useState<Regiao | null>(null)
  const load = () => supabase.from('organization_service_areas').select(REGIAO_COLS).eq('organization_id', org).order('city')
    .then(({ data, error }) => { if (error) setError(errorMessage(error)); setRows((data ?? []) as Regiao[]) })
  useEffect(() => { load() }, [org]) // eslint-disable-line react-hooks/exhaustive-deps

  async function add(e: React.FormEvent) {
    e.preventDefault(); setError(null)
    const { error } = await supabase.from('organization_service_areas').insert({ organization_id: org, city: f.city.trim(), region: f.region.trim() || null })
    if (error) return setError(/duplicate|unique/i.test(error.message) ? 'Essa cidade já está na lista.' : errorMessage(error))
    setF({ city: f.city, region: '' }); load()
  }
  async function remove(a: Regiao) {
    if (a.adjustment_type && !confirm(`Remover ${nomeRegiao(a)}? O ajuste de preço dela também sai. Os horários já marcados não mudam.`)) return
    const { error } = await supabase.from('organization_service_areas').delete().eq('id', a.id)
    if (error) setError(errorMessage(error)); else load()
  }

  return (
    <div className="stack">
      <h2>Cidades que você atende</h2>
      <p className="muted small">BLS Barber Exclusive: os clientes dessas cidades e bairros encontram você na busca “A domicílio”.</p>
      <p className="muted small">Cada cidade pode ter um desconto ou um acréscimo sobre o preço dos serviços. O cliente vê o valor final antes de confirmar.</p>
      {error && <p className="alert">{error}</p>}
      <form className="card stack" onSubmit={add}>
        <div className="grid2">
          <label>Cidade<input required minLength={2} maxLength={80} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
          <label>Bairro (opcional)<input maxLength={80} value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} /></label>
        </div>
        <button className="btn primary">Adicionar cidade</button>
      </form>
      {rows === null && <div className="card skeleton" />}
      <div className="list">
        {rows?.map((a) => (
          <div key={a.id} className="card row">
            <div>{a.city}{a.region ? ` · ${a.region}` : ''}<div className="muted small">{a.adjustment_type ? `${a.adjustment_value < 0 ? 'Desconto' : 'Acréscimo'}: ${rotuloAjuste(a.adjustment_type, a.adjustment_value)}` : 'Preço normal'}</div></div>
            <div className="actions" style={{ marginTop: 0, flexWrap: 'nowrap', flexShrink: 0 }}>
              <button type="button" className="chip" onClick={() => setEdit(a)} aria-label={`Ajustar preço de ${nomeRegiao(a)}`}>Ajustar preço</button>
              <button type="button" className="chip" onClick={() => remove(a)} aria-label={`Remover ${nomeRegiao(a)}`}>Remover</button>
            </div>
          </div>
        ))}
      </div>
      {edit && <AjusteRegiao area={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    </div>
  )
}

/** Desconto ou acréscimo de uma região, em R$ (uma vez por atendimento) ou em %. */
function AjusteRegiao({ area, onClose, onSaved }: { area: Regiao; onClose: () => void; onSaved: () => void }) {
  const [sinal, setSinal] = useState<'nenhum' | 'desconto' | 'acrescimo'>(!area.adjustment_type ? 'nenhum' : area.adjustment_value < 0 ? 'desconto' : 'acrescimo')
  const [tipo, setTipo] = useState<TipoAjuste>(area.adjustment_type ?? 'fixed')
  const [valor, setValor] = useState(area.adjustment_type ? String(Math.abs(area.adjustment_value)) : '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const n = Number(valor)
  const v = sinal === 'desconto' ? -n : n
  const max = tipo === 'fixed' ? 10000 : sinal === 'desconto' ? 100 : 500

  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null)
    const { data, error } = await supabase.from('organization_service_areas')
      .update(sinal === 'nenhum' ? { adjustment_type: null, adjustment_value: 0 } : { adjustment_type: tipo, adjustment_value: v }).eq('id', area.id).select('id')
    setBusy(false)
    if (error || !data?.length) return setError(error ? errorMessage(error) : 'Não foi possível salvar. Só o dono pode mudar o preço da cidade.')
    onSaved()
  }

  return (
    <Modal title={`Preço em ${nomeRegiao(area)}`} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <label>Ajuste
          <select value={sinal} onChange={(e) => setSinal(e.target.value as typeof sinal)}>
            <option value="nenhum">Preço normal</option><option value="desconto">Desconto</option><option value="acrescimo">Acréscimo</option>
          </select>
        </label>
        {sinal !== 'nenhum' && <>
          <div className="grid2">
            <label>Em
              <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoAjuste)}><option value="fixed">Reais (R$)</option><option value="percent">Porcentagem (%)</option></select>
            </label>
            <label>Valor<input required type="number" inputMode="decimal" min="0.01" max={max} step="0.01" value={valor} onChange={(e) => setValor(e.target.value)} /></label>
          </div>
          <p className="muted small">{tipo === 'fixed' ? 'Conta uma vez por atendimento, mesmo com mais de um serviço.' : 'Conta sobre o total dos serviços.'}</p>
          {n > 0 && <p className="note">Exemplo: um serviço de {brl(100)} fica {brl(precosComAjuste({ adjustment_type: tipo, adjustment_value: v }, [100])[0])} nesta cidade.</p>}
        </>}
        <p className="muted small">Vale para os próximos agendamentos. Os que já estão marcados não mudam.</p>
        {error && <p className="alert">{error}</p>}
        <div className="actions"><button className="btn primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button></div>
      </form>
    </Modal>
  )
}
