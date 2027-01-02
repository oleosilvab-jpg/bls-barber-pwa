import { useCallback, useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import { deletePost, publishPost, showcaseUrl, type ShowcasePost } from '../../lib/showcase'
import InstagramImport from './InstagramImport'
import Modal from './Modal'
import ProfileCard from './ProfileCard'

type Pro = { id: string; display_name: string; user_id: string | null }

/** Meus trabalhos: fotos que o cliente vê na vitrine. Com professionalId (barbeiro da equipe), só a própria vitrine. */
export default function MyShowcase({ org, professionalId }: { org: string; professionalId?: string }) {
  const [pros, setPros] = useState<Pro[] | null>(professionalId ? [] : null)
  const [chosen, setChosen] = useState<string | null>(professionalId ?? null)
  const [posts, setPosts] = useState<ShowcasePost[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ file: File; url: string } | null>(null)
  const [open, setOpen] = useState<ShowcasePost | null>(null)
  const [caption, setCaption] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (professionalId) { setChosen(professionalId); return }
    let alive = true
    Promise.all([
      supabase.from('professionals').select('id, display_name, user_id').eq('organization_id', org).eq('active', true).order('display_name'),
      supabase.auth.getSession(),
    ]).then(([{ data, error }, { data: s }]) => {
      if (!alive) return
      if (error) setError(errorMessage(error))
      const list = (data ?? []) as Pro[]
      setPros(list)
      setChosen((list.find((p) => p.user_id === s.session?.user.id) ?? list[0])?.id ?? null)
    })
    return () => { alive = false }
  }, [org, professionalId])

  const load = useCallback(async (stale: () => boolean = () => false) => {
    if (!chosen) return
    const { data, error } = await supabase.rpc('list_my_showcase_v1', { p_organization_id: org, p_professional_id: chosen })
    if (stale()) return // trocou de profissional enquanto carregava
    if (error) setError(errorMessage(error))
    setPosts((data ?? []) as ShowcasePost[])
  }, [org, chosen])
  useEffect(() => { let old = false; setPosts(null); load(() => old); return () => { old = true } }, [load])

  useEffect(() => () => { if (draft) URL.revokeObjectURL(draft.url) }, [draft])

  const close = useCallback(() => { if (!busy) { setDraft(null); setOpen(null); setError(null) } }, [busy])

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(null)
    try { await action(); setDraft(null); setOpen(null); await load() } catch (e) { setError(errorMessage(e)) }
    setBusy(false)
  }
  const publish = () => run(() => publishPost(org, chosen!, draft!.file, caption))
  const saveCaption = () => run(async () => {
    const { error } = await supabase.rpc('update_showcase_caption_v1', { p_post_id: open!.id, p_caption: caption })
    if (error) throw error
  })
  const remove = () => { if (confirm('Apagar esta foto da vitrine?')) run(() => deletePost(open!)) }

  const captionField = (
    <label>Legenda (opcional)
      <textarea rows={2} maxLength={300} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Ex.: Degradê baixo com barba desenhada" />
    </label>
  )

  return (
    <div className="stack">
      <div>
        <h2>Meus trabalhos</h2>
        <p className="muted small">Estas fotos aparecem para o cliente quando ele escolhe você no app.</p>
      </div>
      {pros && pros.length > 1 && (
        <div className="chips">
          {pros.map((p) => <button key={p.id} type="button" className={'chip' + (p.id === chosen ? ' on' : '')} onClick={() => setChosen(p.id)}>{p.display_name}</button>)}
        </div>
      )}
      {error && !draft && !open && <p className="alert">{error}</p>}
      {pros?.length === 0 && !professionalId && !error && <p className="muted">Nenhum profissional ativo. Cadastre quem atende para publicar os trabalhos.</p>}

      {chosen && (professionalId || pros!.length > 1) && <ProfileCard key={chosen} org={org} professionalId={chosen} />}
      {chosen && (
        <>
          <label className="btn primary">
            Publicar foto
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setCaption(''); setError(null); setDraft({ file: f, url: URL.createObjectURL(f) }) } }} />
          </label>
          <InstagramImport key={'ig' + chosen} org={org} professionalId={chosen} onChange={load} />
          {posts === null && <div className="card skeleton" />}
          {posts?.length === 0 && <p className="muted">Sua vitrine está vazia. Publique o primeiro trabalho.</p>}
          <div className="feed-grid">
            {posts?.map((p) => (
              <button key={p.id} type="button" onClick={() => { setCaption(p.caption ?? ''); setError(null); setOpen(p) }} aria-label={p.caption ? `Editar: ${p.caption}` : 'Editar foto'}>
                <img src={showcaseUrl(p.image_path)} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        </>
      )}

      {draft && (
        <Modal title="Publicar foto" onClose={close}>
          <img className="feed-photo" src={draft.url} alt="Prévia da foto" />
          {captionField}
          <p className="muted small">Se o rosto do cliente aparecer, peça a autorização dele antes de publicar.</p>
          {error && <p className="alert">{error}</p>}
          <button type="button" className="btn primary" disabled={busy} onClick={publish}>{busy ? 'Publicando…' : 'Publicar na vitrine'}</button>
        </Modal>
      )}
      {open && (
        <Modal title="Editar foto" onClose={close}>
          <img className="feed-photo" src={showcaseUrl(open.image_path)} alt={open.caption ?? 'Trabalho publicado'} />
          {captionField}
          {error && <p className="alert">{error}</p>}
          <div className="actions">
            <button type="button" className="btn primary" disabled={busy} onClick={saveCaption}>Salvar legenda</button>
            <button type="button" className="btn danger" disabled={busy} onClick={remove}>Apagar foto</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
