import { useEffect, useState } from 'react'
import Avatar from '../../lib/Avatar'
import { errorMessage, supabase } from '../../lib/supabase'
import { removeProPhoto, saveProPhoto, showcaseUrl } from '../../lib/showcase'

const MAX = 200
type Profile = { display_name: string; photo_path: string | null; bio: string | null }

/** Foto e apresentação do barbeiro na seção Equipe que o cliente vê. */
export default function ProfileCard({ org, professionalId }: { org: string; professionalId: string }) {
  const [saved, setSaved] = useState<Profile | null>(null)
  const [bio, setBio] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    supabase.from('professionals').select('display_name, photo_path, bio').eq('id', professionalId).maybeSingle().then(({ data, error }) => {
      if (!alive || error || !data) return
      const p = data as unknown as Profile
      setSaved(p); setBio(p.bio ?? '')
    })
    return () => { alive = false }
  }, [professionalId])

  async function run(message: string, action: () => Promise<Partial<Profile>>) {
    setBusy(true); setError(null); setDone(null)
    try {
      const patch = await action()
      setSaved((s) => s && { ...s, ...patch }); setDone(message)
    } catch (e) { setError(errorMessage(e)) }
    setBusy(false)
  }
  const upload = (file: File) => run('Foto salva.', async () => ({ photo_path: await saveProPhoto(org, professionalId, file, saved!.photo_path) }))
  const remove = () => {
    if (confirm('Tirar esta foto?')) run('Foto retirada.', async () => { await removeProPhoto(professionalId, saved!.photo_path!); return { photo_path: null } })
  }
  const saveBio = (e: React.FormEvent) => {
    e.preventDefault()
    run('Texto salvo.', async () => {
      const next = bio.trim()
      const { error } = await supabase.rpc('set_professional_bio_v1', { p_professional_id: professionalId, p_bio: next })
      if (error) throw error
      setBio(next)
      return { bio: next || null }
    })
  }

  if (!saved) return null
  return (
    <form className="card stack" onSubmit={saveBio}>
      <strong>Foto e apresentação</strong>
      <div className="feed-head">
        <Avatar url={saved.photo_path && showcaseUrl(saved.photo_path)} name={saved.display_name} />
        <div className="stack tight">
          <p className="muted small">O cliente vê esta foto e este texto na equipe da barbearia, ao escolher o barbeiro.</p>
          <div className="actions">
            <label className={'btn small' + (busy ? ' disabled' : '')}>
              {saved.photo_path ? 'Trocar foto' : 'Enviar foto'}
              <input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={busy}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f) }} />
            </label>
            {saved.photo_path && <button type="button" className="btn small ghost" disabled={busy} onClick={remove}>Tirar</button>}
          </div>
        </div>
      </div>
      <label>Sobre {saved.display_name}
        <textarea rows={3} maxLength={MAX} value={bio} onChange={(e) => { setDone(null); setBio(e.target.value) }}
          placeholder="Ex.: Barbeiro há 10 anos, especialista em degradê e barba." />
      </label>
      <p className="muted small">{bio.length}/{MAX}</p>
      {error && <p className="alert">{error}</p>}
      {done && <p className="note">{done}</p>}
      <button className="btn primary" disabled={busy || bio.trim() === (saved.bio ?? '')}>{busy ? 'Salvando…' : 'Salvar texto'}</button>
    </form>
  )
}
