import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import { CATEGORIAS_AULA, linkYoutube, nomeCategoria, youtubeId, type Aula } from '../../lib/aulas'
import PlayerYoutube from '../../lib/PlayerYoutube'
import Modal from '../../pages/admin/Modal'

type AulaAdm = Aula & { position: number; published: boolean }
type Form = { id?: string; title: string; description: string; category: Aula['category']; link: string; position: string; published: boolean }

const erroAula = (e: { code?: string }) => (e.code === '23505' ? 'Este vídeo já está cadastrado em outra aula.' : errorMessage(e))

/** Cadastro das videoaulas (links do YouTube) que os assinantes assistem na aba Gestão. */
export default function Aulas() {
  const [rows, setRows] = useState<AulaAdm[] | null>(null)
  const [edit, setEdit] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => supabase.from('video_lessons').select('id, title, description, category, youtube_id, position, published').order('position').order('created_at')
    .then(({ data, error }) => { if (error) setError(errorMessage(error)); setRows((data ?? []) as AulaAdm[]) })
  useEffect(() => { load() }, [])

  const video = edit ? youtubeId(edit.link) : null
  const abrir = (f: Form) => { setError(null); setEdit(f) }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!edit) return
    if (!video) { setError('Cole o link de um vídeo do YouTube.'); return }
    const payload = { title: edit.title.trim(), description: edit.description.trim() || null, category: edit.category, youtube_id: video, position: Number(edit.position) || 0, published: edit.published }
    setBusy(true); setError(null)
    const { data, error } = edit.id
      ? await supabase.from('video_lessons').update(payload).eq('id', edit.id).select('id')
      : await supabase.from('video_lessons').insert(payload).select('id')
    setBusy(false)
    if (error || !data?.length) { setError(error ? erroAula(error) : 'A aula não foi salva. Atualize a página e tente de novo.'); return }
    setEdit(null); load()
  }

  async function remove() {
    if (!edit?.id || !confirm(`Excluir a aula "${edit.title}"? Ela sai da biblioteca dos assinantes. O vídeo continua no YouTube.`)) return
    setBusy(true); setError(null)
    const { data, error } = await supabase.from('video_lessons').delete().eq('id', edit.id).select('id')
    setBusy(false)
    if (error || !data?.length) { setError(error ? errorMessage(error) : 'Não foi possível excluir a aula.'); return }
    setEdit(null); load()
  }

  return (
    <div className="stack">
      <div className="row"><h2>Videoaulas</h2><button className="btn small primary" onClick={() => abrir({ title: '', description: '', category: 'app', link: '', position: String(Math.min(9999, Math.max(0, ...(rows ?? []).map((r) => r.position)) + 1)), published: true })}>+ Nova aula</button></div>
      <p className="muted small">Só donos e gestores com a mensalidade em dia veem as aulas, na aba Gestão. No YouTube, deixe o vídeo como “Não listado”: quem tiver o link direto ainda consegue assistir.</p>
      {error && !edit && <p className="alert">{error}</p>}
      {rows === null && <div className="card skeleton" />}
      {rows?.length === 0 && !error && <p className="muted">Nenhuma aula ainda. Toque em “Nova aula” para cadastrar a primeira.</p>}
      {CATEGORIAS_AULA.map(([cat, nome]) => {
        const aulas = rows?.filter((r) => r.category === cat) ?? []
        return aulas.length > 0 && (
          <section key={cat} className="stack tight">
            <h2>{nome}</h2>
            <div className="list">
              {aulas.map((r) => (
                <button key={r.id} className={'card row selectable' + (r.published ? '' : ' off')} onClick={() => abrir({ id: r.id, title: r.title, description: r.description ?? '', category: r.category, link: linkYoutube(r.youtube_id), position: String(r.position), published: r.published })}>
                  <div><strong>{r.title}</strong><div className="muted small">{r.published ? 'Publicada' : 'Rascunho'} · ordem {r.position}</div></div>
                  <span className="btn small">Editar</span>
                </button>
              ))}
            </div>
          </section>
        )
      })}
      {edit && (
        <Modal title={edit.id ? 'Editar aula' : 'Nova aula'} onClose={() => setEdit(null)}>
          <form className="stack" onSubmit={save}>
            <label>Link do YouTube<input required inputMode="url" placeholder="https://youtu.be/…" value={edit.link} onChange={(e) => { setError(null); setEdit({ ...edit, link: e.target.value }) }} /></label>
            {edit.link.trim() && !video && <p className="muted small">Este link não é de um vídeo do YouTube.</p>}
            {video && <PlayerYoutube id={video} titulo="Prévia do vídeo" />}
            <label>Título<input required maxLength={120} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></label>
            <label>Descrição (opcional)<textarea rows={3} maxLength={1000} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label>
            <div className="grid2">
              <label>Categoria<select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value as Aula['category'] })}>{CATEGORIAS_AULA.map(([k]) => <option key={k} value={k}>{nomeCategoria(k)}</option>)}</select></label>
              <label>Ordem<input type="number" min="0" max="9999" step="1" inputMode="numeric" value={edit.position} onChange={(e) => setEdit({ ...edit, position: e.target.value })} /></label>
            </div>
            <label className="check"><input type="checkbox" checked={edit.published} onChange={(e) => setEdit({ ...edit, published: e.target.checked })} /> Publicada para os assinantes</label>
            {error && <p className="alert">{error}</p>}
            <div className="actions"><button className="btn primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancelar</button></div>
            {edit.id && <button type="button" className="btn danger" disabled={busy} onClick={remove}>Excluir aula</button>}
          </form>
        </Modal>
      )}
    </div>
  )
}
