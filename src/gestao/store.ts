// Armazenamento da gestão em modo demonstração: dados fictícios no próprio aparelho (localStorage).
// Reproduz as regras que o banco vai aplicar (caixa fechado, edição sem duplicar, cancelamento com histórico)
// e simula a fila de sincronização com o Google Sheets (Pendente → Sincronizado, ou Erro com novas tentativas).
import { useSyncExternalStore } from 'react'
import type { Auditoria, Base, Comanda, ComandaItem, Dados, ItemTipo, Pagamento } from './types.ts'
import { PAGAMENTOS_SEM_VALOR } from './types.ts'
import { dadosDemo, dadosVazios, HOJE_DEMO } from './demoData.ts'
import { CATEGORIAS_POR_PERFIL, type HorarioDia, type Perfil } from './types.ts'
import { pagoEfetivo, round2, saldoPacote, taxaParaGravar, totalComanda } from './calc.ts'

const KEY_DEMO = 'bls-gestao-demo-v1'
let KEY = KEY_DEMO

export type Entidade = Exclude<keyof Dados, 'config' | 'auditoria'>
export type FilaItem = { id: string; entidade: Entidade; registroId: string; acao: Auditoria['acao']; tentativas: number; proximaEm: number; status: 'pendente' | 'erro' | 'sincronizado'; erro?: string; em: string }

/** Situação do salvamento no Supabase (só na gestão real). */
export type Nuvem = 'off' | 'carregando' | 'salvando' | 'salvo' | 'offline' | 'erro'
type Estado = { dados: Dados; fila: FilaItem[]; simularFalha: boolean; modo: 'demo' | 'proprio'; hoje: string; producao?: boolean; nuvem?: Nuvem; nuvemErro?: string }

const hojeReal = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())
const demo = (): Estado => ({ dados: dadosDemo(), fila: [], simularFalha: false, modo: 'demo', hoje: HOJE_DEMO })

const vazio = (): Estado => { const hoje = hojeReal(); return { dados: dadosVazios(hoje), fila: [], simularFalha: false, modo: 'proprio', hoje, producao: true } }

function carregar(): Estado {
  try {
    const s = localStorage.getItem(KEY)
    if (s) {
      const e = JSON.parse(s) as Estado
      // dados salvos por uma versão anterior: completa os campos novos da Config
      e.dados.config = { ...dadosDemo().config, ...e.dados.config }
      e.modo ??= 'demo'
      e.hoje = e.modo === 'demo' ? HOJE_DEMO : hojeReal()
      return e
    }
  } catch { /* ignora */ }
  return KEY === KEY_DEMO ? demo() : vazio()
}

let estado: Estado = typeof localStorage === 'undefined' ? demo() : carregar()
const ouvintes = new Set<() => void>()
function emitir() {
  estado = { ...estado }
  try { localStorage.setItem(KEY, JSON.stringify(estado)) } catch { /* ignora */ }
  if (remoto) marcarPendentes()
  ouvintes.forEach((f) => f())
}
function avisar() { estado = { ...estado }; ouvintes.forEach((f) => f()) }

// ---------- Supabase: cada registro é uma linha (barbearia, entidade, id), gravada por upsert pelo ID ----------
export type LinhaNuvem = { entity: string; record_id: string; data: unknown }
export type Remoto = { carregar: () => Promise<LinhaNuvem[]>; salvar: (linhas: LinhaNuvem[]) => Promise<void> }
let remoto: Remoto | null = null
let salvos = new Map<string, string>() // entidade:id -> JSON que está no Supabase
let pendentes = new Map<string, LinhaNuvem>()
let timer: ReturnType<typeof setTimeout> | undefined
let espera = 2000
const chave = (e: string, id: string) => e + ':' + id
const PEND = () => KEY + '-pendentes'

/** Todas as linhas que representam os dados (listas por ID + a config como um registro só). */
export function paraLinhas(d: Dados): LinhaNuvem[] {
  const out: LinhaNuvem[] = [{ entity: 'config', record_id: 'config', data: d.config }]
  for (const [k, v] of Object.entries(d)) if (Array.isArray(v)) for (const r of v as { id: string }[]) out.push({ entity: k, record_id: r.id, data: r })
  return out
}
/** Monta os dados a partir das linhas do Supabase. */
export function deLinhas(linhas: LinhaNuvem[], base: Dados): Dados {
  const d = { ...base, config: { ...base.config } } as Record<string, unknown>
  for (const k of Object.keys(d)) if (Array.isArray(d[k])) d[k] = []
  for (const l of linhas) {
    if (l.entity === 'config') d.config = { ...(base.config as object), ...(l.data as object) }
    else if (Array.isArray(d[l.entity])) (d[l.entity] as unknown[]).push(l.data)
  }
  return d as unknown as Dados
}
function marcarPendentes() {
  for (const l of paraLinhas(estado.dados)) {
    const k = chave(l.entity, l.record_id)
    if (salvos.get(k) !== JSON.stringify(l.data)) pendentes.set(k, l)
  }
  guardarPendentes()
  if (pendentes.size && estado.nuvem === 'salvo') estado.nuvem = 'salvando'
  agendarEnvio(400)
}
function guardarPendentes() { try { localStorage.setItem(PEND(), JSON.stringify([...pendentes.values()])) } catch { /* ignora */ } }
function agendarEnvio(ms: number) { clearTimeout(timer); timer = setTimeout(() => { void enviar() }, ms) }
async function enviar() {
  if (!remoto) return
  if (!pendentes.size) { if (estado.nuvem !== 'salvo') { estado.nuvem = 'salvo'; avisar() } return }
  const lote = [...pendentes.values()].slice(0, 500)
  const json = lote.map((l) => JSON.stringify(l.data))
  estado.nuvem = 'salvando'; avisar()
  try {
    await remoto.salvar(lote)
    lote.forEach((l, i) => {
      const k = chave(l.entity, l.record_id)
      salvos.set(k, json[i])
      if (JSON.stringify(pendentes.get(k)?.data) === json[i]) pendentes.delete(k) // mudou de novo enquanto enviava: fica pendente
    })
    guardarPendentes(); espera = 2000; estado.nuvemErro = undefined
    if (pendentes.size) agendarEnvio(0); else { estado.nuvem = 'salvo'; avisar() }
  } catch (e) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    estado.nuvem = offline ? 'offline' : 'erro'; estado.nuvemErro = e instanceof Error ? e.message : String(e); avisar()
    agendarEnvio(espera); espera = Math.min(espera * 2, 60000) // novas tentativas automáticas, nada se perde
  }
}
/** Liga a gestão real ao Supabase: carrega os dados da barbearia e passa a salvar cada mudança. */
export async function conectarNuvem(r: Remoto) {
  remoto = r
  try { pendentes = new Map((JSON.parse(localStorage.getItem(PEND()) ?? '[]') as LinhaNuvem[]).map((l) => [chave(l.entity, l.record_id), l])) } catch { pendentes = new Map() }
  estado.nuvem = 'carregando'; avisar()
  try {
    const linhas = await r.carregar()
    if (remoto !== r) return
    salvos = new Map(linhas.map((l) => [chave(l.entity, l.record_id), JSON.stringify(l.data)]))
    if (linhas.length) {
      // o que está no Supabase vale; mudanças feitas sem internet neste aparelho entram por cima
      const pend = [...pendentes.values()]
      const mapa = new Map(linhas.map((l) => [chave(l.entity, l.record_id), l]))
      pend.forEach((l) => mapa.set(chave(l.entity, l.record_id), l))
      estado.dados = deLinhas([...mapa.values()], dadosVazios(hojeReal()))
      try { localStorage.setItem(KEY, JSON.stringify(estado)) } catch { /* ignora */ }
    }
    marcarPendentes() // primeira vez: sobe o que já estava neste aparelho
    avisar()
  } catch (e) {
    estado.nuvem = 'erro'; estado.nuvemErro = e instanceof Error ? e.message : String(e); avisar()
    setTimeout(() => { if (remoto === r) void conectarNuvem(r) }, 5000)
  }
}
export function desconectarNuvem() { remoto = null; clearTimeout(timer); salvos = new Map(); pendentes = new Map() }
/** Busca de novo (outro aparelho pode ter mudado algo), se não houver nada esperando envio. */
export function atualizarDaNuvem() { if (remoto && !pendentes.size && estado.nuvem !== 'carregando') void conectarNuvem(remoto) }
if (typeof window !== 'undefined') window.addEventListener('online', () => { if (remoto) agendarEnvio(0) })
export function useGestao() {
  return useSyncExternalStore((f) => { ouvintes.add(f); return () => ouvintes.delete(f) }, () => estado)
}
export const getEstado = () => estado

/** Abre a gestão real de uma barbearia: dados próprios por barbearia, sem dados fictícios e com a data de hoje. */
export function abrirBarbearia(orgId: string) {
  const k = 'bls-gestao-' + orgId
  if (KEY === k) return
  desconectarNuvem()
  KEY = k
  estado = { ...carregar(), producao: true, modo: 'proprio' }
  estado.hoje = hojeReal()
}

export class ErroGestao extends Error {}
const falha = (msg: string): never => { throw new ErroGestao(msg) }

let seq = 0
export const novoId = (p: string) => `${p}-${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`
const agora = () => new Date().toISOString()
let usuario = 'Dono (demonstração)'
export function definirUsuario(nome: string) { usuario = nome }

/** Grava o registro (cria ou atualiza pelo ID, nunca pelo nome ou posição), registra auditoria e põe na fila do Sheets. */
function gravar<E extends Entidade>(entidade: E, registro: Dados[E][number], acao: Auditoria['acao']) {
  const lista = estado.dados[entidade] as unknown as Base[]
  const i = lista.findIndex((x) => x.id === registro.id)
  const antes = i >= 0 ? lista[i] : undefined
  const r = { ...(registro as Base), atualizadoEm: agora(), sync: 'pendente' as const, syncErro: undefined }
  if (!antes) r.criadoEm = agora()
  const nova = i >= 0 ? lista.map((x, j) => (j === i ? r : x)) : [...lista, r]
  estado.dados = { ...estado.dados, [entidade]: nova, auditoria: [...estado.dados.auditoria, { id: novoId('aud'), em: agora(), por: usuario, entidade, registroId: r.id, acao, antes, depois: r }] }
  // Uma entrada por registro na fila: reprocessar não duplica.
  estado.fila = [...estado.fila.filter((f) => !(f.entidade === entidade && f.registroId === r.id && f.status !== 'sincronizado')),
    { id: novoId('fila'), entidade, registroId: r.id, acao, tentativas: 0, proximaEm: Date.now() + 800, status: 'pendente', em: agora() }]
}

const caixaFechado = (data: string | null) => !!data && estado.dados.caixas.some((c) => c.data === data && c.estado === 'Fechado')

// ---------- Agenda ----------
const min = (t: string) => { const [a, b] = t.split(':').map(Number); return a * 60 + b }
export function horarioDoDia(data: string, d: Dados = estado.dados): HorarioDia {
  const dia = new Date(data + 'T12:00:00Z').getUTCDay()
  return d.config.horarios.find((h) => h.dia === dia) ?? { dia, aberto: false, inicio: '08:00', fim: '18:00' }
}
export function horarioLivre(data: string, hora: string, dur: number, barbeiroId: string, ignorarId?: string) {
  const h = horarioDoDia(data)
  if (!h.aberto || !hora || dur <= 0 || min(hora) < min(h.inicio) || min(hora) + dur > min(h.fim)) return false
  return !estado.dados.agenda.some((x) => x.id !== ignorarId && x.data === data && x.barbeiroId === barbeiroId && x.status !== 'Cancelado' &&
    min(hora) < min(x.hora) + x.duracaoMin && min(hora) + dur > min(x.hora))
}

export function salvarAgendamento(p: { id?: string; data: string; hora: string; clienteId: string; barbeiroId: string; servicos: string[]; duracaoMin: number; endereco?: string }) {
  if (!p.clienteId) falha('Escolha o cliente.')
  if (!p.barbeiroId) falha('Cadastre um barbeiro em Config antes de agendar.')
  if (!horarioDoDia(p.data).aberto) falha('A barbearia não abre neste dia. Ajuste o horário de atendimento em Config.')
  if (!horarioLivre(p.data, p.hora, p.duracaoMin, p.barbeiroId, p.id)) falha('Confira o horário: ele se sobrepõe a outro ou está fora do expediente.')
  const atual = estado.dados.agenda.find((x) => x.id === p.id)
  const id = p.id ?? novoId('ag')
  gravar('agenda', { ...(atual ?? { criadoEm: agora(), status: 'Agendado', origem: 'gestão' }), ...p, id } as Dados['agenda'][number], atual ? 'editar' : 'criar')
  emitir()
  return id
}
export function cancelarAgendamento(id: string) {
  const a = estado.dados.agenda.find((x) => x.id === id) ?? falha('Agendamento não encontrado.')
  if (estado.dados.comandas.some((c) => c.agendamentoId === id && c.status === 'finalizada')) falha('Este horário já tem comanda lançada.')
  gravar('agenda', { ...a, status: 'Cancelado' }, 'cancelar')
  emitir()
}

// ---------- Comanda ----------
export type FormComanda = {
  id: string | null
  agendamentoId: string | null
  data: string
  hora: string
  clienteId: string
  barbeiroId: string
  itens: { id: string; itemId: string; valor: number | ''; tipo?: ItemTipo }[]
  pagamento: Pagamento | ''
  pagoInformado: number | ''
  recebidoEm: string
  pacoteId: string | null
  usoPacote: 'cabelo' | 'barba'
}

export function podeFinalizar(f: FormComanda) {
  const total = round2(f.itens.reduce((a, i) => a + (Number(i.valor) || 0), 0))
  return !!(f.clienteId && f.pagamento && f.itens.some((i) => i.itemId) && (total > 0 || PAGAMENTOS_SEM_VALOR.includes(f.pagamento as Pagamento)))
}

/** Finaliza a comanda. Se já existe (mesmo ID), atualiza o registro: não cria uma nova venda. */
export function finalizarComanda(f: FormComanda): string {
  const d = estado.dados
  if (!podeFinalizar(f)) falha('Para finalizar, preencha cliente, item, valor aplicável e pagamento.')
  const pagamento = f.pagamento as Pagamento
  const anterior = f.id ? d.comandas.find((c) => c.id === f.id) : undefined
  if (anterior && (caixaFechado(anterior.recebidoEm ?? anterior.data))) falha('Caixa fechado. Reabra o dia correspondente antes de editar.')
  const recebidoEm = pagamento === 'Fiado' ? null : f.recebidoEm
  if (pagamento !== 'Fiado' && !recebidoEm) falha('Informe a data de recebimento.')
  if (caixaFechado(recebidoEm)) falha('Caixa fechado na data de recebimento.')
  const itens: ComandaItem[] = f.itens.filter((i) => i.itemId).map((i) => {
    const cat = d.catalogo.find((c) => c.id === i.itemId) ?? falha('Item não encontrado.')
    const valor = Number(i.valor)
    if (!Number.isFinite(valor) || valor < 0) falha('Confira os valores da comanda.')
    const ant = anterior?.itens.find((x) => x.id === i.id)
    // A taxa fica gravada no lançamento (Diário P). Em edição, mantém a taxa já aplicada ao item.
    return { id: ant?.id ?? i.id ?? novoId('ci'), itemId: cat.id, nome: cat.nome, tipo: cat.tipo, valor: round2(valor), taxaHistorica: ant?.itemId === cat.id ? ant.taxaHistorica : taxaParaGravar(d, cat.id, cat.tipo, f.barbeiroId) }
  })
  const total = totalComanda({ itens })
  const pago = pagoEfetivo(pagamento, f.pagoInformado, total)
  if (!Number.isFinite(pago) || pago < 0) falha('Confira o valor pago.')
  if (pagamento !== 'Fiado' && round2(pago) !== total) falha('Valor pago difere dos itens. Classifique a diferença antes de lançar.')
  let pacoteId: string | null = null
  if (pagamento === 'Pacote') {
    pacoteId = f.pacoteId ?? falha('Escolha o pacote do cliente.')
    const s = saldoPacote(d, pacoteId)
    const jaUsava = d.usosPacote.some((u) => u.comandaId === anterior?.id && u.status === 'ativo' && u.pacoteId === pacoteId && u.tipo === f.usoPacote)
    if (!jaUsava && (f.usoPacote === 'cabelo' ? s.restamCabelo : s.restamBarba) <= 0) falha('O pacote não tem créditos restantes desse tipo.')
  }
  const id = anterior?.id ?? f.id ?? novoId('cmd')
  const c: Comanda = {
    ...(anterior ?? ({} as Comanda)), id, agendamentoId: f.agendamentoId, data: f.data, hora: f.hora, clienteId: f.clienteId, barbeiroId: f.barbeiroId,
    itens, pagamento, pago: round2(pago), recebidoEm, pacoteId, status: 'finalizada',
  }
  gravar('comandas', c, anterior ? 'editar' : 'criar')
  // Uso de pacote: um crédito por comanda paga com "Pacote".
  for (const u of d.usosPacote.filter((u) => u.comandaId === id && u.status === 'ativo')) {
    if (!(pacoteId && u.pacoteId === pacoteId && u.tipo === f.usoPacote)) gravar('usosPacote', { ...u, status: 'cancelado' }, 'cancelar')
  }
  if (pacoteId && !estado.dados.usosPacote.some((u) => u.comandaId === id && u.status === 'ativo')) {
    gravar('usosPacote', { id: novoId('uso'), criadoEm: agora(), atualizadoEm: agora(), sync: 'pendente', pacoteId, comandaId: id, data: f.data, tipo: f.usoPacote, status: 'ativo' }, 'criar')
  }
  // Estoque: produto vendido na comanda gera saída (uma por item, atualizada na edição).
  const prods = itens.filter((i) => i.tipo === 'Produto' && d.produtos.some((p) => p.itemId === i.itemId))
  for (const m of estado.dados.estoque.filter((m) => m.comandaId === id && m.status === 'ativo')) {
    if (!prods.some((p) => p.itemId === m.itemId)) gravar('estoque', { ...m, status: 'cancelado' }, 'cancelar')
  }
  for (const p of prods) {
    const qtd = prods.filter((x) => x.itemId === p.itemId).length
    const m = estado.dados.estoque.find((x) => x.comandaId === id && x.itemId === p.itemId && x.status === 'ativo')
    if (!m) gravar('estoque', { id: novoId('mov'), criadoEm: agora(), atualizadoEm: agora(), sync: 'pendente', itemId: p.itemId, data: f.data, tipo: 'Saída', quantidade: qtd, motivo: 'Venda na comanda', comandaId: id, status: 'ativo' }, 'criar')
    else if (m.quantidade !== qtd) gravar('estoque', { ...m, quantidade: qtd }, 'editar')
  }
  const ag = f.agendamentoId ? d.agenda.find((a) => a.id === f.agendamentoId) : undefined
  if (ag && ag.status !== 'Feito') gravar('agenda', { ...ag, status: 'Feito' }, 'editar')
  emitir()
  return id
}

export function cancelarComanda(id: string, motivo: string) {
  const c = estado.dados.comandas.find((x) => x.id === id) ?? falha('Comanda não encontrada.')
  if (!motivo.trim()) falha('Informe o motivo do cancelamento.')
  if (caixaFechado(c.recebidoEm ?? c.data)) falha('Caixa fechado. Reabra o dia antes de cancelar.')
  gravar('comandas', { ...c, status: 'cancelada', canceladaEm: agora(), motivoCancelamento: motivo.trim() }, 'cancelar')
  for (const u of estado.dados.usosPacote.filter((u) => u.comandaId === id && u.status === 'ativo')) gravar('usosPacote', { ...u, status: 'cancelado' }, 'cancelar')
  for (const m of estado.dados.estoque.filter((m) => m.comandaId === id && m.status === 'ativo')) gravar('estoque', { ...m, status: 'cancelado' }, 'cancelar')
  const ag = c.agendamentoId ? estado.dados.agenda.find((a) => a.id === c.agendamentoId) : undefined
  if (ag && ag.status === 'Feito') gravar('agenda', { ...ag, status: 'Agendado' }, 'editar')
  emitir()
}

// ---------- Clientes e saldo ----------
export function salvarCliente(p: { id?: string; nome: string; telefone: string; email?: string; endereco?: string; observacoes?: string }) {
  const nome = p.nome.trim()
  if (nome.length < 2) falha('Informe o nome do cliente.')
  if (p.email && !/^\S+@\S+\.\S+$/.test(p.email.trim())) falha('Confira o e-mail.')
  const atual = estado.dados.clientes.find((x) => x.id === p.id)
  const id = p.id ?? novoId('cli')
  gravar('clientes', { ...(atual ?? { criadoEm: agora(), ativo: true }), id, nome, telefone: p.telefone.trim(), email: p.email?.trim() ?? '', endereco: p.endereco?.trim() ?? '', observacoes: p.observacoes?.trim() ?? '' } as Dados['clientes'][number], atual ? 'editar' : 'criar')
  emitir()
  return id
}
export function movimentarSaldo(p: { clienteId: string; data: string; tipo: 'Entrada' | 'Saída'; valor: number; pagamento: Pagamento | null; motivo: string }) {
  if (!(p.valor > 0)) falha('Informe um valor maior que zero.')
  if (p.tipo === 'Saída' && !p.motivo.trim()) falha('Informe o motivo da saída.')
  if (p.tipo === 'Entrada' && caixaFechado(p.data)) falha('Caixa fechado.')
  gravar('saldos', { id: novoId('sal'), criadoEm: agora(), atualizadoEm: agora(), sync: 'pendente', ...p, valor: round2(p.valor), status: 'ativo' }, 'criar')
  emitir()
}
export function cancelarMovimentoSaldo(id: string) {
  const m = estado.dados.saldos.find((x) => x.id === id) ?? falha('Movimento não encontrado.')
  if (m.tipo === 'Entrada' && caixaFechado(m.data)) falha('Caixa fechado.')
  gravar('saldos', { ...m, status: 'cancelado' }, 'cancelar')
  emitir()
}

// ---------- Despesas ----------
export function salvarDespesa(p: Omit<Dados['despesas'][number], keyof Base | 'status'> & { id?: string }) {
  if (!p.descricao.trim() || !(p.valor > 0)) falha('Preencha descrição e valor.')
  const atual = estado.dados.despesas.find((x) => x.id === p.id)
  if (caixaFechado(p.data) || (atual && caixaFechado(atual.data))) falha('Caixa fechado.')
  gravar('despesas', { ...(atual ?? { criadoEm: agora(), status: 'ativa' }), ...p, id: p.id ?? novoId('desp'), valor: round2(p.valor) } as Dados['despesas'][number], atual ? 'editar' : 'criar')
  emitir()
}
export function cancelarDespesa(id: string) {
  const x = estado.dados.despesas.find((d) => d.id === id) ?? falha('Despesa não encontrada.')
  if (caixaFechado(x.data)) falha('Caixa fechado.')
  gravar('despesas', { ...x, status: 'cancelada' }, 'cancelar')
  emitir()
}

// ---------- Caixa ----------
export function alternarCaixa(data: string) {
  const c = estado.dados.caixas.find((x) => x.data === data)
  const fechar = c?.estado !== 'Fechado'
  gravar('caixas', { ...(c ?? { id: novoId('cx'), criadoEm: agora(), data }), estado: fechar ? 'Fechado' : 'Aberto', fechadoPor: fechar ? usuario : undefined } as Dados['caixas'][number], fechar ? 'editar' : 'reabrir')
  emitir()
}

// ---------- Pacotes e estoque ----------
export function venderPacote(p: Omit<Dados['pacotes'][number], keyof Base | 'status' | 'taxaHistorica'>) {
  if (!p.clienteId || !p.nome.trim() || p.creditosCabelo + p.creditosBarba <= 0) falha('Preencha cliente, nome e créditos.')
  if (caixaFechado(p.vendidoEm)) falha('Caixa fechado.')
  gravar('pacotes', { id: novoId('pac'), criadoEm: agora(), atualizadoEm: agora(), sync: 'pendente', ...p, valor: round2(p.valor), taxaHistorica: taxaParaGravar(estado.dados, '', 'Serviço', p.barbeiroId), status: 'Ativo' }, 'criar')
  emitir()
}
export function mudarStatusPacote(id: string, status: 'Ativo' | 'Encerrado' | 'Cancelado') {
  const p = estado.dados.pacotes.find((x) => x.id === id) ?? falha('Pacote não encontrado.')
  gravar('pacotes', { ...p, status }, status === 'Cancelado' ? 'cancelar' : 'editar')
  emitir()
}
export function movimentarEstoque(p: { itemId: string; data: string; tipo: 'Entrada' | 'Saída'; quantidade: number; motivo: string }) {
  if (!(p.quantidade > 0) || !Number.isInteger(p.quantidade)) falha('Quantidade inválida.')
  if (!estado.dados.produtos.some((x) => x.itemId === p.itemId)) {
    gravar('produtos', { id: novoId('prod'), criadoEm: agora(), atualizadoEm: agora(), sync: 'pendente', itemId: p.itemId, quantidadeInicial: 0 }, 'criar')
  }
  gravar('estoque', { id: novoId('mov'), criadoEm: agora(), atualizadoEm: agora(), sync: 'pendente', ...p, comandaId: null, status: 'ativo' }, 'criar')
  emitir()
}

// ---------- Config e metas ----------
export function salvarItemCatalogo(p: Omit<Dados['catalogo'][number], keyof Base> & { id?: string }) {
  if (!p.nome.trim() || p.preco < 0) falha('Preencha nome e preço.')
  if (p.comissaoItem != null && (p.comissaoItem < 0 || p.comissaoItem > 1)) falha('Comissão entre 0% e 100%.')
  const atual = estado.dados.catalogo.find((x) => x.id === p.id)
  gravar('catalogo', { ...(atual ?? { criadoEm: agora() }), ...p, id: p.id ?? novoId('it') } as Dados['catalogo'][number], atual ? 'editar' : 'criar')
  emitir()
}
export function salvarBarbeiro(p: { id?: string; nome: string; comissaoGeral: number; ativo: boolean }) {
  if (!p.nome.trim()) falha('Informe o nome.')
  if (p.comissaoGeral < 0 || p.comissaoGeral > 1) falha('Comissão entre 0% e 100%.')
  const atual = estado.dados.barbeiros.find((x) => x.id === p.id)
  gravar('barbeiros', { ...(atual ?? { criadoEm: agora() }), ...p, id: p.id ?? novoId('bar') } as Dados['barbeiros'][number], atual ? 'editar' : 'criar')
  emitir()
}
/** Dono e barbeiro / domicílio: o próprio dono é o único barbeiro, criado automaticamente (sem tela de cadastro). */
export function garantirBarbeiroSolo(nome: string) {
  if (estado.dados.config.perfil === 'equipe' || estado.dados.barbeiros.some((b) => b.ativo)) return
  const inativo = estado.dados.barbeiros[0]
  gravar('barbeiros', { ...(inativo ?? { id: novoId('bar'), criadoEm: agora(), comissaoGeral: 1 }), nome: inativo?.nome ?? nome, ativo: true } as Dados['barbeiros'][number], inativo ? 'editar' : 'criar')
  emitir()
}
export function salvarConfig(p: Partial<Dados['config']>) {
  estado.dados = { ...estado.dados, config: { ...estado.dados.config, ...p } }
  emitir()
}
export function salvarMeta(ano: number, mes: number, metaFaturamento: number | null, metaLucro: number | null) {
  const atual = estado.dados.metas.find((m) => m.ano === ano && m.mes === mes)
  gravar('metas', { ...(atual ?? { id: novoId('meta'), criadoEm: agora() }), ano, mes, metaFaturamento, metaLucro } as Dados['metas'][number], atual ? 'editar' : 'criar')
  emitir()
}

// ---------- Fila de sincronização (simulada) ----------
export function simularFalha(on: boolean) { estado.simularFalha = on; emitir() }
export function tentarDeNovo(id?: string) {
  estado.fila = estado.fila.map((f) => (f.status === 'erro' && (!id || f.id === id) ? { ...f, status: 'pendente', proximaEm: Date.now() } : f))
  emitir()
}
export function restaurarDemo() { estado = demo(); emitir() }
/** Apaga os dados fictícios e deixa a barbearia em branco para o dono cadastrar tudo. */
export function comecarDoZero() { const hoje = hojeReal(); estado = { dados: dadosVazios(hoje), fila: [], simularFalha: false, modo: 'proprio', hoje }; emitir() }

export function salvarPerfil(perfil: Perfil, trocarCategorias: boolean) {
  estado.dados = { ...estado.dados, config: { ...estado.dados.config, perfil, ...(trocarCategorias ? { categoriasDespesa: [...CATEGORIAS_POR_PERFIL[perfil]] } : {}) } }
  emitir()
}
export function salvarHorario(h: HorarioDia) {
  if (h.aberto && !(h.inicio < h.fim)) falha('O horário de início precisa ser antes do fim.')
  estado.dados = { ...estado.dados, config: { ...estado.dados.config, horarios: estado.dados.config.horarios.map((x) => (x.dia === h.dia ? h : x)) } }
  emitir()
}
export function salvarFormaPagamento(nome: string, acao: 'incluir' | 'ativar' | 'desativar' | 'remover') {
  const n = nome.trim()
  if (!n) falha('Informe o nome da forma de pagamento.')
  let f = estado.dados.config.formasPagamento
  if (acao === 'incluir') {
    if (f.some((x) => x.nome.toLowerCase() === n.toLowerCase())) falha('Essa forma já está cadastrada.')
    f = [...f, { nome: n, ativa: true }]
  } else if (acao === 'remover') {
    if (estado.dados.comandas.some((c) => c.pagamento === n) || estado.dados.despesas.some((x) => x.pagamento === n)) falha('Já há lançamentos com essa forma. Desative em vez de remover.')
    f = f.filter((x) => x.nome !== n)
  } else f = f.map((x) => (x.nome === n ? { ...x, ativa: acao === 'ativar' } : x))
  estado.dados = { ...estado.dados, config: { ...estado.dados.config, formasPagamento: f } }
  emitir()
}
export function salvarCategoria(nome: string, acao: 'incluir' | 'remover') {
  const n = nome.trim()
  if (!n) falha('Informe o nome da categoria.')
  const c = estado.dados.config.categoriasDespesa
  if (acao === 'incluir' && c.some((x) => x.toLowerCase() === n.toLowerCase())) falha('Essa categoria já existe.')
  estado.dados = { ...estado.dados, config: { ...estado.dados.config, categoriasDespesa: acao === 'incluir' ? [...c, n] : c.filter((x) => x !== n) } }
  emitir()
}

function marcarRegistro(entidade: Entidade, id: string, sync: Base['sync'], erro?: string) {
  const lista = estado.dados[entidade] as unknown as Base[]
  estado.dados = { ...estado.dados, [entidade]: lista.map((x) => (x.id === id ? { ...x, sync, syncErro: erro } : x)) }
}

/** Processa a fila como a função de servidor fará: em ordem, com novas tentativas e espera crescente (2, 4, 8 s… até 5 min). */
export function processarFila() {
  if (estado.producao) return // Google Sheets ainda não conectado: a fila só é processada pela função do servidor
  const t = Date.now()
  let mudou = false
  for (const f of estado.fila) {
    if (f.status === 'sincronizado' || f.proximaEm > t) continue
    mudou = true
    if (estado.simularFalha) {
      const tentativas = f.tentativas + 1
      Object.assign(f, { tentativas, status: 'erro', erro: 'Google Sheets indisponível (simulado)', proximaEm: t + Math.min(300_000, 2000 * 2 ** (tentativas - 1)) })
      marcarRegistro(f.entidade, f.registroId, 'erro', f.erro)
    } else {
      Object.assign(f, { status: 'sincronizado', erro: undefined, tentativas: f.tentativas + 1 })
      marcarRegistro(f.entidade, f.registroId, 'sincronizado')
    }
  }
  // Retentativa automática: itens com erro voltam a pendente quando chega a hora.
  for (const f of estado.fila) if (f.status === 'erro' && f.proximaEm <= t && !estado.simularFalha) f.status = 'pendente'
  if (mudou) { estado.fila = estado.fila.slice(-300); emitir() }
}
if (typeof window !== 'undefined') window.setInterval(processarFila, 1000)

export const novoItemForm = (): FormComanda['itens'][number] => ({ id: novoId('ci'), itemId: '', valor: '' })
export const ErroMsg = (e: unknown) => (e instanceof Error ? e.message : 'Não foi possível salvar.')
