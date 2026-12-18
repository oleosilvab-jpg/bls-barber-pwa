import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { errorMessage, supabase } from '../lib/supabase'
import type { AccountKind } from '../lib/myOrgs'

type Who = '' | 'owner' | 'team_barber' | 'exclusive'
type Area = { city: string; region: string }

/** Extrai o código de um link de convite colado (…#/convite/CODIGO) ou do próprio código. */
function inviteToken(v: string) {
  const m = v.trim().match(/convite\/([a-f0-9]{16,})/i) ?? v.trim().match(/^([a-f0-9]{16,})$/i)
  return m?.[1] ?? null
}

export default function Register({ fixed }: { fixed?: 'exclusive' } = {}) {
  const { session, refreshMembership } = useAuth()
  const nav = useNavigate()
  const meta = (session?.user.user_metadata ?? {}) as { full_name?: string; name?: string }
  const [who, setWho] = useState<Who>(fixed ?? '')
  const [team, setTeam] = useState<'' | 'solo' | 'team'>('')
  const [attends, setAttends] = useState(true)
  const [invite, setInvite] = useState('')
  const [areas, setAreas] = useState<Area[]>([])
  const [f, setF] = useState({ name: '', city: '', region: '', display: meta.full_name || meta.name || '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const kind: AccountKind | null = who === 'exclusive' ? 'exclusive'
    : who === 'owner' && team === 'solo' ? 'owner_barber'
    : who === 'owner' && team === 'team' ? 'owner_team' : null

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!kind) { setError(who === 'owner' ? 'Diga se você atende sozinho ou tem equipe.' : 'Escolha o seu perfil.'); return }
    setBusy(true); setError(null)
    const extra = areas.filter((a) => a.city.trim().length >= 2).map((a) => ({ city: a.city.trim(), region: a.region.trim() }))
    let { error } = await supabase.rpc('register_organization_v2', {
      p_name: f.name.trim(), p_account_kind: kind, p_city: f.city.trim(), p_region: f.region.trim(),
      p_display_name: f.display.trim(), p_owner_attends: kind === 'owner_team' ? attends : true, p_areas: extra,
    })
    // Banco ainda sem a v2: cadastro antigo.
    if (error && /register_organization_v2|schema cache/i.test(error.message)) {
      ({ error } = await supabase.rpc('register_organization_v1', {
        p_name: f.name.trim(), p_organization_type: kind === 'exclusive' ? 'solo' : 'barbershop',
        p_city: f.city.trim(), p_region: f.region.trim(), p_display_name: f.display.trim(),
      }))
    }
    if (error) { setBusy(false); setError(errorMessage(error)); return }
    await refreshMembership()
    nav('/configurar', { replace: true })
  }

  const option = (value: Who, title: string, text: string) => (
    <button type="button" className={'card selectable' + (who === value ? ' selected' : '')} onClick={() => { setWho(value); setError(null) }}>
      <strong>{title}</strong><small>{text}</small>
    </button>
  )

  return (
    <form className="stack" onSubmit={submit}>
      <div>
        <p className="eyebrow">Passo 1 de 3</p>
        <h1>{fixed ? 'Crie seu perfil no BLS Barber Exclusive' : 'Crie seu perfil no BLS Barber Pro'}</h1>
        <p className="muted">{fixed ? 'Conte onde você atende. Os clientes dessas regiões vão encontrar você.' : 'Escolha o seu perfil. Cada um tem as telas certas para o seu dia a dia.'}</p>
      </div>

      {!fixed && <div className="choice three">
        {option('owner', 'Dono de barbearia', 'Tenho um ponto fixo. Sou o gestor.')}
        {option('team_barber', 'Barbeiro de uma equipe', 'Trabalho na barbearia de alguém.')}
        {option('exclusive', 'Barbeiro a domicílio', 'BLS Barber Exclusive: vou até o cliente.')}
      </div>}

      {who === 'team_barber' && (
        <div className="card stack">
          <strong>Peça o link de convite ao seu gestor</strong>
          <p className="muted small">O dono da barbearia envia o convite pelo BLS Barber Pro. Ao abrir o link, você entra direto na equipe e já fica com a sua agenda.</p>
          <label>Já recebeu? Cole o link aqui
            <input value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="https://…/barbearia/#/convite/…" />
          </label>
          <button type="button" className="btn primary" disabled={!inviteToken(invite)} onClick={() => nav('/convite/' + inviteToken(invite))}>Abrir convite</button>
        </div>
      )}

      {who === 'owner' && (
        <div className="stack tight">
          <strong className="small">Como é a sua barbearia?</strong>
          <div className="choice">
            <button type="button" className={'card selectable' + (team === 'solo' ? ' selected' : '')} onClick={() => setTeam('solo')}>
              <strong>Sou dono e barbeiro</strong><small>Atendo sozinho. Controle de despesas, horários e clientes.</small>
            </button>
            <button type="button" className={'card selectable' + (team === 'team' ? ' selected' : '')} onClick={() => setTeam('team')}>
              <strong>Tenho outros barbeiros</strong><small>Gestor: equipe, comissões e os números de cada barbeiro.</small>
            </button>
          </div>
          {team === 'team' && (
            <label className="check"><input type="checkbox" checked={attends} onChange={(e) => setAttends(e.target.checked)} /> Eu também atendo clientes</label>
          )}
        </div>
      )}

      {(who === 'owner' || who === 'exclusive') && (
        <>
          <label>{who === 'exclusive' ? 'Nome do seu atendimento' : 'Nome da barbearia'}
            <input required minLength={3} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })}
              placeholder={who === 'exclusive' ? 'Ex.: Zé Barber a domicílio' : 'Ex.: Barbearia do Zé'} />
          </label>
          <div className="grid2">
            <label>Cidade<input required maxLength={80} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} placeholder="Ex.: Itajaí" /></label>
            <label>{who === 'exclusive' ? 'Bairro ou região' : 'Bairro'}<input maxLength={80} value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} placeholder="Ex.: Centro" /></label>
          </div>
          {who === 'exclusive' && (
            <div className="stack tight">
              <strong className="small">Outras regiões que você atende</strong>
              {areas.map((a, i) => (
                <div key={i} className="grid2 area-row">
                  <input placeholder="Cidade" value={a.city} onChange={(e) => setAreas(areas.map((x, j) => (j === i ? { ...x, city: e.target.value } : x)))} />
                  <div className="row">
                    <input placeholder="Bairro (opcional)" value={a.region} onChange={(e) => setAreas(areas.map((x, j) => (j === i ? { ...x, region: e.target.value } : x)))} />
                    <button type="button" className="chip" onClick={() => setAreas(areas.filter((_, j) => j !== i))} aria-label="Remover região">✕</button>
                  </div>
                </div>
              ))}
              <button type="button" className="btn small ghost" onClick={() => setAreas([...areas, { city: f.city, region: '' }])}>+ Adicionar região</button>
              <p className="muted small">Os clientes dessas regiões encontram você na busca “A domicílio”.</p>
            </div>
          )}
          <label>Seu nome como profissional
            <input required minLength={2} maxLength={120} value={f.display} onChange={(e) => setF({ ...f, display: e.target.value })} placeholder="Como o cliente vai ver você" />
          </label>
          {error && <p className="alert">{error}</p>}
          <button className="btn primary big" disabled={busy}>{busy ? 'Cadastrando…' : 'Criar meu perfil'}</button>
          <p className="muted small">Você aparece na busca dos clientes depois que a equipe BLS aprovar o cadastro. Enquanto isso, já pode montar tudo.</p>
        </>
      )}
      {!who && error && <p className="alert">{error}</p>}
    </form>
  )
}
