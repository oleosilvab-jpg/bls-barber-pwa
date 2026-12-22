import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { DEFAULT_PERMISSIONS, errorMessage, PERMISSIONS, type MySalon } from '../lib'
import Hours from './Hours'
import { Err, Modal } from './ui'

type Member = { kind: 'member' | 'invite'; id: string; role: string; status: string; display_name: string | null; email: string | null; professional_id: string | null; expires_at: string | null; token: string | null }

const inviteLink = (token: string) => `${location.origin}/salon/#/convite/${token}`

export default function Team({ salon }: { salon: MySalon }) {
  const orgId = salon.organization_id
  const [list, setList] = useState<Member[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [inv, setInv] = useState<{ name: string; email: string; perms: Record<string, boolean> } | null>(null)
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null)
  const [hours, setHours] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('list_team_v1', { p_organization_id: orgId })
    if (error) setErr(errorMessage(error))
    setList((data ?? []) as Member[])
  }, [orgId])
  useEffect(() => { load() }, [load])

  async function invite() {
    if (!inv) return
    setBusy(true); setErr(null)
    const { data, error } = await supabase.rpc('create_salon_invite_v1', { p_organization_id: orgId, p_display_name: inv.name, p_email: inv.email.trim() || null, p_permissions: inv.perms })
    setBusy(false)
    if (error) { setErr(errorMessage(error)); return }
    setCreated({ name: inv.name, token: (data as { token: string }).token }); setInv(null); load()
  }
  async function revoke(id: string) {
    const { error } = await supabase.rpc('revoke_invite_v1', { p_invite_id: id })
    if (error) setErr(errorMessage(error)); load()
  }

  const members = (list ?? []).filter((m) => m.kind === 'member')
  const invites = (list ?? []).filter((m) => m.kind === 'invite')

  if (hours) return (
    <div className="stack">
      <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setHours(null)}>Voltar para a equipe</button>
      <Hours orgId={orgId} professionalId={hours.id} name={hours.name} canEdit canBlock />
    </div>
  )

  return (
    <div className="stack">
      <div className="row wrap"><h1>Equipe</h1><button className="btn accent" onClick={() => { setErr(null); setInv({ name: '', email: '', perms: { ...DEFAULT_PERMISSIONS } }) }}>Convidar profissional</button></div>
      <Err e={err} />
      {list === null ? <div className="card sk" /> : (
        <div className="stack tight">
          {members.map((m) => (
            <div key={m.id} className="card row wrap">
              <div>
                <h3>{m.display_name ?? m.email}</h3>
                <p className="small muted">{m.role === 'owner' ? 'Dona(o) do salão' : m.role === 'admin' ? 'Gestor(a)' : 'Profissional'}{m.status !== 'active' ? ' · pausado' : ''}{m.email ? ` · ${m.email}` : ''}</p>
              </div>
              {m.professional_id && <button className="btn sm" onClick={() => setHours({ id: m.professional_id!, name: m.display_name ?? '' })}>Horários e bloqueios</button>}
            </div>
          ))}
          {invites.length > 0 && <h2>Convites pendentes</h2>}
          {invites.map((m) => (
            <div key={m.id} className="card stack tight">
              <div className="row"><h3>{m.display_name}</h3><span className="badge pending">Convite</span></div>
              {m.email && <p className="small muted">Só para {m.email}</p>}
              <div className="actions">
                <button className="btn sm" onClick={() => navigator.clipboard?.writeText(inviteLink(m.token!))}>Copiar link</button>
                <button className="btn sm danger" onClick={() => revoke(m.id)}>Cancelar convite</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {created && (
        <Modal title="Convite criado" onClose={() => setCreated(null)}>
          <p>Envie este link para {created.name}. Ao abrir, ela(e) entra ou cria a conta e passa a fazer parte da equipe.</p>
          <input readOnly value={inviteLink(created.token)} onFocus={(e) => e.target.select()} />
          <div className="actions">
            <button className="btn" onClick={() => navigator.clipboard?.writeText(inviteLink(created.token))}>Copiar link</button>
            <a className="btn accent" href={'https://wa.me/?text=' + encodeURIComponent(`Olá! Este é o seu convite para a equipe do ${salon.name} no BLS Salon PRO: ${inviteLink(created.token)}`)} target="_blank" rel="noreferrer">Enviar pelo WhatsApp</a>
          </div>
        </Modal>
      )}
      {inv && (
        <Modal title="Convidar profissional" onClose={() => setInv(null)}>
          <label>Nome<input value={inv.name} maxLength={120} onChange={(e) => setInv({ ...inv, name: e.target.value })} /></label>
          <label>E-mail (opcional: só este e-mail poderá aceitar)<input type="email" value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} /></label>
          <h3>O que ela(e) pode fazer</h3>
          {PERMISSIONS.map((p) => (
            <label key={p.key} className="inline"><input type="checkbox" checked={!!inv.perms[p.key]} onChange={(e) => setInv({ ...inv, perms: { ...inv.perms, [p.key]: e.target.checked } })} />{p.label}</label>
          ))}
          <p className="small muted">Cada profissional só vê a própria agenda e os próprios clientes.</p>
          <Err e={err} />
          <button className="btn primary block" disabled={busy || inv.name.trim().length < 2} onClick={invite}>{busy ? 'Criando…' : 'Criar convite'}</button>
        </Modal>
      )}
    </div>
  )
}
