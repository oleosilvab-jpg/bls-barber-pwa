import { useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import { logoPublicUrl, setOrgLogo, useOrgLogo } from '../../lib/orgLogo'

const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

/** Logo do estabelecimento: aparece num quadradinho no cabeçalho do app, antes do nome BLS Barber. */
export default function LogoCard({ org }: { org: string }) {
  const path = useOrgLogo(org)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const url = logoPublicUrl(path)

  async function save(next: string | null) {
    const { error } = await supabase.rpc('set_org_logo_v1', { p_organization_id: org, p_logo_path: next })
    if (error) throw error
    if (path && path !== next) await supabase.storage.from('org-logos').remove([path]) // o arquivo antigo não fica guardado
    setOrgLogo(org, next)
  }

  async function upload(file: File) {
    setError(null)
    const ext = TYPES[file.type]
    if (!ext) return setError('Use uma imagem PNG, JPG ou WEBP.')
    if (file.size > 1024 * 1024) return setError('A imagem precisa ter até 1 MB.')
    setBusy(true)
    const next = `${org}/header-${Date.now()}.${ext}`
    try {
      const up = await supabase.storage.from('org-logos').upload(next, file, { contentType: file.type, upsert: false })
      if (up.error) throw up.error
      await save(next)
    } catch (e) { setError(errorMessage(e as Error)) }
    setBusy(false)
  }

  async function remove() {
    if (!confirm('Tirar a logo do cabeçalho?')) return
    setBusy(true); setError(null)
    try { await save(null) } catch (e) { setError(errorMessage(e as Error)) }
    setBusy(false)
  }

  return (
    <section className="card stack tight">
      <strong>Logo</strong>
      <div className="row logo-row">
        <div className="logo-box">{url ? <img src={url} alt="Logo" /> : <span className="muted small">Sem logo</span>}</div>
        <div className="stack tight">
          <p className="muted small">Aparece no canto superior do app e para o cliente, ao lado do nome. Use uma imagem quadrada (PNG, JPG ou WEBP, até 1 MB).</p>
          <div className="actions">
            <label className={'btn small' + (busy ? ' disabled' : '')}>
              {busy ? 'Enviando…' : url ? 'Trocar logo' : 'Enviar logo'}
              <input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={busy}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f) }} />
            </label>
            {url && <button type="button" className="btn small ghost" disabled={busy} onClick={remove}>Tirar</button>}
          </div>
        </div>
      </div>
      {error && <p className="alert">{error}</p>}
    </section>
  )
}
