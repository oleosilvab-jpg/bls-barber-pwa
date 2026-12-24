// Ferramenta Visagismo na tela inicial do app: escolhe o cliente e preenche, sem comanda e sem serviço.
import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import './gestao.css'
import { errorMessage, supabase } from '../lib/supabase'
import { fmtPhone } from '../lib/format'
import {
  fotosQueFaltam, novoIdAvulso, respostas, resumosVisagismo, salvarVisagismo, ultimosVisagismos, type Diagnostico, type Visagismo,
} from '../lib/visagismo'
import ClientForm from '../pages/admin/ClientForm'
import { CamposVisagismo, faltaAutorizar, type FotosNovas } from './Visagismo.tsx'
import { DateField, Field, br, options } from './ui.tsx'

type Cliente = { id: string; name: string; phone: string | null }
type Ficha = {
  registro: Visagismo | null
  /** Chave do registro: o ID da comanda ou um ID avulso. Fica igual ao tentar salvar de novo, para não duplicar. */
  chave: string
  cliente: { id: string; appId?: string; nome: string } | null
  data: string; profissional: string; diagnostico: Diagnostico; fotos: FotosNovas; autorizado: boolean; mudou: boolean
}
/** Ficha ainda não salva, por barbearia: ir para a agenda e voltar não perde as fotos. */
const rascunhos = new Map<string, Ficha>()
const SEM_CADASTRO = 'Cliente só na Gestão'

export default function VisagismoNoApp({ org, profissionalId }: { org: string; profissionalId?: string | null }) {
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
    if (doDia) return abrir(doDia)
    abrir()
    setFicha((f) => f && { ...f, cliente: { id: atualizar.id, appId: atualizar.id, nome: atualizar.nome }, data: atualizar.data, diagnostico: ultimo?.diagnosis ?? {} })
  }, [atualizar, lista]) // eslint-disable-line react-hooks/exhaustive-deps

  const mudar = (p: Partial<Ficha>) => setFicha((f) => f && { ...f, ...p, mudou: true })
  function abrir(v?: Visagismo & { nome: string }) {
    setMsg(null); setErro(null); setBusca('')
    setFicha(v
      ? { registro: v, chave: v.comanda_id, cliente: { id: v.mgmt_client_id, appId: v.client_id ?? undefined, nome: v.nome }, data: v.attended_on, profissional: v.professional_name ?? '', diagnostico: v.diagnosis, fotos: {}, autorizado: false, mudou: false }
      : { registro: null, chave: novoIdAvulso(), cliente: null, data: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), profissional: (profs.find((p) => p.id === profissionalId) ?? profs[0])?.display_name ?? '', diagnostico: {}, fotos: {}, autorizado: false, mudou: false })
    window.scrollTo(0, 0)
  }
  function fechar() {
    for (const f of Object.values(ficha?.fotos ?? {})) URL.revokeObjectURL(f.url)
    setFicha(null); setErro(null); setBusca('')
    window.scrollTo(0, 0)
  }
  const escolher = (c: { id: string; name: string }) => { mudar({ cliente: { id: c.id, appId: c.id, nome: c.name } }); setBusca('') }

  const temFotoNova = !!ficha && Object.keys(ficha.fotos).length > 0
  const pedirAutorizacao = !!ficha && faltaAutorizar(ficha.diagnostico, temFotoNova, ficha.registro)
  const vazia = !!ficha && !ficha.registro && !temFotoNova && !respostas(ficha.diagnostico).length
  const falta = !ficha ? '' : !ficha.cliente ? 'escolha o cliente' : !ficha.diagnostico.servico ? 'escolha o serviço (cabelo, cabelo e barba ou barba)' : vazia ? 'preencha um campo ou adicione uma foto' : pedirAutorizacao && !ficha.autorizado ? 'marque a autorização do cliente' : ''

  async function salvar() {
    if (!ficha?.cliente) return
    setSalvando(true); setErro(null)
    try {
      const novo = await salvarVisagismo(org, {
        comandaId: ficha.chave, clienteId: ficha.cliente.id, clienteAppId: ficha.cliente.appId, data: ficha.data, profissional: ficha.profissional, diagnostico: ficha.diagnostico,
        fotos: Object.fromEntries(Object.entries(ficha.fotos).map(([s, f]) => [s, f.blob])), autorizado: ficha.autorizado, atual: ficha.registro,
      })
      rascunhos.delete(org) // vale mesmo se a pessoa já saiu desta tela
      const semFoto = fotosQueFaltam(novo.photos)
      setMsg(`Visagismo de ${ficha.cliente.nome} salvo na ficha.${semFoto.length ? ` Ainda falta: ${semFoto.join(', ')}. Toque no registro para completar.` : ''}`)
      fechar()
      await carregar()
    } catch (e) { setErro(errorMessage(e)) }
    setSalvando(false)
  }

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
            const semFoto = fotosQueFaltam(v.photos)
            return (
              <button key={v.id} type="button" className="card row selectable" style={{ textAlign: 'left' }} onClick={() => abrir(v)}>
                <div style={{ flex: 1 }}><strong>{v.nome}</strong><div className="muted small">{br(v.attended_on)}{v.professional_name ? ` · ${v.professional_name}` : ''}{semFoto.length ? <><br />Falta: {semFoto.join(', ')}</> : ''}</div></div>
                <span className="badge">{semFoto.length ? 'Incompleto' : 'Completo'}</span>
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
      <div className="gestao g-embed g-visagismo">
        <div className="g-grid2">
          <DateField label="Data do atendimento" value={ficha.data} onChange={(data) => { if (data) mudar({ data }) }} />
          <Field label="Profissional"><select value={ficha.profissional} onChange={(e) => mudar({ profissional: e.target.value })}>{options([...new Set([...profs.map((p) => p.display_name), ficha.profissional])].filter(Boolean).map((n) => ({ v: n, l: n })), 'Selecionar')}</select></Field>
        </div>
        <CamposVisagismo diagnostico={ficha.diagnostico} mudarDiagnostico={(p) => setFicha((f) => f && { ...f, mudou: true, diagnostico: { ...f.diagnostico, ...p } })}
          novas={ficha.fotos} salvas={ficha.registro?.photos ?? {}} falhou={setErro}
          porFoto={(slot, blob) => setFicha((f) => f && { ...f, mudou: true, fotos: { ...f.fotos, [slot]: { blob, url: URL.createObjectURL(blob) } } })}
          pedirAutorizacao={pedirAutorizacao} autorizado={ficha.autorizado} autorizar={(autorizado) => mudar({ autorizado })}>
          <p className="g-sub">Você pode salvar agora e adicionar o resultado depois. As fotos ficam só na ficha do cliente. Guardar aqui não autoriza publicar.</p>
        </CamposVisagismo>
      </div>
      {erro && <p className="alert" role="alert">{erro}</p>}
      {falta && <p className="muted small">Para salvar, {falta}.</p>}
      <button className="btn primary" disabled={salvando || !!falta || !ficha.mudou} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar visagismo'}</button>
      {novoCliente && <ClientForm org={org} onClose={() => setNovoCliente(false)} onSaved={(c) => {
        setNovoCliente(false)
        setClientes((l) => (l.some((x) => x.id === c.id) ? l : [...l, c]))
        escolher(c)
      }} />}
    </div>
  )
}
