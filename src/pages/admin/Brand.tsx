import { useEffect, useState } from 'react'
import { logoUrl } from '../../lib/catalog'
import { errorMessage, supabase } from '../../lib/supabase'

type Plan = { code: string; name: string; description: string | null; features: string[] }
type Sub = { plan_code: string; status: string; plans: Plan | null }
type Brand = { display_name: string; logo_path: string | null; primary_color: string; secondary_color: string }

const STATUS: Record<string, string> = { trial: 'em teste', active: 'ativo', past_due: 'pagamento pendente', cancelled: 'cancelado' }

/** Plano contratado e personalização da marca (White Label). */
export default function BrandPage({ org }: { org: string }) {
  const [sub, setSub] = useState<Sub | null>(null)
  const [plans, setPlans] = useState<Plan[]>([])
  const [b, setB] = useState<Brand>({ display_name: '', logo_path: null, primary_color: '#c9a24b', secondary_color: '#e0bd6a' })
  const [exists, setExists] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('organization_subscriptions').select('plan_code, status, plans(code, name, description, features)')
      .eq('organization_id', org).maybeSingle().then(({ data }) => setSub(data as unknown as Sub))
    supabase.from('plans').select('code, name, description, features').order('sort_order')
      .then(({ data }) => setPlans((data ?? []) as Plan[]))
    supabase.from('organization_branding').select('display_name, logo_path, primary_color, secondary_color')
      .eq('organization_id', org).maybeSingle().then(({ data }) => {
        if (!data) return
        setExists(true)
        setB({ display_name: data.display_name ?? '', logo_path: data.logo_path, primary_color: data.primary_color ?? '#c9a24b', secondary_color: data.secondary_color ?? '#e0bd6a' })
      })
  }, [org])

  const active = sub && ['trial', 'active'].includes(sub.status)
  const canBrand = !!active && !!sub?.plans?.features.includes('custom_branding')

  async function upload(file: File) {
    if (file.size > 1024 * 1024) { setError('O logotipo precisa ter até 1 MB.'); return }
    const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as Record<string, string>)[file.type]
    if (!ext) { setError('Use uma imagem PNG, JPG ou WEBP.'); return }
    setBusy(true); setError(null)
    const path = `${org}/logo-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('org-logos').upload(path, file, { contentType: file.type, upsert: false })
    setBusy(false)
    if (error) { setError(errorMessage(error)); return }
    setB({ ...b, logo_path: path })
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null); setMsg(null)
    const row = { display_name: b.display_name.trim() || null, logo_path: b.logo_path, primary_color: b.primary_color, secondary_color: b.secondary_color }
    const { error } = exists
      ? await supabase.from('organization_branding').update({ ...row, updated_at: new Date().toISOString() }).eq('organization_id', org)
      : await supabase.from('organization_branding').insert({ organization_id: org, ...row })
    setBusy(false)
    if (error) { setError(errorMessage(error)); return }
    setExists(true); setMsg('Marca salva. Os clientes já veem sua identidade na página de agendamento.')
  }

  return (
    <div className="stack">
      <h2>Plano e marca</h2>
      <div className="card stack tight">
        <strong>Seu plano: {sub?.plans?.name ?? '…'}</strong>
        {sub && <span className="muted small">Situação: {STATUS[sub.status] ?? sub.status}</span>}
        {sub?.plans?.description && <p className="muted small">{sub.plans.description}</p>}
      </div>

      {!canBrand && (
        <div className="card stack tight">
          <strong>Sua marca no app</strong>
          <p className="muted small">Com o plano {plans.find((p) => p.features.includes('custom_branding'))?.name ?? 'White Label'}, os clientes agendam vendo o nome, o logotipo e as cores da sua barbearia, num endereço próprio. Fale com a equipe BLS para contratar.</p>
        </div>
      )}

      {canBrand && (
        <form className="card stack" onSubmit={save}>
          <label>Nome exibido para os clientes
            <input maxLength={80} value={b.display_name} onChange={(e) => setB({ ...b, display_name: e.target.value })} placeholder="Deixe em branco para usar o nome cadastrado" />
          </label>
          <div className="stack tight">
            <span className="small">Logotipo (PNG, JPG ou WEBP, até 1 MB)</span>
            {b.logo_path && <img className="logo-preview" src={logoUrl(b.logo_path)!} alt="Logotipo atual" />}
            <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </div>
          <div className="swatch">
            <label className="swatch">Cor principal<input type="color" value={b.primary_color} onChange={(e) => setB({ ...b, primary_color: e.target.value })} /></label>
            <label className="swatch">Cor de destaque<input type="color" value={b.secondary_color} onChange={(e) => setB({ ...b, secondary_color: e.target.value })} /></label>
          </div>
          {error && <p className="alert">{error}</p>}
          {msg && <p className="note">{msg}</p>}
          <button className="btn primary" disabled={busy}>Salvar marca</button>
        </form>
      )}
      {!canBrand && error && <p className="alert">{error}</p>}
    </div>
  )
}
