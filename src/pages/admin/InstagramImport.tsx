import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { instagram, MAX_FOTOS, PrecisaConectar, type InstagramPage, type InstagramPhoto, type InstagramResult, type InstagramStatus } from '../../lib/instagram'
import { errorMessage, supabase } from '../../lib/supabase'
import Modal from './Modal'

const fotos = (n: number) => `${n} ${n === 1 ? 'foto' : 'fotos'}`

/** "Trazer do Instagram", em Meus trabalhos. Só aparece para o próprio profissional e enquanto estiver liberado para ele. */
export default function InstagramImport({ org, professionalId: pro, onChange }: { org: string; professionalId: string; onChange: () => Promise<void> }) {
  const [status, setStatus] = useState<InstagramStatus | null>(null)
  const [tela, setTela] = useState<'conectar' | 'escolher' | 'desconectar' | null>(null)
  const [lista, setLista] = useState<InstagramPhoto[] | null>(null)
  const [mais, setMais] = useState<string | null>(null)
  const [temLegenda, setTemLegenda] = useState(true)
  const [marcadas, setMarcadas] = useState<string[]>([])
  const [legendas, setLegendas] = useState(false)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const { pathname } = useLocation()
  const [params, setParams] = useSearchParams()
  const concluindo = useRef(false)

  const lerStatus = useCallback(async () => {
    // Sem a função no banco (ou na demonstração), o botão simplesmente não aparece.
    const { data } = await supabase.rpc('instagram_status_v1', { p_organization_id: org, p_professional_id: pro })
    const s = (data ?? null) as InstagramStatus | null
    setStatus(s)
    return s
  }, [org, pro])

  const fechar = useCallback(() => { if (!busy) { setTela(null); setErro(null) } }, [busy])

  async function rodar(f: () => Promise<void>) {
    setBusy(true); setErro(null)
    try { await f() } catch (e) {
      setErro(errorMessage(e))
      if (e instanceof PrecisaConectar) { setTela('conectar'); await lerStatus() }
    }
    setBusy(false)
  }

  const carregar = (depois?: string) => rodar(async () => {
    const r = await instagram<InstagramPage>('listar', org, pro, { depois })
    setLista((l) => [...(depois ? l ?? [] : []), ...r.fotos])
    setMais(r.mais); setTemLegenda(r.legendas)
  })
  function escolher() {
    setAviso(null); setLista(null); setMais(null); setMarcadas([]); setLegendas(false); setTela('escolher')
    return carregar()
  }

  // Abre a tela e, na volta do Instagram, termina a conexão com o código que veio no endereço (vale uma vez só).
  useEffect(() => {
    const code = params.get('ig_code'), state = params.get('ig_state'), recusado = params.has('ig_recusado')
    if (code || recusado) setParams({}, { replace: true })
    if (concluindo.current) return
    concluindo.current = !!code
    lerStatus().then((s) => {
      if (!s?.available) return
      if (recusado) setAviso('O Instagram não foi conectado.')
      if (code) { setTela('conectar'); rodar(async () => { await instagram('concluir', org, pro, { code, state }); await lerStatus(); await escolher() }) }
    })
  }, [lerStatus]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!status?.available) return null

  const conectar = () => rodar(async () => {
    const volta = `${location.origin}${location.pathname}#${pathname}`
    const { url } = await instagram<{ url: string }>('conectar', org, pro, { volta })
    location.assign(url)
  })
  const trazer = () => rodar(async () => {
    const r = await instagram<InstagramResult>('trazer', org, pro, {
      fotos: marcadas.map((id) => ({ id, caption: legendas ? lista?.find((f) => f.id === id)?.caption ?? null : null })),
    })
    await Promise.all([onChange(), lerStatus()])
    const faltou = r.falhas.length ? r.aviso ?? `${fotos(r.falhas.length)} não ${r.falhas.length === 1 ? 'veio' : 'vieram'}. Tente de novo.` : ''
    if (!r.trazidas && faltou) throw new Error(faltou)
    setAviso(`${fotos(r.trazidas)} do Instagram ${r.trazidas === 1 ? 'entrou' : 'entraram'} na vitrine.${faltou && ' ' + faltou}`)
    setTela(null)
  })
  const desconectar = (apagar: boolean) => rodar(async () => {
    await instagram('desconectar', org, pro, { apagar })
    await Promise.all([apagar ? onChange() : null, lerStatus()])
    setAviso('Instagram desconectado.'); setTela(null)
  })
  const marcar = (id: string) => setMarcadas((m) => m.includes(id) ? m.filter((x) => x !== id) : m.length < MAX_FOTOS ? [...m, id] : m)

  return (
    <>
      <button type="button" className="btn ghost ig-btn" onClick={() => { setAviso(null); setErro(null); if (status.username) escolher(); else setTela('conectar') }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><path d="M17.3 6.7h.01" strokeLinecap="round" /></svg>
        Trazer do Instagram
      </button>
      {status.username && (
        <div className="row">
          <span className="muted small">Instagram conectado: @{status.username}</span>
          <button type="button" className="link small" onClick={() => { setAviso(null); setErro(null); setTela('desconectar') }}>Desconectar</button>
        </div>
      )}
      {aviso && <p className="small" role="status">{aviso}</p>}

      {tela === 'conectar' && (
        <Modal title="Conectar Instagram" onClose={fechar}>
          <div className="stack ig">
            <p>Você entra na sua conta, no site do próprio Instagram, e autoriza o BLS a ver as suas publicações.</p>
            <div className="card stack tight">
              <p className="small"><strong>O BLS vai:</strong> mostrar suas fotos para você escolher quais entram na vitrine.</p>
              <p className="small"><strong>O BLS não vai:</strong> publicar, curtir, ler mensagens nem ver a sua senha.</p>
            </div>
            <details className="small">
              <summary>Sua conta precisa ser profissional. Ver como mudar</summary>
              <p className="muted">No Instagram, abra seu perfil e toque no menu (☰). Em "Tipo de conta e ferramentas", toque em "Mudar para uma conta profissional" e escolha comercial ou criador de conteúdo.</p>
            </details>
            {erro && <p className="alert">{erro}</p>}
            <button type="button" className="btn primary" disabled={busy} onClick={conectar}>{busy ? 'Conectando…' : 'Continuar no Instagram'}</button>
          </div>
        </Modal>
      )}

      {tela === 'escolher' && (
        <Modal title="Escolha as fotos" onClose={fechar}>
          <div className="stack ig">
            <p className="muted small">Só as fotos que você marcar aparecem para os clientes. Até {MAX_FOTOS} por vez.</p>
            {lista === null && busy && <div className="card skeleton" />}
            {lista?.length === 0 && <p className="muted">{mais ? 'Nenhuma foto nas publicações mais novas.' : 'Nenhuma foto encontrada neste Instagram.'}</p>}
            {!!lista?.length && (
              <div className="feed-grid ig-grid">
                {lista.map((f, i) => {
                  const n = marcadas.indexOf(f.id) + 1
                  return (
                    <button key={f.id} type="button" className={f.na_vitrine ? 'usada' : n ? 'on' : ''} aria-pressed={!!n} disabled={f.na_vitrine || busy} onClick={() => marcar(f.id)} aria-label={`Foto ${i + 1}${f.na_vitrine ? ', já na vitrine' : ''}`}>
                      <img src={f.url} alt="" loading="lazy" referrerPolicy="no-referrer" />
                      <span>{f.na_vitrine ? 'Já na vitrine' : n || ''}</span>
                    </button>
                  )
                })}
              </div>
            )}
            {mais && <button type="button" className="link" disabled={busy} onClick={() => carregar(mais)}>Ver mais fotos</button>}
            {temLegenda && !!lista?.length && <label className="check"><input type="checkbox" checked={legendas} onChange={(e) => setLegendas(e.target.checked)} /> Trazer também as legendas</label>}
            <p className="muted small">Se o rosto do cliente aparecer, peça a autorização dele antes de publicar.</p>
            {erro && <p className="alert">{erro}</p>}
            {lista === null && erro
              ? <button type="button" className="btn primary" disabled={busy} onClick={() => carregar()}>Tentar de novo</button>
              : <button type="button" className="btn primary" disabled={busy || !marcadas.length} onClick={trazer}>{busy && marcadas.length ? 'Publicando…' : marcadas.length ? `Publicar ${fotos(marcadas.length)} na vitrine` : 'Marque as fotos'}</button>}
          </div>
        </Modal>
      )}

      {tela === 'desconectar' && (
        <Modal title="Desconectar Instagram" onClose={fechar}>
          <div className="stack ig">
            <p>O BLS deixa de ver as suas publicações. {status.photos ? `${fotos(status.photos)} da vitrine ${status.photos === 1 ? 'veio' : 'vieram'} do Instagram.` : ''}</p>
            {erro && <p className="alert">{erro}</p>}
            <button type="button" className="btn primary" disabled={busy} onClick={() => desconectar(false)}>{status.photos ? 'Desconectar e manter as fotos' : 'Desconectar'}</button>
            {!!status.photos && <button type="button" className="btn danger" disabled={busy} onClick={() => desconectar(true)}>Desconectar e apagar essas fotos</button>}
          </div>
        </Modal>
      )}
    </>
  )
}
