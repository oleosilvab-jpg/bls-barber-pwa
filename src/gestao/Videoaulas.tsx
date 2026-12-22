// Biblioteca de videoaulas dos assinantes. O banco confere o papel e a mensalidade antes de entregar a lista.
import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../lib/supabase'
import { CATEGORIAS_AULA, capaYoutube, type Aula } from '../lib/aulas'
import PlayerYoutube from '../lib/PlayerYoutube'
import { Modal } from './ui.tsx'

export default function Videoaulas({ orgId }: { orgId: string }) {
  const [aulas, setAulas] = useState<Aula[] | null>(null)
  const [erro, setErro] = useState('')
  const [cat, setCat] = useState('')
  const [ver, setVer] = useState<Aula | null>(null)

  useEffect(() => {
    let vivo = true
    supabase.rpc('list_video_lessons_v1', { p_organization_id: orgId }).then(({ data, error }) => {
      if (!vivo) return
      if (error) setErro(errorMessage(error)); else setAulas((data ?? []) as Aula[])
    })
    return () => { vivo = false }
  }, [orgId])

  const comAulas = CATEGORIAS_AULA.filter(([k]) => aulas?.some((a) => a.category === k))
  return (
    <>
      <h2>Videoaulas</h2>
      <p className="g-sub">Aulas para assinantes BLS: uso do app, gestão, técnicas de corte, vendas e marketing.</p>
      {erro && <p className="g-status err" role="alert">{erro}</p>}
      {!erro && aulas === null && <p className="g-sub">Carregando as aulas…</p>}
      {aulas?.length === 0 && <p className="g-evidence">As primeiras aulas aparecem aqui assim que forem publicadas.</p>}
      {comAulas.length > 1 && (
        <div className="g-chips" role="group" aria-label="Categoria">
          <button className={cat ? '' : 'active'} aria-pressed={!cat} onClick={() => setCat('')}>Todas</button>
          {comAulas.map(([k, nome]) => <button key={k} className={cat === k ? 'active' : ''} aria-pressed={cat === k} onClick={() => setCat(k)}>{nome}</button>)}
        </div>
      )}
      {comAulas.filter(([k]) => !cat || cat === k).map(([k, nome]) => (
        <section key={k} aria-label={nome}>
          <h3>{nome}</h3>
          <div className="g-aulas">
            {aulas!.filter((a) => a.category === k).map((a) => (
              <button key={a.id} className="g-aula" onClick={() => setVer(a)}>
                <img src={capaYoutube(a.youtube_id)} alt="" loading="lazy" />
                <strong>{a.title}</strong>
                {a.description && <small>{a.description}</small>}
              </button>
            ))}
          </div>
        </section>
      ))}
      <Modal title={ver?.title ?? 'Aula'} open={!!ver} onClose={() => setVer(null)}>
        {ver && <div style={{ marginTop: 12 }}><PlayerYoutube id={ver.youtube_id} titulo={ver.title} />{ver.description && <p style={{ whiteSpace: 'pre-line' }}>{ver.description}</p>}</div>}
      </Modal>
    </>
  )
}
