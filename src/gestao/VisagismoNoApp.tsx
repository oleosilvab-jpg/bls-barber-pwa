// Ferramenta Visagismo na tela inicial do app: escolhe o cliente e preenche, sem comanda e sem serviço.
import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import './gestao.css'
import { errorMessage, supabase } from '../lib/supabase'
import { fmtPhone } from '../lib/format'
import {
  fotosQueFaltam, imagensDe, novoIdAvulso, respostas, resumosVisagismo, salvarVisagismo, ultimosVisagismos, type Diagnostico, type Imagens, type Visagismo,
} from '../lib/visagismo'
import DossieVisagismo from '../lib/DossieVisagismo'
import { contaDoCliente, gerarDossie, liberarDossie, type ContaDoCliente } from '../lib/dossie'
import { projetoDoServico, type Projeto } from '../lib/projetoVisagismo'
import ClientForm from '../pages/admin/ClientForm'
import { CamposVisagismo, faltaAutorizarSaude, type FotosNovas } from './Visagismo.tsx'
import { DateField, Field, br, options } from './ui.tsx'

type Cliente = { id: string; name: string; phone: string | null }
type Aba = 'diagnostico' | 'projeto' | 'dossie'
const ABAS: [Aba, string][] = [['diagnostico', 'Diagnóstico'], ['projeto', 'Projeto'], ['dossie', 'Dossiê']]
type Ficha = {
  registro: Visagismo | null
  /** Chave do registro: o ID da comanda ou um ID avulso. Fica igual ao tentar salvar de novo, para não duplicar. */
  chave: string
  cliente: { id: string; appId?: string; nome: string } | null
  data: string; profissional: string; diagnostico: Diagnostico; projeto: Projeto; fotos: FotosNovas; imagens: Imagens; saudeAutorizada: boolean; mudou: boolean
  aba: Aba
}
/** Ficha ainda não salva, por barbearia: ir para a agenda e voltar não perde as fotos. */
const rascunhos = new Map<string, Ficha>()
const SEM_CADASTRO = 'Cliente só na Gestão'

export default function VisagismoNoApp({ org, loja, profissionalId }: { org: string; loja: string; profissionalId?: string | null }) {
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [profs, setProfs] = useState<{ id: string; display_name: string }[]>([])
  const [lista, setLista] = useState<(Visagismo & { nome: string })[] | null>(null)
  const [ficha, setFicha] = useState<Ficha | null>(() => rascunhos.get(org) ?? null)
  const [busca, setBusca] = useState('')
  const [novoCliente, setNovoCliente] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => { if (ficha) rascunhos.set(org, ficha); else rascunhos.delete(org) }, [org, ficha])
  const carregar = useCallback(async () => {
    try {
      const [l, r] = await Promise.all([ultimosVisagismos(org), resumosVisagismo(org)])
      const nomes = new Map(r.map((x) => [x.id, x.client_name]))
      setLista(l.map((v) => ({ ...v, nome: nomes.get(v.id) ?? SEM_CADASTRO })))
    } catch (e) { setErro(errorMessage(e)) }
  }, [org])
  useEffect(() => {
    void carregar()
    supabase.from('clients').select('id, name, phone').eq('organization_id', org).is('deleted_at', null).order('name').limit(1000)
      .then(({ data, error }) => { if (error) setErro(errorMessage(error)); else setClientes(data as Cliente[]) })
    supabase.from('professionals').select('id, display_name').eq('organization_id', org).eq('active', true).order('display_name')
      .then(({ data }) => setProfs(data ?? []))
  }, [org, carregar])

  // Veio do lembrete do atendimento: abre um registro novo com as respostas da última vez, para tirar fotos atuais.
  const loc = useLocation(), nav = useNavigate()
  const atualizar = (loc.state as { atualizar?: { id: string; nome: string; data: string } } | null)?.atualizar
  useEffect(() => {
    if (!atualizar || !lista) return
    nav('.', { replace: true, state: null })
    if (ficha?.mudou) { setErro(`Há um visagismo ainda não salvo${ficha.cliente ? ` de ${ficha.cliente.nome}` : ''}. Salve ou saia dele antes de atualizar as fotos de ${atualizar.nome}.`); return }
    const doDia = lista.find((v) => v.client_id === atualizar.id && v.attended_on === atualizar.data), ultimo = lista.find((v) => v.client_id === atualizar.id)
    if (doDia) return abrir(doDia, 'diagnostico')
    abrir()
    setFicha((f) => f && { ...f, cliente: { id: atualizar.id, appId: atualizar.id, nome: atualizar.nome }, data: atualizar.data, diagnostico: ultimo?.diagnosis ?? {}, imagens: imagensDe(ultimo ?? null) })
  }, [atualizar, lista]) // eslint-disable-line react-hooks/exhaustive-deps

  const mudar = (p: Partial<Ficha>) => setFicha((f) => f && { ...f, ...p, mudou: true })
  function abrir(v?: Visagismo & { nome: string }, aba: Aba = !v ? 'diagnostico' : v.dossier_at ? 'dossie' : 'projeto') {
    setMsg(null); setErro(null); setBusca('')
    setFicha(v
      ? { registro: v, chave: v.comanda_id, cliente: { id: v.mgmt_client_id, appId: v.client_id ?? undefined, nome: v.nome }, data: v.attended_on, profissional: v.professional_name ?? '', diagnostico: v.diagnosis, projeto: v.project, fotos: {}, imagens: imagensDe(v), saudeAutorizada: false, mudou: false, aba }
      : { registro: null, chave: novoIdAvulso(), cliente: null, data: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), profissional: (profs.find((p) => p.id === profissionalId) ?? profs[0])?.display_name ?? '', diagnostico: {}, projeto: {}, fotos: {}, imagens: imagensDe(null), saudeAutorizada: false, mudou: false, aba })
    window.scrollTo(0, 0)
  }
  function fechar() {
    for (const f of Object.values(ficha?.fotos ?? {})) URL.revokeObjectURL(f.url)
    setFicha(null); setErro(null); setBusca('')
    window.scrollTo(0, 0)
  }
  const escolher = (c: { id: string; name: string }) => { mudar({ cliente: { id: c.id, appId: c.id, nome: c.name }, imagens: imagensDe(lista?.find((v) => v.client_id === c.id) ?? null) }); setBusca('') }

  const temFotoNova = !!ficha && Object.keys(ficha.fotos).length > 0
  const autorizarSaude = !!ficha && faltaAutorizarSaude(ficha.diagnostico, ficha.registro)
  const vazia = !!ficha && !ficha.registro && !temFotoNova && !respostas(ficha.diagnostico).length
  const falta = !ficha ? '' : !ficha.cliente ? 'escolha o cliente' : !ficha.diagnostico.servico ? 'escolha o serviço (cabelo, cabelo e barba ou barba)' : vazia ? 'preencha um campo ou adicione uma foto' : autorizarSaude && !ficha.saudeAutorizada ? 'marque a autorização das respostas de saúde' : ''

  async function salvar(gerar = false) {
    if (!ficha?.cliente) return
    setSalvando(true); setErro(null); setMsg(null)
    try {
      let novo = ficha.registro
      if (ficha.mudou || !novo || novo.allow_archive === null) {
        novo = await salvarVisagismo(org, {
          comandaId: ficha.chave, clienteId: ficha.cliente.id, clienteAppId: ficha.cliente.appId, data: ficha.data, profissional: ficha.profissional, diagnostico: ficha.diagnostico,
          fotos: Object.fromEntries(Object.entries(ficha.fotos).map(([s, f]) => [s, f.blob])), imagens: ficha.imagens, saudeAutorizada: ficha.saudeAutorizada, projeto: ficha.projeto,
        })
      }
      rascunhos.delete(org) // vale mesmo se a pessoa já saiu desta tela
      for (const f of Object.values(ficha.fotos)) URL.revokeObjectURL(f.url)
      setFicha({ ...ficha, registro: novo, diagnostico: novo.diagnosis, projeto: novo.project, fotos: {}, imagens: imagensDe(novo), saudeAutorizada: false, mudou: false, aba: 'projeto' })
      if (gerar) {
        await gerarDossie(novo.id)
        setFicha((f) => f && { ...f, aba: 'dossie', registro: { ...f.registro!, dossier_at: f.registro!.dossier_at ?? new Date().toISOString() } })
      } else setMsg(ficha.aba === 'diagnostico' ? 'Diagnóstico salvo. Depois do atendimento, abra o projeto para completar. Pode sair: ele fica na lista.' : 'Projeto salvo.')
      window.scrollTo(0, 0)
      await carregar()
    } catch (e) { setErro(errorMessage(e)) }
    setSalvando(false)
  }

  const faltaPdf = ficha ? [...fotosQueFaltam(ficha.imagens, ficha.fotos, ficha.registro?.photos ?? {}), ...(Object.keys(projetoDoServico(ficha.projeto, ficha.diagnostico.servico)).length ? [] : ['ficha do projeto'])] : []
  const termo = busca.trim().toLowerCase(), numeros = termo.replace(/\D/g, '')
  if (!ficha) {
    const achados = (lista ?? []).filter((v) => v.nome.toLowerCase().includes(termo))
    return (
      <div className="stack">
        <h1>Visagismo</h1>
        {msg && <p className="note" role="status">{msg}</p>}
        {erro && <p className="alert">{erro}</p>}
        <button className="btn primary" onClick={() => abrir()}>Novo visagismo</button>
        {lista === null && !erro && <div className="card skeleton" />}
        {!!lista?.length && <input type="search" aria-label="Buscar registro" placeholder="Buscar pelo cliente" value={busca} onChange={(e) => setBusca(e.target.value)} />}
        {lista && !achados.length && <p className="muted small">{lista.length ? 'Nenhum registro encontrado.' : 'Nenhum visagismo registrado ainda.'}</p>}
        <div className="list">
          {achados.slice(0, 50).map((v) => {
            const semFoto = fotosQueFaltam(imagensDe(v), v.photos), falta = [...semFoto, ...(Object.keys(v.project).length ? [] : ['ficha do projeto'])]
            return (
              <button key={v.id} type="button" className="card row selectable" style={{ textAlign: 'left' }} onClick={() => abrir(v)}>
                <div style={{ flex: 1 }}><strong>{v.nome}</strong><div className="muted small">{br(v.attended_on)}{v.professional_name ? ` · ${v.professional_name}` : ''}{falta.length ? <><br />Falta: {falta.join(', ')}</> : ''}</div></div>
                <span className="badge">{v.dossier_at ? 'Dossiê pronto' : falta.length ? 'Incompleto' : 'Gerar PDF'}</span>
              </button>
            )
          })}
        </div>
        {achados.length > 50 && <p className="muted small">Mostrando os 50 mais recentes. Busque pelo nome para achar os outros.</p>}
        {!!lista?.length && <p className="muted small">Para exportar ou remover, abra a ficha do cliente na Gestão.</p>}
      </div>
    )
  }

  const sugestoes = clientes.filter((c) => c.name.toLowerCase().includes(termo) || (numeros.length > 2 && c.phone?.replace(/\D/g, '').includes(numeros))).slice(0, 6)
  return (
    <div className="stack">
      <button className="link left" disabled={salvando} onClick={() => { if (!ficha.mudou || confirm('Sair sem salvar? O que você preencheu será perdido.')) fechar() }}>← Visagismo</button>
      <h1>{ficha.registro ? 'Visagismo do cliente' : 'Novo visagismo'}</h1>
      {ficha.registro && <div className="actions" role="group" aria-label="Partes do visagismo">{ABAS.map(([k, rot]) =>
        <button key={k} type="button" className={'btn small' + (ficha.aba === k ? ' primary' : '')} aria-pressed={ficha.aba === k} disabled={salvando || (k === 'dossie' && !ficha.registro?.dossier_at)} onClick={() => { setMsg(null); setFicha((f) => f && { ...f, aba: k }) }}>{rot}</button>)}</div>}
      {msg && <p className="note" role="status">{msg}</p>}
      {ficha.cliente
        ? <div className="card row"><div style={{ flex: 1 }}><span className="muted small">Cliente</span><br /><strong>{ficha.cliente.nome}</strong></div>{!ficha.registro && <button className="btn small" onClick={() => mudar({ cliente: null })}>Trocar</button>}</div>
        : (
          <div className="card stack">
            <label>Cliente<input type="search" placeholder="Nome ou telefone" autoComplete="off" value={busca} onChange={(e) => setBusca(e.target.value)} /></label>
            {termo && sugestoes.map((c) => <button key={c.id} type="button" className="btn ghost" onClick={() => escolher(c)}>{c.name}{c.phone ? ` · ${fmtPhone(c.phone)}` : ''}</button>)}
            {termo && !sugestoes.length && <p className="muted small">Nenhum cliente encontrado.</p>}
            <button type="button" className="btn" onClick={() => setNovoCliente(true)}>+ Novo cliente</button>
          </div>
        )}
      {ficha.aba === 'dossie' && ficha.registro ? <>
        <LiberarParaCliente key={ficha.registro.id} id={ficha.registro.id} />
        {ficha.mudou && <p className="alert">Há mudanças ainda não salvas. Salve no Projeto para elas entrarem no dossiê.</p>}
        {erro && <p className="alert" role="alert">{erro}</p>}
        <DossieVisagismo d={{ ...ficha.registro, shop: loja, client_name: ficha.cliente?.nome ?? '' }} />
      </> : <>
      <div className="gestao g-embed g-visagismo">
        {ficha.aba === 'diagnostico' && <div className="g-grid2">
          <DateField label="Data do atendimento" value={ficha.data} onChange={(data) => { if (data) mudar({ data }) }} />
          <Field label="Profissional"><select value={ficha.profissional} onChange={(e) => mudar({ profissional: e.target.value })}>{options([...new Set([...profs.map((p) => p.display_name), ficha.profissional])].filter(Boolean).map((n) => ({ v: n, l: n })), 'Selecionar')}</select></Field>
        </div>}
        <CamposVisagismo parte={ficha.aba === 'projeto' ? 'projeto' : 'diagnostico'} projeto={ficha.projeto} mudarProjeto={(p) => setFicha((f) => f && { ...f, mudou: true, projeto: { ...f.projeto, ...p } })} diagnostico={ficha.diagnostico} mudarDiagnostico={(p) => setFicha((f) => f && { ...f, mudou: true, diagnostico: { ...f.diagnostico, ...p } })}
          novas={ficha.fotos} salvas={ficha.registro?.photos ?? {}} falhou={setErro}
          porFoto={(slot, blob) => setFicha((f) => f && { ...f, mudou: true, fotos: { ...f.fotos, [slot]: { blob, url: URL.createObjectURL(blob) } } })}
          imagens={ficha.imagens} escolherImagens={(imagens) => mudar({ imagens })} autorizarSaude={autorizarSaude} saudeAutorizada={ficha.saudeAutorizada} marcarSaude={(saudeAutorizada) => mudar({ saudeAutorizada })}>
          <p className="g-sub">{ficha.aba === 'projeto' ? 'O PDF junta o diagnóstico, o projeto e as fotos autorizadas.' : 'O projeto fica para depois do atendimento.'}</p>
        </CamposVisagismo>
      </div>
      {erro && <p className="alert" role="alert">{erro}</p>}
      {falta && <p className="muted small">Para salvar, {falta}.</p>}
      {ficha.aba === 'projeto' && !!faltaPdf.length && <p className="muted small">Para gerar o PDF, falta: {faltaPdf.join(', ')}.</p>}
      <button className={'btn' + (ficha.aba === 'projeto' ? '' : ' primary')} disabled={salvando || !!falta || !ficha.mudou} onClick={() => salvar()}>{salvando ? 'Salvando…' : ficha.aba === 'projeto' ? 'Salvar projeto' : 'Salvar diagnóstico'}</button>
      {ficha.aba === 'projeto' && <button className="btn primary" disabled={salvando || !!falta || !!faltaPdf.length} onClick={() => salvar(true)}>Gerar PDF</button>}
      </>}
      {novoCliente && <ClientForm org={org} onClose={() => setNovoCliente(false)} onSaved={(c) => {
        setNovoCliente(false)
        setClientes((l) => (l.some((x) => x.id === c.id) ? l : [...l, c]))
        escolher(c)
      }} />}
    </div>
  )
}

/** O telefone da conta não é confirmado: o dono ou gestor confere o e-mail com o cliente antes de liberar. */
function LiberarParaCliente({ id }: { id: string }) {
  const [c, setC] = useState<ContaDoCliente | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    contaDoCliente(id).then((x) => { if (vivo) setC(x) }, (e) => { if (vivo) setErro(errorMessage(e)) })
    return () => { vivo = false }
  }, [id])
  const conta = c?.account
  async function mudar(liberar: boolean) {
    if (!liberar && !confirm('Tirar os dossiês de visagismo da conta deste cliente? Eles continuam na ficha dele aqui.')) return
    setOcupado(true); setErro(null)
    try { setC(await liberarDossie(id, conta!.user_id, liberar)) } catch (e) {
      setErro(errorMessage(e))
      await contaDoCliente(id).then(setC, () => {})
    }
    setOcupado(false)
  }
  if (!c && !erro) return <div className="card skeleton" />
  return (
    <section className={(conta?.released ? 'note' : 'card') + ' stack tight'} aria-label="Conta do cliente">
      {c && !conta && <div>{c.in_app ? 'Este cliente ainda não tem conta no app. Quando ele tiver, volte aqui para liberar o dossiê. Enquanto isso, baixe o PDF e entregue a ele.' : 'Este cliente está só na Gestão, sem cadastro no app. Baixe o PDF e entregue a ele.'}</div>}
      {conta && <>
        <div>{conta.released ? 'O cliente já vê o dossiê em Minha Conta, no app dele.' : 'Conta do app ligada a este cliente:'}</div>
        <div><strong>{conta.name}</strong><div className="muted small" style={{ overflowWrap: 'anywhere' }}>{conta.email}</div></div>
        {!conta.released && <div className="muted small">{conta.confirmed ? 'Confira o e-mail com o cliente antes de liberar. Ele vai ver as fotos, as respostas e o projeto. Os próximos dossiês aparecem sozinhos.' : 'O cliente ainda não confirmou este e-mail. Peça para ele confirmar e volte aqui.'}</div>}
        {conta.released
          ? <button type="button" className="btn small" disabled={ocupado} onClick={() => mudar(false)}>Tirar da conta do cliente</button>
          : <button type="button" className="btn primary" disabled={ocupado || !conta.confirmed} onClick={() => mudar(true)}>{ocupado ? 'Liberando…' : 'Liberar para o cliente'}</button>}
      </>}
      {erro && <p className="alert" role="alert">{erro}</p>}
    </section>
  )
}
