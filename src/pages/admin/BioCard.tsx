import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'

const MAX = 200

/** Bio: texto curto que o cliente lê junto da foto e do nome. */
export default function BioCard({ org, exclusive }: { org: string; exclusive: boolean }) {
  const [saved, setSaved] = useState<string | null>(null)
  const [bio, setBio] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setSaved(null)
    supabase.from('organizations').select('bio').eq('id', org).maybeSingle().then(({ data, error }) => {
      if (!alive || error) return
      const b = (data as { bio: string | null } | null)?.bio ?? ''
      setSaved(b); setBio(b)
    })
    return () => { alive = false }
  }, [org])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null); setDone(false)
    const next = bio.trim()
    const { error } = await supabase.from('organizations').update({ bio: next || null }).eq('id', org)
    setBusy(false)
    if (error) return setError(errorMessage(error))
    setSaved(next); setBio(next); setDone(true)
  }

  if (saved === null) return null
  return (
    <form className="card stack" onSubmit={save}>
      <label>{exclusive ? 'Sobre você' : 'Sobre a barbearia'}
        <textarea rows={3} maxLength={MAX} value={bio} onChange={(e) => { setDone(false); setBio(e.target.value) }}
          placeholder={exclusive ? 'Ex.: Barbeiro há 10 anos, especialista em degradê e barba. Atendo na sua casa com hora marcada.' : 'Ex.: Barbearia de bairro desde 2015, com especialistas em degradê e barba.'} />
      </label>
      <p className="muted small">O cliente lê este texto ao lado da sua foto. {bio.length}/{MAX}</p>
      {error && <p className="alert">{error}</p>}
      {done && <p className="note">Texto salvo.</p>}
      <button className="btn primary" disabled={busy || bio.trim() === saved}>{busy ? 'Salvando…' : 'Salvar texto'}</button>
    </form>
  )
}
