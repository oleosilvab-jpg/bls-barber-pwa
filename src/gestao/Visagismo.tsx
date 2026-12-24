// Visagismo na comanda (diagnóstico e fotos) e no histórico da ficha do cliente, na Gestão.
import { useEffect, useState, type ReactNode } from 'react'
import FotoPrivada from '../lib/FotoPrivada'
import { errorMessage } from '../lib/supabase'
import {
  ESCOLHAS, FOTOS, FOTOS_E_TERMO, TERMO, exportarVisagismo, fotosQueFaltam, imagensDe, prepararFoto, removerFoto, removerVisagismo, respostas, respostasImagens, salvarVisagismo, temSaude, visagismoDaComanda, visagismosDoCliente,
  type Diagnostico, type Imagens, type Slot, type Visagismo,
} from '../lib/visagismo'
import { PARTES, respostasProjeto, type Projeto } from '../lib/projetoVisagismo'
import { PerguntasProjeto } from './ProjetoVisagismo.tsx'
import { ConclusaoDiagnostico, PerguntasDiagnostico } from './Diagnostico.tsx'
import { useVisagismoAtivo } from '../lib/visagismoAtivo'
import type { FormComanda } from './store.ts'
import type { Dados } from './types.ts'
import { Modal, br } from './ui.tsx'

export type FotosNovas = Partial<Record<Slot, { blob: Blob; url: string }>>
/** anexado: incluído nesta comanda. fora: tirado dela, mesmo que já tenha algo salvo na ficha. */
type Rascunho = { diagnostico?: Diagnostico; projeto?: Projeto; fotos: FotosNovas; imagens?: Imagens; saudeAutorizada: boolean; anexado?: boolean; fora?: boolean }
const VAZIO: Rascunho = { fotos: {}, saudeAutorizada: false }
/** O que foi preenchido e ainda não foi salvo, por comanda: sair da tela e voltar não perde as fotos. */
const rascunhos = new Map<string, Rascunho>()

/** As respostas de saúde só ficam guardadas com a autorização do cliente, separada da escolha das fotos. */
export const faltaAutorizarSaude = (d: Diagnostico, registro: Visagismo | null) => temSaude(d) && !registro?.health_consent_at

/** Visagismo da comanda aberta: entra quando a pessoa inclui, com a ferramenta ligada em Minha Conta. Sem orgId (demonstração) fica desligado. */
export function useVisagismo(orgId: string | undefined, d: Dados, form: FormComanda) {
  const comandaId = form.id ?? ''
  const [carga, setCarga] = useState<{ id: string; registro: Visagismo | null; ultimo?: Visagismo; erro?: string } | null>(null)
  const [tentativa, setTentativa] = useState(0)
  const [, redesenhar] = useState(0)
  const ativo = useVisagismoAtivo(orgId)
  const rasc = rascunhos.get(comandaId) ?? VAZIO
  const anexado = !!orgId && !!rasc.anexado
  const jaExiste = d.comandas.some((c) => c.id === comandaId)
  const buscar = !!orgId && !!comandaId && (anexado || jaExiste)

  const clienteId = form.clienteId, clienteAppId = d.clientes.find((c) => c.id === clienteId)?.appId

  useEffect(() => {
    if (!buscar) return
    let vivo = true
    // Sem registro nesta comanda, a escolha das imagens começa pela do último atendimento.
    visagismoDaComanda(orgId!, comandaId).then(async (registro) => ({ registro, ultimo: registro || !clienteId ? undefined : (await visagismosDoCliente(orgId!, clienteId, clienteAppId))[0] })).then(
      (r) => { if (vivo) setCarga({ id: comandaId, ...r }) },
      (e) => { if (vivo) setCarga({ id: comandaId, registro: null, erro: errorMessage(e) }) })
    return () => { vivo = false }
  }, [buscar, orgId, comandaId, clienteId, clienteAppId, tentativa])

  const atual = carga?.id === comandaId ? carga : null
  const registro = atual?.registro ?? null
  const visivel = !rasc.fora && (anexado || !!registro)
  const exigido = !rasc.fora && (anexado || (ativo && !!registro))
  const mudar = (p: Partial<Rascunho>) => { rascunhos.set(comandaId, { ...(rascunhos.get(comandaId) ?? VAZIO), ...p }); redesenhar((n) => n + 1) }
  const diagnostico = rasc.diagnostico ?? registro?.diagnosis ?? {}
  const projeto = rasc.projeto ?? registro?.project ?? {}
  const profissional = d.barbeiros.find((b) => b.id === form.barbeiroId)?.nome ?? ''
  const temFotoNova = Object.keys(rasc.fotos).length > 0
  const imagens = rasc.imagens ?? imagensDe(registro ?? atual?.ultimo ?? null)
  const autorizarSaude = faltaAutorizarSaude(diagnostico, registro)
  const mudou = !!rasc.diagnostico || !!rasc.projeto || !!rasc.imagens || temFotoNova
    || (!!registro && (registro.mgmt_client_id !== form.clienteId || registro.attended_on !== form.data || (registro.professional_name ?? '') !== profissional))

  const falta: string[] = []
  if (exigido) {
    if (!atual) falta.push('carregar o visagismo')
    else if (atual.erro) falta.push('carregar o visagismo (toque em Tentar de novo)')
    else {
      if (!diagnostico.servico) falta.push('escolher o serviço do visagismo')
      const semFoto = fotosQueFaltam(imagens, rasc.fotos, registro?.photos ?? {})
      if (semFoto.length) falta.push(`fotos do visagismo (${semFoto.join(', ')})`)
      if (autorizarSaude && !rasc.saudeAutorizada) falta.push('marcar a autorização das respostas de saúde')
    }
  }

  return {
    visivel, exigido, podeIncluir: ativo && !visivel, registro, erro: anexado ? atual?.erro : undefined, carregando: anexado && !atual, rasc, mudar, diagnostico, projeto, imagens, autorizarSaude, falta, jaExiste,
    mudou: (anexado || !!registro) && !!atual && !atual.erro && mudou,
    /** Parte do rascunho atual, não do desenhado na tela: duas fotos escolhidas em sequência não se atropelam. */
    porFoto(slot: Slot, blob: Blob) {
      const fotos = rascunhos.get(comandaId)?.fotos ?? {}
      if (fotos[slot]) URL.revokeObjectURL(fotos[slot].url)
      mudar({ fotos: { ...fotos, [slot]: { blob, url: URL.createObjectURL(blob) } } })
    },
    incluir: () => mudar({ anexado: true, fora: false }),
    /** Tira da comanda o que não foi salvo. O que já está na ficha continua lá. */
    tirar() {
      for (const f of Object.values(rasc.fotos)) URL.revokeObjectURL(f.url)
      rascunhos.set(comandaId, { ...VAZIO, fora: !!registro })
      redesenhar((n) => n + 1)
    },
    tentarDeNovo: () => { setCarga(null); setTentativa((n) => n + 1) },
    async salvar() {
      if (!form.clienteId) throw new Error('Escolha o cliente antes de salvar o visagismo.')
      if (autorizarSaude && !rasc.saudeAutorizada) throw new Error('Marque que o cliente autorizou guardar as respostas de saúde.')
      const novo = await salvarVisagismo(orgId!, {
        comandaId, clienteId: form.clienteId, clienteAppId: d.clientes.find((c) => c.id === form.clienteId)?.appId, data: form.data, profissional, diagnostico,
        fotos: Object.fromEntries(Object.entries(rasc.fotos).map(([s, f]) => [s, f.blob])), imagens, saudeAutorizada: rasc.saudeAutorizada, projeto: rasc.projeto,
      })
      for (const f of Object.values(rasc.fotos)) URL.revokeObjectURL(f.url)
      if (rasc.fora) rascunhos.set(comandaId, { ...VAZIO, fora: true }); else rascunhos.delete(comandaId)
      setCarga({ id: comandaId, registro: novo })
    },
  }
}

/** O diagnóstico, as fotos, o projeto e a autorização. Na comanda aparece tudo; na tela Visagismo, uma parte por vez. */
export function CamposVisagismo({ parte, diagnostico, mudarDiagnostico, projeto, mudarProjeto, novas, salvas, porFoto, imagens, escolherImagens, autorizarSaude, saudeAutorizada, marcarSaude, falhou, children }: {
  parte?: 'diagnostico' | 'projeto'; diagnostico: Diagnostico; mudarDiagnostico: (p: Diagnostico) => void; projeto: Projeto; mudarProjeto: (p: Projeto) => void
  novas: FotosNovas; salvas: Visagismo['photos']; porFoto: (slot: Slot, blob: Blob) => void
  imagens: Imagens; escolherImagens: (i: Imagens) => void; autorizarSaude: boolean; saudeAutorizada: boolean; marcarSaude: (v: boolean) => void; falhou: (e: string) => void; children?: ReactNode
}) {
  async function escolher(slot: Slot, f: File | undefined) {
    if (!f) return
    try { porFoto(slot, await prepararFoto(f, slot)) } catch (e) { falhou(errorMessage(e)) }
  }
  const fotos = (quais: 'Antes' | 'Depois' | 'Termo') => (
      <div className="g-fotos g-fotos3">
        {(quais === 'Termo' ? [TERMO] : FOTOS.filter(([, rot]) => rot.startsWith(quais))).map(([slot, rot]) => {
          const nova = novas[slot], salva = salvas[slot]
          return (
            <label key={slot} className="g-foto">
              <span>{rot}</span>
              {nova ? <img src={nova.url} alt={rot} /> : salva ? <FotoPrivada path={salva} alt={rot} /> : <i aria-hidden="true">+</i>}
              <small>{nova || salva ? 'Trocar foto' : 'Adicionar foto'}</small>
              <input type="file" accept="image/*" aria-label={rot} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void escolher(slot, f) }} />
            </label>
          )
        })}
      </div>
  )
  const trocarImagem = (k: keyof Imagens) => {
    if (k === 'arquivo' && imagens.arquivo && FOTOS.some(([s]) => salvas[s]) && !confirm('As fotos de arquivo já salvas serão apagadas de vez quando você salvar. Continuar?')) return
    escolherImagens({ ...imagens, [k]: !imagens[k] })
  }
  return (
    <>
      {parte !== 'projeto' && <>
        <PerguntasDiagnostico d={diagnostico} mudar={mudarDiagnostico} />
        <ConclusaoDiagnostico d={diagnostico} mudar={mudarDiagnostico} />
        <section className="g-diag" aria-label="Autorização de imagens">
          <h4>Autorização de imagens</h4>
          <p className="g-sub">Marque só o que o cliente aceitar. Vale também para os próximos atendimentos, até ele mudar de ideia.</p>
          {ESCOLHAS.map(([k, rot, texto]) => (
            <div key={k} className="g-aceite">
              <button type="button" className={imagens[k] ? 'active' : ''} aria-pressed={imagens[k]} onClick={() => trocarImagem(k)}>{imagens[k] ? '✓ ' : ''}Cliente aceita {rot.toLowerCase()}</button>
              <p className="g-sub">{texto}</p>
            </div>
          ))}
        </section>
        {imagens.arquivo ? fotos('Antes') : <p className="g-sub">Sem o arquivamento, o diagnóstico é salvo sem fotos.</p>}
        <section className="g-diag" aria-label="Termo assinado"><h4>Termo assinado (opcional)</h4><p className="g-sub">Se o cliente assinou o papel, fotografe a folha inteira. Ela fica só com a barbearia, fora do PDF e da conta do cliente.</p>{fotos('Termo')}</section>
      </>}
      {parte !== 'diagnostico' && <>
        <section className="g-diag" aria-label="Projeto"><h4>Projeto: fotos do depois</h4><p className="g-sub">{imagens.arquivo ? 'Tire assim que terminar o atendimento.' : 'O cliente não aceitou o arquivamento das fotos. O projeto segue sem elas.'}</p>{imagens.arquivo && fotos('Depois')}</section>
        <PerguntasProjeto p={projeto} servico={diagnostico.servico} mudar={mudarProjeto} />
      </>}
      <p className="g-sub"><b>Informe ao cliente:</b> as fotos de arquivo, as respostas do diagnóstico, inclusive as de saúde, e o projeto ficam salvos no dossiê e no cadastro dele. Na barbearia, podem ver o dono, o gestor e os profissionais com permissão que tiverem horário com ele. Se ele for menor de 18 anos, quem autoriza é o responsável. O dossiê também pode ser liberado na conta dele no app.</p>
      {autorizarSaude && (
        <label className="g-label g-check"><input type="checkbox" checked={saudeAutorizada} onChange={(e) => marcarSaude(e.target.checked)} /> <span>O cliente foi informado e autorizou guardar as respostas de saúde</span></label>
      )}
      {children}
    </>
  )
}

export function VisagismoComanda({ v, ocupado, say }: { v: ReturnType<typeof useVisagismo>; ocupado: boolean; say: (s: string, erro?: boolean) => void }) {
  const [salvando, setSalvando] = useState(false)
  if (v.podeIncluir) return <div className="g-actions"><button onClick={v.incluir}>+ visagismo</button></div>
  if (!v.visivel) return null
  return (
    <div className="g-box g-visagismo" role="group" aria-label="Visagismo">
      <h3>Visagismo</h3>
      {v.carregando && <p className="g-sub">Carregando…</p>}
      {v.erro && <p className="g-status err" role="alert">Não consegui carregar o visagismo: {v.erro} <button onClick={v.tentarDeNovo}>Tentar de novo</button></p>}
      {!v.carregando && !v.erro && (
        <CamposVisagismo diagnostico={v.diagnostico} mudarDiagnostico={(p) => v.mudar({ diagnostico: { ...v.diagnostico, ...p } })}
          projeto={v.projeto} mudarProjeto={(p) => v.mudar({ projeto: { ...v.projeto, ...p } })}
          novas={v.rasc.fotos} salvas={v.registro?.photos ?? {}} porFoto={v.porFoto} falhou={(e) => say(e, true)}
          imagens={v.imagens} escolherImagens={(imagens) => v.mudar({ imagens })} autorizarSaude={v.autorizarSaude} saudeAutorizada={v.rasc.saudeAutorizada} marcarSaude={(saudeAutorizada) => v.mudar({ saudeAutorizada })}>
          <p className="g-sub">{v.exigido && 'Com o arquivamento marcado, as 6 fotos são obrigatórias para finalizar. '}O dossiê em PDF é gerado depois, na tela Visagismo.</p>
        </CamposVisagismo>
      )}
      <div className="g-actions">
        {v.jaExiste && v.mudou && <button disabled={ocupado || salvando} onClick={async () => {
          setSalvando(true)
          try { await v.salvar(); say('Visagismo salvo na ficha do cliente.') } catch (e) { say(errorMessage(e), true) }
          setSalvando(false)
        }}>{salvando ? 'Salvando…' : 'Salvar só o visagismo'}</button>}
        <button disabled={ocupado || salvando} onClick={() => {
          if (!v.mudou || confirm('Tirar o visagismo desta comanda? O que você preencheu e ainda não salvou será perdido.')) v.tirar()
        }}>Tirar da comanda</button>
      </div>
      {v.registro && <p className="g-sub">Tirar da comanda não apaga o que já foi salvo na ficha do cliente.</p>}
    </div>
  )
}

/** Histórico detalhado na ficha do cliente da Gestão, com exportação e remoção. */
export function HistoricoVisagismo({ orgId, cliente, ro }: { orgId: string; cliente: Dados['clientes'][number]; ro: boolean }) {
  const [lista, setLista] = useState<Visagismo[] | null>(null)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [grande, setGrande] = useState<{ path: string; rot: string } | null>(null)
  const [remover, setRemover] = useState<{ v: Visagismo; slot?: Slot } | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let vivo = true
    visagismosDoCliente(orgId, cliente.id, cliente.appId).then((l) => { if (vivo) setLista(l) }, (e) => { if (vivo) setErro(errorMessage(e)) })
    return () => { vivo = false }
  }, [orgId, cliente.id, cliente.appId, tick])
  async function fazer(f: () => Promise<void>) {
    setOcupado(true); setErro('')
    try { await f(); setRemover(null) } catch (e) { setErro(errorMessage(e)) }
    setOcupado(false)
  }
  if (!erro && !lista?.length) return null
  return (
    <section aria-label="Histórico de visagismo">
      <h3>Visagismo</h3>
      {erro && <p className="g-status err" role="alert">{erro}</p>}
      {!!lista?.length && <button disabled={ocupado} onClick={() => fazer(() => exportarVisagismo(cliente.nome, lista))}>{ocupado ? 'Aguarde…' : 'Exportar visagismo'}</button>}
      {lista?.map((v) => (
        <div className="g-box g-visagismo" key={v.id}>
          <b>{br(v.attended_on)}{v.professional_name ? ` · ${v.professional_name}` : ''}</b>
          <dl>{[...respostas(v.diagnosis), ...respostasImagens(imagensDe(v))].map(([rot, t]) => <div key={rot}><dt>{rot}</dt><dd>{t}</dd></div>)}</dl>
          {PARTES.map(([parte, titulo]) => { const r = respostasProjeto(v.project, v.diagnosis.servico, parte); return r.length > 0 && <section key={parte}><h4>Projeto: {titulo.toLowerCase()}</h4><dl>{r.map(([rot, t]) => <div key={rot}><dt>{rot}</dt><dd>{t}</dd></div>)}</dl></section> })}
          <div className="g-fotos">
            {FOTOS_E_TERMO.map(([slot, rot]) => v.photos[slot] && (
              <div className="g-foto" key={slot}>
                <span>{rot}</span>
                <button className="g-foto-ver" aria-label={`Ampliar ${rot}`} onClick={() => setGrande({ path: v.photos[slot]!, rot })}><FotoPrivada path={v.photos[slot]!} alt={rot} /></button>
                {!ro && <button className="g-danger" onClick={() => setRemover({ v, slot })}>Remover</button>}
              </div>
            ))}
          </div>
          {!ro && <div className="g-actions"><button className="g-danger" onClick={() => setRemover({ v })}>Remover este visagismo</button></div>}
        </div>
      ))}
      <Modal title={grande?.rot ?? 'Foto'} open={!!grande} onClose={() => setGrande(null)}>{grande && <FotoPrivada className="g-foto-grande" path={grande.path} alt={grande.rot} />}</Modal>
      <Modal title={remover?.slot ? 'Remover foto' : 'Remover visagismo'} open={!!remover} onClose={() => { if (!ocupado) setRemover(null) }}>
        <p>{remover?.slot ? 'A foto será apagada de vez da ficha e do dossiê do cliente.' : 'O diagnóstico, o projeto e as fotos deste atendimento serão apagados de vez, também da conta do cliente.'} A comanda não muda. Se precisar de uma cópia, exporte antes.</p>
        {erro && <p className="g-status err" role="alert">{erro}</p>}
        <button className="g-danger" disabled={ocupado} onClick={() => fazer(async () => {
          const r = remover!
          if (r.slot) await removerFoto(r.v, r.slot); else await removerVisagismo(r.v)
          setTick((n) => n + 1)
        })}>{ocupado ? 'Removendo…' : 'Confirmar remoção'}</button>
      </Modal>
    </section>
  )
}
