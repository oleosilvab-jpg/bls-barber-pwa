// Armazenamento da gestão em modo demonstração: dados fictícios no próprio aparelho (localStorage).
// Reproduz as regras que o banco vai aplicar (caixa fechado, edição sem duplicar, cancelamento com histórico)
// e simula a fila de sincronização com o Google Sheets (Pendente → Sincronizado, ou Erro com novas tentativas).
import { useSyncExternalStore } from 'react'
import '../lib/demo.ts'
import type { Auditoria, Base, Comanda, ComandaItem, Dados, FormaPagamento, ItemTipo, MovimentoSaldo, Pacote, Pagamento, TaxaForma } from './types.ts'
import { PAGAMENTOS_ESPECIAIS, PAGAMENTOS_SEM_VALOR } from './types.ts'
import { dadosDemo, dadosVazios, HOJE_DEMO } from './demoData.ts'
import { nomeRegiao, precosComAjuste, valorAjuste, type Regiao } from '../lib/regioes.ts'
import { juntarTurnos, type Turno } from '../lib/turnos.ts'
import { numeroWhatsapp } from '../lib/whatsapp.ts'
import { CATEGORIAS_POR_PERFIL, type AgendaStatus, type AppLeitura, type HorarioDia, type ItemAgenda, type Perfil, type Ponte } from './types.ts'
import { fiadoComanda, ehTaxa, nomeTaxa, numerarComandas, pagoEfetivo, proximoNumero, round2, saldoPacote, semDinheiro, taxaDaForma, taxaParaGravar, totalComanda, valorTaxa } from './calc.ts'

const KEY_DEMO = 'bls-gestao-demo-v1'
let KEY = KEY_DEMO

export type Entidade = Exclude<keyof Dados, 'config' | 'auditoria'>
export type FilaItem = { id: string; entidade: Entidade; registroId: string; acao: Auditoria['acao']; tentativas: number; proximaEm: number; status: 'pendente' | 'erro' | 'sincronizado'; erro?: string; em: string }

/** Situação do salvamento no Supabase (só na gestão real). */
export type Nuvem = 'off' | 'carregando' | 'salvando' | 'salvo' | 'offline' | 'erro'
type Estado = { appLido?: boolean; regioes?: Regiao[]; appErro?: string; dados: Dados; fila: FilaItem[]; simularFalha: boolean; modo: 'demo' | 'proprio'; hoje: string; producao?: boolean; nuvem?: Nuvem; nuvemErro?: string }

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
      e.dados.comandas = numerarComandas(e.dados.comandas)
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
  if (ponte && !ponteOcupada) agendarApp()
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
      estado.dados.comandas = numerarComandas(estado.dados.comandas)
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
  desconectarApp()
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
/** A comanda conta no dia do atendimento (faturamento) e no dia do recebimento (caixa): os dois precisam estar abertos para mexer nela. */
const comandaEmDiaFechado = (c: { data: string; recebidoEm: string | null }) => caixaFechado(c.data) || caixaFechado(c.recebidoEm)

// ---------- Agenda ----------
const min = (t: string) => { const [a, b] = t.split(':').map(Number); return a * 60 + b }
export function horarioDoDia(data: string, d: Dados = estado.dados): HorarioDia {
  const dia = new Date(data + 'T12:00:00Z').getUTCDay()
  return d.config.horarios.find((h) => h.dia === dia) ?? { dia, aberto: false, inicio: '08:00', fim: '18:00' }
}
/** Turnos em que se atende no dia; o que fica entre eles é intervalo. */
export const turnosDoDia = (h: HorarioDia): Turno[] => (!h.aberto ? [] : h.turnos ?? [{ inicio: h.inicio, fim: h.fim }])
export function horarioLivre(data: string, hora: string, dur: number, barbeiroId: string, ignorarId?: string) {
  if (!hora || dur <= 0 || !turnosDoDia(horarioDoDia(data)).some((t) => min(hora) >= min(t.inicio) && min(hora) + dur <= min(t.fim))) return false
  return !estado.dados.agenda.some((x) => x.id !== ignorarId && x.data === data && x.barbeiroId === barbeiroId && x.status !== 'Cancelado' &&
    min(hora) < min(x.hora) + x.duracaoMin && min(hora) + dur > min(x.hora))
}

type FormAgendamento = { id?: string; data: string; hora: string; clienteId: string; barbeiroId: string; servicos: string[]; duracaoMin: number; endereco?: string; encaixe?: boolean; regiao?: Dados['agenda'][number]['regiao'] }
const temDDD = (telefone: string) => digitos(telefone).length >= 10
/** Barra o que não pode ser salvo. telefoneNovo: o telefone digitado para um cliente que ainda vai ser cadastrado. */
export function conferirAgendamento(p: FormAgendamento, telefoneNovo?: string) {
  if (!p.clienteId) falha('Escolha o cliente.')
  if (!p.barbeiroId) falha('Cadastre um barbeiro em Config antes de agendar.')
  if (!p.hora || !(p.duracaoMin > 0)) falha('Informe o horário e a duração.')
  // Com o app ligado, só entra o que o app consegue receber: sem isso o horário ficaria só na Gestão e o app o mostraria livre.
  if (ponte && !estado.dados.agenda.find((x) => x.id === p.id)?.appIds?.length) {
    if (!p.servicos.length) falha('Escolha o serviço.')
    const cli = estado.dados.clientes.find((x) => x.id === p.clienteId)
    if (!cli?.appId && !temDDD(telefoneNovo ?? cli?.telefone ?? '')) falha('Informe o WhatsApp do cliente com DDD: sem ele o horário não entra na agenda do app.')
  }
  // Encaixe entra em qualquer horário; o agendamento normal só em horário livre, dentro do expediente.
  if (!p.encaixe) {
    if (!horarioDoDia(p.data).aberto) falha('A barbearia não abre neste dia. Ajuste o horário de atendimento em Config ou faça como encaixe.')
    if (!horarioLivre(p.data, p.hora, p.duracaoMin, p.barbeiroId, p.id)) falha('Confira o horário: ele se sobrepõe a outro, cai no intervalo ou está fora do expediente.')
  }
}
export function salvarAgendamento(p: FormAgendamento) {
  conferirAgendamento(p)
  const atual = estado.dados.agenda.find((x) => x.id === p.id)
  const id = p.id ?? novoId('ag')
  gravar('agenda', { ...(atual ?? { criadoEm: agora(), status: 'Agendado', origem: 'gestão' }), ...p, id, appErro: undefined } as Dados['agenda'][number], atual ? 'editar' : 'criar')
  emitir()
  return id
}
export function confirmarAgendamento(id: string) {
  const a = estado.dados.agenda.find((x) => x.id === id) ?? falha('Agendamento não encontrado.')
  gravar('agenda', { ...a, status: 'Agendado' }, 'editar')
  emitir()
}
export function cancelarAgendamento(id: string) {
  const a = estado.dados.agenda.find((x) => x.id === id) ?? falha('Agendamento não encontrado.')
  if (estado.dados.comandas.some((c) => c.agendamentoId === id && c.status === 'finalizada')) falha('Este horário já tem comanda lançada.')
  gravar('agenda', { ...a, status: 'Cancelado' }, 'cancelar')
  emitir()
}

// ---------- Comanda ----------
/** Crédito do pacote que a comanda usa; 'ambos' desconta um de cabelo e um de barba. */
export type UsoCredito = 'cabelo' | 'barba' | 'ambos'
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
  usoPacote: UsoCredito
  /** Cidade do atendimento (id da região). Vazio = preço normal; indefinido = não mexe na do agendamento. */
  regiaoId?: string
}

/** O que ainda falta preencher para a comanda poder ser salva (vazio = pode). */
export function faltaParaFinalizar(f: FormComanda): string[] {
  const total = round2(f.itens.reduce((a, i) => a + (Number(i.valor) || 0), 0))
  const falta: string[] = []
  if (!f.clienteId || !estado.dados.clientes.some((c) => c.id === f.clienteId)) falta.push('escolha o cliente')
  if (!f.itens.some((i) => i.itemId)) falta.push('escolha o serviço ou produto')
  if (!f.pagamento) falta.push('escolha a forma de pagamento')
  else if (!(total > 0) && !PAGAMENTOS_SEM_VALOR.includes(f.pagamento as Pagamento)) falta.push('informe o valor (só Pacote, Parceria e Presente aceitam total zero)')
  return falta
}
export function podeFinalizar(f: FormComanda) { return faltaParaFinalizar(f).length === 0 }

/** Serviços e duração do agendamento conforme a comanda (sem nenhum serviço nela, ficam os do agendamento). */
function servicosDaComanda(itens: ComandaItem[], ag: Dados['agenda'][number]) {
  const servicos = itens.filter((i) => i.tipo === 'Serviço').map((i) => i.itemId)
  if (!servicos.length || servicos.join() === ag.servicos.join()) return { servicos: ag.servicos, duracaoMin: ag.duracaoMin }
  const dur = servicos.reduce((s, x) => s + (estado.dados.catalogo.find((k) => k.id === x)?.duracaoMin || 0), 0)
  return { servicos, duracaoMin: dur || ag.duracaoMin }
}

/** Ajuste de cidade que vale na comanda: o escolhido nela ou, sem mudança, o que ficou gravado no agendamento. */
export function regiaoDaComanda(f: FormComanda, ag: Dados['agenda'][number] | undefined): Dados['agenda'][number]['regiao'] {
  if (f.regiaoId === undefined || (f.regiaoId && f.regiaoId === ag?.regiao?.id)) return ag?.regiao
  if (!f.regiaoId) return ag?.regiao?.fora && ag.clienteId === f.clienteId ? ag.regiao : undefined
  const r = estado.regioes?.find((x) => x.id === f.regiaoId)
  if (!r?.adjustment_type) return undefined
  const servico = f.itens.map((i) => estado.dados.catalogo.find((c) => c.id === i.itemId)).find((c) => c?.tipo === 'Serviço')
  return { id: r.id, nome: nomeRegiao(r), tipo: r.adjustment_type, ajuste: Number(r.adjustment_value), ...(servico ? { servico: servico.id, valor: precosComAjuste(r, [servico.preco])[0] } : {}) }
}
/** O agendamento como ficou na comanda: cliente, barbeiro, dia, horário, cidade e serviços. */
function agendamentoDaComanda(f: FormComanda, itens: ComandaItem[], ag: Dados['agenda'][number]): Dados['agenda'][number] {
  const endereco = f.clienteId && f.clienteId !== ag.clienteId ? estado.dados.clientes.find((c) => c.id === f.clienteId)?.endereco || undefined : ag.endereco
  return { ...ag, data: f.data || ag.data, hora: f.hora || ag.hora, clienteId: f.clienteId || ag.clienteId, barbeiroId: f.barbeiroId || ag.barbeiroId, endereco, regiao: regiaoDaComanda(f, ag), ...servicosDaComanda(itens, ag) }
}

/** Finaliza a comanda. Se já existe (mesmo ID), atualiza o registro: não cria uma nova venda. */
export function finalizarComanda(f: FormComanda): string {
  const d = estado.dados
  if (!podeFinalizar(f)) falha('Para finalizar, preencha cliente, item, valor aplicável e pagamento.')
  // Valor pago 0 é fiado: o total fica negativo no saldo do cliente.
  const temValor = f.itens.some((i) => i.itemId && Number(i.valor) > 0)
  const pagamento: Pagamento = f.pagoInformado === 0 && temValor && !semDinheiro(f.pagamento) ? 'Fiado' : f.pagamento
  const anterior = f.id ? d.comandas.find((c) => c.id === f.id) : undefined
  if (anterior && comandaEmDiaFechado(anterior)) falha('Caixa fechado. Reabra o dia correspondente antes de editar.')
  const recebidoEm = semDinheiro(pagamento) ? null : f.recebidoEm
  if (!semDinheiro(pagamento) && !recebidoEm) falha('Informe a data de recebimento.')
  if (caixaFechado(recebidoEm)) falha('Caixa fechado na data de recebimento.')
  if (caixaFechado(f.data)) falha('Caixa fechado na data do atendimento. Reabra o dia para lançar.')
  const itens: ComandaItem[] = f.itens.filter((i) => i.itemId).map((i) => {
    const cat = d.catalogo.find((c) => c.id === i.itemId) ?? falha('Item não encontrado.')
    const valor = pagamento === 'Pacote' && cat.tipo === 'Serviço' ? 0 : Number(i.valor) // dentro do pacote o serviço é zerado
    if (!Number.isFinite(valor) || valor < 0) falha('Confira os valores da comanda.')
    const ant = anterior?.itens.find((x) => x.id === i.id)
    // A taxa fica gravada no lançamento (Diário P). Em edição, mantém a taxa já aplicada ao item.
    return { id: ant?.id ?? i.id ?? novoId('ci'), itemId: cat.id, nome: cat.nome, tipo: cat.tipo, valor: round2(valor), taxaHistorica: ant?.itemId === cat.id ? ant.taxaHistorica : taxaParaGravar(d, cat.id, cat.tipo, f.barbeiroId) }
  })
  const total = totalComanda({ itens })
  const pago = pagoEfetivo(pagamento, f.pagoInformado, total)
  if (!Number.isFinite(pago) || pago < 0) falha('Confira o valor pago.')
  if (!semDinheiro(pagamento) && round2(pago) > total) falha('Valor pago maior que o total da comanda. Para deixar crédito, lance uma entrada na conta do cliente.')
  if (pagamento === 'Pacote' && total > 0) falha('O pacote paga só os serviços. Lance produto e gorjeta em outra comanda.')
  if (fiadoComanda({ itens, pagamento, pago: round2(pago) }) > 0 && !d.config.formasPagamento.some((x) => x.nome === 'Fiado' && x.ativa) && anterior?.pagamento !== 'Fiado') falha('O valor pago é menor que o total. Para deixar o resto no fiado, ative Fiado em Config, Formas de pagamento.')
  let pacoteId: string | null = null
  const tiposUso: ('cabelo' | 'barba')[] = f.usoPacote === 'ambos' ? ['cabelo', 'barba'] : [f.usoPacote]
  if (pagamento === 'Pacote') {
    pacoteId = f.pacoteId ?? falha('Escolha o pacote do cliente.')
    const s = saldoPacote(d, pacoteId)
    for (const t of tiposUso) {
      const jaUsava = d.usosPacote.some((u) => u.comandaId === anterior?.id && u.status === 'ativo' && u.pacoteId === pacoteId && u.tipo === t)
      if (!jaUsava && (t === 'cabelo' ? s.restamCabelo : s.restamBarba) <= 0) falha(`O pacote não tem mais serviços de ${t}.`)
    }
  }
  const id = anterior?.id ?? f.id ?? novoId('cmd')
  const c: Comanda = {
    ...(anterior ?? ({} as Comanda)), id, agendamentoId: f.agendamentoId, data: f.data, hora: f.hora, clienteId: f.clienteId, barbeiroId: f.barbeiroId,
    itens, pagamento, pago: round2(pago), recebidoEm, pacoteId, regiaoId: f.regiaoId ?? anterior?.regiaoId, status: 'finalizada',
    numero: anterior?.numero ?? proximoNumero(d), taxaForma: taxaDaForma(d, pagamento, anterior),
  }
  gravar('comandas', c, anterior ? 'editar' : 'criar')
  lancarTaxa(c)
  // Uso de pacote: um crédito de cada tipo usado na comanda paga com "Pacote".
  for (const u of d.usosPacote.filter((u) => u.comandaId === id && u.status === 'ativo')) {
    if (!(pacoteId && u.pacoteId === pacoteId && tiposUso.includes(u.tipo))) gravar('usosPacote', { ...u, status: 'cancelado' }, 'cancelar')
  }
  if (pacoteId) for (const t of tiposUso) {
    if (!estado.dados.usosPacote.some((u) => u.comandaId === id && u.status === 'ativo' && u.tipo === t)) gravar('usosPacote', { id: novoId('uso'), criadoEm: agora(), atualizadoEm: agora(), sync: 'pendente', pacoteId, comandaId: id, data: f.data, tipo: t, status: 'ativo' }, 'criar')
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
  if (ag) {
    const novo = { ...agendamentoDaComanda(f, itens, ag), status: 'Feito' as const }
    if (JSON.stringify(novo) !== JSON.stringify(ag)) gravar('agenda', novo, 'editar')
  }
  emitir()
  return id
}

type OrigemTaxa = { id: string; ref: { comandaId: string } | { pacoteId: string } | { saldoId: string }; ativa: boolean; data: string | null; valor: number; pagamento: Pagamento; taxaForma?: TaxaForma }
/** Saída da taxa da maquininha: uma por lançamento (ID fixo), atualizada na edição e cancelada quando não há mais taxa. */
function gravarTaxa(o: OrigemTaxa) {
  const id = 'taxa-' + o.id
  const atual = estado.dados.despesas.find((x) => x.id === id)
  const valor = o.ativa ? valorTaxa(o.valor, o.taxaForma) : 0
  if (!(valor > 0) || !o.taxaForma || !o.data) {
    if (atual?.status === 'ativa') gravar('despesas', { ...atual, status: 'cancelada' }, 'cancelar')
    return
  }
  gravar('despesas', {
    ...(atual ?? { criadoEm: agora(), atualizadoEm: agora(), sync: 'pendente' as const }), id, ...o.ref, data: o.data, categoria: 'Taxas de pagamento', tipo: 'Variável',
    descricao: nomeTaxa(o.taxaForma), valor, pagamento: o.pagamento, status: 'ativa',
  }, atual ? 'editar' : 'criar')
}
const lancarTaxa = (c: Comanda) => gravarTaxa({ id: c.id, ref: { comandaId: c.id }, ativa: c.status === 'finalizada', data: c.recebidoEm, valor: c.pago, pagamento: c.pagamento, taxaForma: c.taxaForma })
const lancarTaxaPacote = (p: Pacote) => gravarTaxa({ id: p.id, ref: { pacoteId: p.id }, ativa: p.status !== 'Cancelado', data: p.vendidoEm, valor: p.valor, pagamento: p.pagamento, taxaForma: p.taxaForma })
const lancarTaxaSaldo = (m: MovimentoSaldo) => gravarTaxa({ id: m.id, ref: { saldoId: m.id }, ativa: m.status === 'ativo' && m.tipo === 'Entrada', data: m.data, valor: m.valor, pagamento: m.pagamento ?? '', taxaForma: m.taxaForma })

/** Tira os efeitos de uma comanda finalizada (taxa, crédito de pacote, baixa de estoque, agendamento feito). */
function desfazerFinalizada(c: Comanda) {
  lancarTaxa({ ...c, status: 'aberta' })
  for (const u of estado.dados.usosPacote.filter((u) => u.comandaId === c.id && u.status === 'ativo')) gravar('usosPacote', { ...u, status: 'cancelado' }, 'cancelar')
  for (const m of estado.dados.estoque.filter((m) => m.comandaId === c.id && m.status === 'ativo')) gravar('estoque', { ...m, status: 'cancelado' }, 'cancelar')
  const ag = c.agendamentoId ? estado.dados.agenda.find((a) => a.id === c.agendamentoId) : undefined
  if (ag && ag.status === 'Feito') gravar('agenda', { ...ag, status: 'Agendado' }, 'editar')
}

/** Reabre uma comanda finalizada: volta a ficar aberta (sai do caixa) até ser finalizada de novo. */
export function reabrirComanda(id: string) {
  const c = estado.dados.comandas.find((x) => x.id === id) ?? falha('Comanda não encontrada.')
  if (c.status !== 'finalizada') return
  if (comandaEmDiaFechado(c)) falha('Caixa fechado. Reabra o caixa do dia antes de reabrir a comanda.')
  gravar('comandas', { ...c, status: 'aberta' }, 'editar')
  desfazerFinalizada(c)
  emitir()
}

/** Salva na agenda: grava a comanda aberta (sem exigir pagamento) e leva dia, horário e serviços para o agendamento. */
export function salvarComandaAberta(f: FormComanda): string {
  const d = estado.dados
  const anterior = f.id ? d.comandas.find((c) => c.id === f.id) : undefined
  if (anterior?.status === 'finalizada') {
    if (comandaEmDiaFechado(anterior)) falha('Caixa fechado. Reabra o caixa do dia antes de editar.')
    desfazerFinalizada(anterior)
  }
  const itens: ComandaItem[] = f.itens.filter((i) => i.itemId).map((i) => {
    const cat = d.catalogo.find((c) => c.id === i.itemId) ?? falha('Item não encontrado.')
    const valor = Number(i.valor) || 0
    if (valor < 0) falha('Confira os valores da comanda.')
    const ant = anterior?.itens.find((x) => x.id === i.id)
    return { id: ant?.id ?? i.id ?? novoId('ci'), itemId: cat.id, nome: cat.nome, tipo: cat.tipo, valor: round2(valor), taxaHistorica: ant?.itemId === cat.id ? ant.taxaHistorica : null }
  })
  const id = anterior?.id ?? f.id ?? novoId('cmd')
  const c: Comanda = {
    ...(anterior ?? ({} as Comanda)), id, agendamentoId: f.agendamentoId, data: f.data, hora: f.hora, clienteId: f.clienteId, barbeiroId: f.barbeiroId,
    itens, pagamento: (f.pagamento || '') as Pagamento, pago: Number(f.pagoInformado) || 0, recebidoEm: null, pacoteId: f.pacoteId, regiaoId: f.regiaoId ?? anterior?.regiaoId, status: 'aberta',
    numero: anterior?.numero ?? proximoNumero(d),
  }
  gravar('comandas', c, anterior ? 'editar' : 'criar')
  const ag = f.agendamentoId ? estado.dados.agenda.find((a) => a.id === f.agendamentoId) : undefined
  if (ag) {
    gravar('agenda', { ...agendamentoDaComanda(f, itens, ag), status: ag.status === 'Feito' ? 'Agendado' : ag.status }, 'editar')
  }
  emitir()
  return id
}

export function cancelarComanda(id: string, motivo: string) {
  const c = estado.dados.comandas.find((x) => x.id === id) ?? falha('Comanda não encontrada.')
  if (!motivo.trim()) falha('Informe o motivo do cancelamento.')
  if (comandaEmDiaFechado(c)) falha('Caixa fechado. Reabra o dia antes de cancelar.')
  gravar('comandas', { ...c, status: 'cancelada', canceladaEm: agora(), motivoCancelamento: motivo.trim() }, 'cancelar')
  lancarTaxa({ ...c, status: 'cancelada' })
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
  gravar('clientes', { ...(atual ?? { criadoEm: agora(), ativo: true }), id, nome, telefone: p.telefone.trim(), email: p.email?.trim() ?? '', endereco: p.endereco?.trim() ?? '', observacoes: p.observacoes?.trim() ?? '', appErro: undefined } as Dados['clientes'][number], atual ? 'editar' : 'criar')
  emitir()
  return id
}
/** Cadastra o WhatsApp do cliente. Quem já está no app é gravado lá primeiro, porque o telefone do app vale sobre o da Gestão. */
export async function salvarWhatsapp(id: string, telefone: string) {
  const achar = () => estado.dados.clientes.find((x) => x.id === id) ?? falha('Cliente não encontrado.')
  const numero = numeroWhatsapp(telefone) ?? falha('Informe o WhatsApp com DDD.')
  const outro = estado.dados.clientes.find((x) => x.id !== id && x.ativo && numeroWhatsapp(x.telefone) === numero)
  if (outro) falha(`Este telefone já é de outro cliente: ${outro.nome}.`)
  const { appId } = achar()
  if (appId) await (ponte ?? falha('Sem conexão com o app. Tente de novo.')).salvarTelefone(appId, telefone.trim())
  gravar('clientes', { ...achar(), telefone: telefone.trim(), appErro: undefined }, 'editar')
  emitir()
}
export function movimentarSaldo(p: { clienteId: string; data: string; tipo: 'Entrada' | 'Saída'; valor: number; pagamento: Pagamento | null; motivo: string }) {
  if (!(p.valor > 0)) falha('Informe um valor maior que zero.')
  if (p.tipo === 'Saída' && !p.motivo.trim()) falha('Informe o motivo da saída.')
  if (p.tipo === 'Entrada' && !p.clienteId && !p.motivo.trim()) falha('Descreva a entrada ou escolha o cliente.')
  if (p.tipo === 'Entrada' && caixaFechado(p.data)) falha('Caixa fechado.')
  const m: MovimentoSaldo = {
    id: novoId('sal'), criadoEm: agora(), atualizadoEm: agora(), sync: 'pendente', ...p, valor: round2(p.valor), status: 'ativo',
    taxaForma: p.tipo === 'Entrada' ? taxaDaForma(estado.dados, p.pagamento ?? '') : undefined,
  }
  gravar('saldos', m, 'criar')
  lancarTaxaSaldo(m)
  emitir()
}
export function cancelarMovimentoSaldo(id: string) {
  const m = estado.dados.saldos.find((x) => x.id === id) ?? falha('Movimento não encontrado.')
  if (m.tipo === 'Entrada' && caixaFechado(m.data)) falha('Caixa fechado.')
  gravar('saldos', { ...m, status: 'cancelado' }, 'cancelar')
  lancarTaxaSaldo({ ...m, status: 'cancelado' })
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
  if (x.comandaId) falha('Esta taxa vem da comanda. Para mudar, edite ou cancele a comanda.')
  if (ehTaxa(x)) falha('Esta taxa vem de outro lançamento. Para tirar, cancele a venda do pacote ou estorne a entrada.')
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
export function venderPacote(p: Omit<Dados['pacotes'][number], keyof Base | 'status' | 'taxaHistorica' | 'taxaForma'>) {
  if (!p.clienteId || !p.nome.trim() || p.creditosCabelo + p.creditosBarba <= 0) falha('Preencha cliente, nome e créditos.')
  if (caixaFechado(p.vendidoEm)) falha('Caixa fechado.')
  const novo: Pacote = {
    id: novoId('pac'), criadoEm: agora(), atualizadoEm: agora(), sync: 'pendente', ...p, valor: round2(p.valor), taxaHistorica: taxaParaGravar(estado.dados, '', 'Serviço', p.barbeiroId),
    taxaForma: taxaDaForma(estado.dados, p.pagamento), status: 'Ativo',
  }
  gravar('pacotes', novo, 'criar')
  lancarTaxaPacote(novo)
  emitir()
}
/** Edita a venda do pacote (valor, quantidades, forma…). É a mesma venda: o faturamento e a taxa acompanham o valor novo. */
export function editarPacote(id: string, p: Pick<Pacote, 'clienteId' | 'barbeiroId' | 'nome' | 'creditosCabelo' | 'creditosBarba' | 'vendidoEm' | 'valor' | 'pagamento'>) {
  const atual = estado.dados.pacotes.find((x) => x.id === id) ?? falha('Pacote não encontrado.')
  if (!p.clienteId || !p.nome.trim() || p.creditosCabelo + p.creditosBarba <= 0) falha('Preencha cliente, nome e quantidade de serviços.')
  if (!(p.valor >= 0)) falha('Confira o valor do pacote.')
  if (caixaFechado(atual.vendidoEm) || caixaFechado(p.vendidoEm)) falha('Caixa fechado.')
  const s = saldoPacote(estado.dados, id)
  if (p.creditosCabelo < s.usadosCabelo || p.creditosBarba < s.usadosBarba) falha('A quantidade não pode ser menor que a já usada pelo cliente.')
  if (p.clienteId !== atual.clienteId && s.usadosCabelo + s.usadosBarba > 0) falha('Este pacote já foi usado: não dá para trocar o cliente.')
  const novo: Pacote = { ...atual, ...p, valor: round2(p.valor), taxaForma: taxaDaForma(estado.dados, p.pagamento, atual) }
  gravar('pacotes', novo, 'editar')
  lancarTaxaPacote(novo)
  emitir()
}
export function mudarStatusPacote(id: string, status: 'Ativo' | 'Encerrado' | 'Cancelado') {
  const p = estado.dados.pacotes.find((x) => x.id === id) ?? falha('Pacote não encontrado.')
  // Cancelar (ou desfazer o cancelamento) muda o recebido do dia da venda; encerrar não muda.
  if ((status === 'Cancelado') !== (p.status === 'Cancelado') && caixaFechado(p.vendidoEm)) falha('Caixa fechado no dia da venda. Reabra o dia antes de cancelar o pacote.')
  gravar('pacotes', { ...p, status }, status === 'Cancelado' ? 'cancelar' : 'editar')
  lancarTaxaPacote({ ...p, status })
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
  gravar('catalogo', { ...(atual ?? { criadoEm: agora() }), ...p, id: p.id ?? novoId('it'), appErro: undefined } as Dados['catalogo'][number], atual ? 'editar' : 'criar')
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
  if (ponte && !estado.appLido) return // com o app ligado, o barbeiro vem dos profissionais do app
  const inativo = estado.dados.barbeiros[0]
  gravar('barbeiros', { ...(inativo ?? { id: novoId('bar'), criadoEm: agora(), comissaoGeral: 1 }), nome: inativo?.nome ?? nome, ativo: true } as Dados['barbeiros'][number], inativo ? 'editar' : 'criar')
  emitir()
}
// ---------- Ponte com o app principal (agenda, clientes, serviços, profissionais, horários) ----------
let ponte: Ponte | null = null
let ponteTimer: ReturnType<typeof setTimeout> | undefined
let ponteOcupada = false
/** O que o app tem hoje para cada agendamento ligado, para saber o que mudou na Gestão. cliente e profissional: ids do app. */
type NoApp = { status: string; data: string; hora: string; duracao: number; cliente: string | null; profissional: string | null; regiao: string }
let appSnap = new Map<string, NoApp>()
/** Correções da comanda que o app recusou: não insiste até ler o app de novo. */
const correcoesRecusadas = new Map<string, string>()
const chaveRegiao = (r: Dados['agenda'][number]['regiao']) => (r?.fora ? 'fora' : (r?.tipo && r.id) || '')
const comandaDoAgendamento = (d: Dados, id: string) => d.comandas.find((c) => c.agendamentoId === id && c.status !== 'cancelada')
/** Itens que o app mostra em cada agendamento (sem comanda lá, o serviço agendado pelo preço atual). */
let itensSnap = new Map<string, ItemAgenda[]>()
/** Itens que o app recusou: não insiste até ler o app de novo. */
const itensRecusados = new Map<string, string>()
const STATUS_APP: Record<string, AgendaStatus> = { pending: 'Solicitado', approved: 'Agendado', completed: 'Feito', cancelled: 'Cancelado', rejected: 'Cancelado' }
const STATUS_GESTAO: Record<AgendaStatus, string> = { Solicitado: 'pending', Agendado: 'approved', Feito: 'completed', Cancelado: 'cancelled' }
const digitos = (t: string) => t.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')

/** Junta os dados do app na Gestão: o app manda na agenda, nos horários e nos cadastros; a Gestão guarda comissões e financeiro. */
export function mesclarApp(app: AppLeitura) {
  const d = estado.dados
  const ts = agora()
  const base = { criadoEm: ts, atualizadoEm: ts, sync: 'pendente' as const }
  const solo = d.config.perfil !== 'equipe'
  // profissionais
  let barbeiros = [...d.barbeiros]
  for (const p of app.profissionais) {
    const i = barbeiros.findIndex((b) => b.appId === p.id || b.id === p.id)
    if (i >= 0) barbeiros[i] = { ...barbeiros[i], appId: p.id, nome: p.nome, ativo: p.ativo }
    else barbeiros.push({ ...base, id: p.id, appId: p.id, nome: p.nome, ativo: p.ativo, comissaoGeral: solo ? 1 : 0.5 })
  }
  const principal = app.profissionais.find((p) => p.ativo)?.id
  const trocarBarbeiro = new Set<string>()
  if (solo && principal) barbeiros = barbeiros.map((b) => { if (b.appId) return b; trocarBarbeiro.add(b.id); return { ...b, ativo: false } })
  // serviços
  const catalogo = [...d.catalogo]
  for (const s of app.servicos) {
    let i = catalogo.findIndex((c) => c.appId === s.id || c.id === s.id)
    if (i < 0 && !s.excluido) i = catalogo.findIndex((c) => !c.appId && c.tipo === 'Serviço' && c.nome.trim().toLowerCase() === s.nome.trim().toLowerCase())
    const novo = { nome: s.nome, preco: s.preco, duracaoMin: s.duracao, ativo: s.ativo, appId: s.id, excluido: s.excluido || undefined }
    if (i >= 0) catalogo[i] = { ...catalogo[i], ...novo }
    else catalogo.push({ ...base, id: s.id, tipo: 'Serviço', comissaoItem: null, ...novo })
  }
  // clientes (o app guarda nome, telefone, e-mail e endereço; a Gestão acrescenta observações e saldo)
  const clientes = [...d.clientes]
  for (const c of app.clientes) {
    let i = clientes.findIndex((x) => x.appId === c.id || x.id === c.id)
    if (i < 0 && !c.excluido && digitos(c.telefone)) i = clientes.findIndex((x) => !x.appId && digitos(x.telefone) === digitos(c.telefone))
    const novo = { appId: c.id, nome: c.nome, telefone: c.telefone, email: c.email, endereco: c.endereco, bairro: c.bairro || undefined, cidade: c.cidade || undefined, ativo: !c.excluido, excluido: c.excluido || undefined, obsApp: c.observacoes }
    if (i >= 0) clientes[i] = { ...clientes[i], ...novo, observacoes: clientes[i].obsApp !== undefined && clientes[i].obsApp !== c.observacoes ? c.observacoes : clientes[i].observacoes || c.observacoes }
    else clientes.push({ ...base, id: c.id, observacoes: c.observacoes, ...novo })
  }
  const idCli = (appId: string | null) => (appId ? clientes.find((x) => x.appId === appId)?.id ?? appId : '')
  const idBar = (appId: string | null) => (appId ? barbeiros.find((x) => x.appId === appId)?.id ?? appId : '')
  const idSrv = (appId: string | null) => (appId ? catalogo.find((x) => x.appId === appId)?.id ?? appId : '')
  // agenda: o que está no app aparece na Gestão; mudanças da Gestão ainda não enviadas não são sobrescritas
  // sem equipe, agendamentos ainda não enviados do barbeiro antigo da Gestão passam para o profissional do app
  const agenda = d.agenda.map((x) => (principal && !x.appIds?.length && trocarBarbeiro.has(x.barbeiroId) ? { ...x, barbeiroId: barbeiros.find((b) => b.appId === principal)!.id } : x))
  const pend = pendenciasAgenda(d)
  const duracaoAntes = new Map(agenda.map((x) => [x.id, duracaoNoApp(x)]))
  appSnap = new Map()
  itensSnap = new Map()
  itensRecusados.clear()
  correcoesRecusadas.clear()
  let comandas = d.comandas
  for (const a of app.agenda) {
    const srv = app.servicos.find((s) => s.id === a.servicoId)
    itensSnap.set(a.id, a.itens ?? (srv ? [{ servicoId: srv.id, nome: srv.nome, tipo: 'Serviço', valor: srv.preco }] : []))
    // Recusado no app já é "Cancelado" na Gestão: não há mudança para enviar (o banco não aceita recusado virar cancelado).
    appSnap.set(a.id, { status: a.status === 'rejected' ? 'cancelled' : a.status, data: a.data, hora: a.hora, duracao: a.duracao, cliente: a.clienteId, profissional: a.profissionalId, regiao: chaveRegiao(a.regiao) })
    const i = agenda.findIndex((x) => x.id === a.id || x.appIds?.includes(a.id))
    const doApp = { data: a.data, hora: a.hora, status: STATUS_APP[a.status] ?? 'Agendado', ...(a.encaixe ? { encaixe: true } : {}), regiao: a.regiao && { ...a.regiao, servico: idSrv(a.regiao.servico ?? null) || undefined } }
    if (i >= 0) {
      if (pend.has(agenda[i].id)) continue
      const x = agenda[i]
      // agendamento da Gestão com vários serviços vira vários no app: a hora é a do primeiro
      if (x.appIds && x.appIds.length > 1 && x.appIds[0] !== a.id) { agenda[i] = { ...x, status: doApp.status }; continue }
      const temComanda = !!comandaDoAgendamento(d, x.id)
      agenda[i] = { ...x, ...doApp, clienteId: idCli(a.clienteId) || x.clienteId, ...(temComanda ? { barbeiroId: idBar(a.profissionalId) || x.barbeiroId } : {}), appErro: undefined }
      // Remarcado na agenda do app: a comanda ainda aberta acompanha, para não levar o horário antigo de volta ao ser finalizada.
      if (temComanda && (x.data !== a.data || x.hora !== a.hora)) {
        comandas = comandas.map((c) => (c.agendamentoId === x.id && c.status === 'aberta' && c.data === x.data && c.hora === x.hora ? { ...c, data: a.data, hora: a.hora } : c))
      }
    } else agenda.push({ ...base, id: a.id, appIds: [a.id], ...doApp, duracaoMin: a.duracao, clienteId: idCli(a.clienteId), barbeiroId: idBar(a.profissionalId), servicos: a.servicoId ? [idSrv(a.servicoId)] : [], origem: 'app do cliente', endereco: a.endereco || undefined })
  }
  // duração: se a Gestão não mexeu desde a última leitura, vale a do app; se mexeu, a da Gestão será enviada
  agenda.forEach((x, i) => {
    const noApp = duracaoNoApp(x)
    if (noApp && duracaoAntes.get(x.id) === x.duracaoMin && noApp !== x.duracaoMin) agenda[i] = { ...x, duracaoMin: noApp }
  })
  // horários de atendimento: os do app (menor início e maior fim de cada dia, somando os profissionais)
  let config = d.config
  if (app.disponibilidade.length) {
    const horarios: HorarioDia[] = [0, 1, 2, 3, 4, 5, 6].map((dia) => {
      const turnos = juntarTurnos(app.disponibilidade.filter((x) => x.dia === dia))
      return turnos.length ? { dia, aberto: true, inicio: turnos[0].inicio, fim: turnos.at(-1)!.fim, ...(turnos.length > 1 ? { turnos } : {}) } : { dia, aberto: false, inicio: '08:00', fim: '18:00' }
    })
    config = { ...config, horarios, horariosDoApp: true }
  }
  estado.dados = { ...d, barbeiros, catalogo, clientes, agenda, comandas, config }
  estado.appLido = true
  estado.regioes = app.regioes ?? []
  estado.appErro = undefined
  emitir()
}

/** Minutos que o agendamento ocupa hoje no app (soma das linhas, uma por serviço). Indefinido enquanto alguma linha não foi lida. */
function duracaoNoApp(a: Dados['agenda'][number]) {
  const linhas = (a.appIds ?? []).map((id) => appSnap.get(id))
  return linhas.length && linhas.every((x) => x) ? linhas.reduce((s, x) => s + x!.duracao, 0) : undefined
}

/** Por que o horário (ou a última mudança nele) não está na agenda do app. Nulo: está lá, ou está sendo enviado agora. */
export function motivoForaDoApp(a: Dados['agenda'][number]): string | null {
  if (!ponte || !estado.appLido || a.status === 'Cancelado') return null
  if (a.appIds?.length) return a.appErro ? `O app não aceitou a última mudança: ${a.appErro}` : null
  const fora = (motivo: string) => `Fora da agenda do app: ${motivo}`
  if (a.appErro) return fora(a.appErro)
  const cli = estado.dados.clientes.find((x) => x.id === a.clienteId)
  if (!cli?.appId) {
    if (cli?.appErro) return fora(`o app não aceitou o cliente (${cli.appErro})`)
    if (!temDDD(cli?.telefone ?? '')) return fora('o cliente está sem WhatsApp com DDD. Complete em Clientes.')
    if (!cli!.ativo) return fora('o cliente está inativo.')
  }
  if (!estado.dados.barbeiros.find((x) => x.id === a.barbeiroId)?.appId) return fora('o barbeiro não está no app.')
  if (!a.servicos.length) return fora('falta escolher o serviço. Toque em Editar agendamento.')
  for (const id of a.servicos) {
    const s = estado.dados.catalogo.find((x) => x.id === id)
    if (!s?.appId && (s?.tipo !== 'Serviço' || s.appErro)) return fora(`o app não aceitou o serviço${s?.appErro ? ` (${s.appErro})` : ''}.`)
  }
  return null
}

/** O que a comanda mudou no agendamento e o app ainda não tem. Nulo: nada. */
function correcaoDaComanda(d: Dados, a: Dados['agenda'][number]) {
  const ids = a.appIds ?? []
  const s = ids.length ? appSnap.get(ids[0]) : undefined
  if (!s || a.status === 'Cancelado' || s.status === 'cancelled' || !comandaDoAgendamento(d, a.id)) return null
  const cliente = d.clientes.find((x) => x.id === a.clienteId)?.appId
  const profissional = d.barbeiros.find((x) => x.id === a.barbeiroId)?.appId
  const regiao = chaveRegiao(a.regiao)
  const p = {
    ...(cliente && cliente !== s.cliente ? { clienteId: cliente } : {}), ...(profissional && profissional !== s.profissional ? { profissionalId: profissional } : {}),
    ...(s.data !== a.data || s.hora !== a.hora ? { data: a.data, hora: a.hora } : {}),
    ...(regiao !== s.regiao && regiao !== 'fora' && !(a.regiao?.tipo && !a.regiao.id) ? { regiaoId: regiao } : {}),
  }
  const quer = JSON.stringify(p)
  return Object.keys(p).length && correcoesRecusadas.get(a.id) !== quer ? { ids, p, quer } : null
}

/** Agendamentos ligados ao app cujo status/data/hora na Gestão é diferente do que o app tem. */
function pendenciasAgenda(d: Dados) {
  const out = new Set<string>()
  for (const a of d.agenda) for (const [k, id] of (a.appIds ?? []).entries()) {
    const s = appSnap.get(id)
    if (k === 0 && correcaoDaComanda(d, a)) out.add(a.id)
    if (s && (s.status !== STATUS_GESTAO[a.status] || (k === 0 && (s.data !== a.data || s.hora !== a.hora)))) out.add(a.id)
  }
  return out
}

/** Preço de um serviço no atendimento. O que foi agendado vale o valor gravado; se trocar, o ajuste em R$ conta só no primeiro e o de % em todos. */
export function precoNaRegiao(a: Pick<Dados['agenda'][number], 'regiao'> | undefined, itemId: string, preco: number, primeiro: boolean) {
  const r = a?.regiao
  if (!r?.tipo) return preco
  if (primeiro && r.valor !== undefined && r.servico === itemId) return r.valor
  return primeiro || r.tipo === 'percent' ? round2(preco + valorAjuste(r.tipo, r.ajuste, preco)) : preco
}

/** O que o agendamento deve mostrar no app: os itens da comanda ou, sem comanda, os serviços do agendamento. */
function itensParaApp(d: Dados, a: Dados['agenda'][number]): { itens: ItemAgenda[]; daComanda: boolean } {
  const c = d.comandas.find((x) => x.agendamentoId === a.id && x.status !== 'cancelada')
  const cat = (id: string) => d.catalogo.find((x) => x.id === id)
  if (c?.itens.length) return { daComanda: true, itens: c.itens.map((i) => ({ servicoId: (i.tipo === 'Serviço' && cat(i.itemId)?.appId) || null, nome: i.nome, tipo: i.tipo, valor: i.valor })) }
  return { daComanda: false, itens: a.servicos.flatMap((s, i) => { const k = cat(s); return k ? [{ servicoId: k.appId ?? null, nome: k.nome, tipo: k.tipo, valor: precoNaRegiao(a, s, k.preco, i === 0) }] : [] }) }
}
const chaveItens = (l: ItemAgenda[], comValor: boolean) => JSON.stringify(l.map((i) => [i.servicoId ?? i.nome, ...(comValor ? [round2(i.valor)] : [])]))

/** Agendamentos cujos serviços, valores ou duração no app são diferentes dos da Gestão. Sem comanda, só os serviços contam (o preço de tabela pode mudar). */
function pendenciasItens(d: Dados) {
  return d.agenda.flatMap((a) => {
    const ids = (a.appIds ?? []).filter((id) => itensSnap.has(id))
    if (!ids.length || ids[0] !== a.appIds![0] || a.status === 'Cancelado') return []
    const { itens, daComanda } = itensParaApp(d, a)
    const chave = chaveItens(itens, daComanda)
    const quer = `${chave} ${a.duracaoMin}`
    const noApp = duracaoNoApp(a)
    // sem nenhum serviço ligado ao app, ele mantém a duração que já tinha
    const mudouDuracao = noApp !== undefined && noApp !== a.duracaoMin && a.duracaoMin > 0 && itens.some((i) => i.servicoId)
    const mudouItens = chave !== chaveItens(ids.flatMap((id) => itensSnap.get(id)!), daComanda)
    if (!itens.length || !(mudouItens || mudouDuracao) || itensRecusados.get(a.id) === quer) return []
    return [{ a, ids, itens, quer }]
  })
}

function atualizarRegistro<E extends 'clientes' | 'catalogo' | 'agenda'>(ent: E, id: string, p: Partial<Dados[E][number]>) {
  estado.dados = { ...estado.dados, [ent]: (estado.dados[ent] as Base[]).map((x) => (x.id === id ? { ...x, ...p } : x)) }
}

/** Envia ao app o que nasceu ou mudou na Gestão. Erros de rede tentam de novo; recusas do app ficam anotadas no registro. */
async function enviarApp() {
  if (!ponte || ponteOcupada || !estado.appLido) return
  ponteOcupada = true
  let mudou = false
  let erroRede = false
  const p = ponte
  const tentar = async (f: () => Promise<void>, marcar: (msg: string) => void) => {
    try { await f() } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (/fetch|network|rede|conex|timeout/i.test(msg)) erroRede = true
      else { marcar(msg); mudou = true }
    }
  }
  try {
    for (const c of estado.dados.clientes.filter((x) => !x.appId && !x.appErro && x.ativo && digitos(x.telefone))) {
      await tentar(async () => { const id = await p.criarCliente({ nome: c.nome, telefone: c.telefone, email: c.email ?? '', endereco: c.endereco ?? '', observacoes: c.observacoes ?? '' }); atualizarRegistro('clientes', c.id, { appId: id }); mudou = true },
        (m) => atualizarRegistro('clientes', c.id, { appErro: m }))
    }
    for (const s of estado.dados.catalogo.filter((x) => x.tipo === 'Serviço' && !x.appErro)) {
      if (s.appId && !servicoMudou(s)) continue
      await tentar(async () => { const id = await p.salvarServico({ appId: s.appId, nome: s.nome, preco: s.preco, duracao: s.duracaoMin || 30, ativo: s.ativo }); atualizarRegistro('catalogo', s.id, { appId: id }); servSnap.set(id, JSON.stringify([s.nome, s.preco, s.duracaoMin || 30, s.ativo])); mudou = true },
        (m) => atualizarRegistro('catalogo', s.id, { appErro: m }))
    }
    const d = estado.dados
    for (const a of d.agenda.filter((x) => !x.appIds?.length && !x.appErro && x.status !== 'Cancelado')) {
      const cli = d.clientes.find((x) => x.id === a.clienteId)?.appId
      const bar = d.barbeiros.find((x) => x.id === a.barbeiroId)?.appId
      const srv = a.servicos.map((sid) => d.catalogo.find((x) => x.id === sid)?.appId)
      if (!cli || !bar || !srv.length || srv.some((x) => !x)) continue // espera cliente/serviço chegarem ao app
      await tentar(async () => {
        const ids = await p.agendar({ profissionalId: bar, clienteId: cli, data: a.data, hora: a.hora, servicoIds: srv as string[], encaixe: a.encaixe, regiaoId: a.regiao?.id })
        const servico = (k: number) => estado.dados.catalogo.find((x) => x.appId === srv[k])
        ids.forEach((id, k) => appSnap.set(id, { status: 'approved', data: k ? '' : a.data, hora: k ? '' : a.hora, duracao: servico(k)?.duracaoMin || 30, cliente: cli, profissional: bar, regiao: k ? '' : chaveRegiao(a.regiao) })) // o app usa a duração do serviço
        ids.forEach((id, k) => { const s = servico(k); if (s) itensSnap.set(id, [{ servicoId: s.appId!, nome: s.nome, tipo: 'Serviço', valor: precoNaRegiao(a, s.id, s.preco, k === 0) }]) })
        atualizarRegistro('agenda', a.id, { appIds: ids }); mudou = true
      }, (m) => atualizarRegistro('agenda', a.id, { appErro: m }))
    }
    for (const { a, ids, itens, quer } of pendenciasItens(estado.dados)) {
      await tentar(async () => {
        await p.sincronizarItens(ids, itens, a.duracaoMin)
        itensSnap.set(ids[0], itens)
        const s = appSnap.get(ids[0])
        if (s) appSnap.set(ids[0], { ...s, duracao: a.duracaoMin })
        for (const id of ids.slice(1)) { itensSnap.delete(id); appSnap.delete(id) }
        atualizarRegistro('agenda', a.id, { appIds: [ids[0]], appErro: undefined }); mudou = true
      }, (m) => { itensRecusados.set(a.id, quer); atualizarRegistro('agenda', a.id, { appErro: m }) })
    }
    for (const id of pendenciasAgenda(estado.dados)) {
      const a = estado.dados.agenda.find((x) => x.id === id)!
      // Com comanda, o que foi corrigido nela vale no app mesmo em horário passado ou ocupado.
      const correcao = correcaoDaComanda(estado.dados, a)
      if (correcao) {
        let recusou = false
        await tentar(async () => {
          const { ids, p: muda } = correcao
          await p.corrigirPelaComanda(ids, muda)
          ids.forEach((aid, k) => { const s = appSnap.get(aid); if (s) appSnap.set(aid, { ...s, cliente: muda.clienteId ?? s.cliente, profissional: muda.profissionalId ?? s.profissional, regiao: muda.regiaoId ?? s.regiao, ...(k ? {} : { data: a.data, hora: a.hora }) }) })
          if (a.appErro) { atualizarRegistro('agenda', a.id, { appErro: undefined }); mudou = true }
        }, (m) => { recusou = true; correcoesRecusadas.set(a.id, correcao.quer); atualizarRegistro('agenda', a.id, { appErro: m }) })
        if (erroRede || recusou) continue
      }
      for (const [k, aid] of (a.appIds ?? []).entries()) {
        const s = appSnap.get(aid)
        if (!s) continue
        const status = STATUS_GESTAO[a.status]
        const mov = k === 0 && (s.data !== a.data || s.hora !== a.hora) ? { data: a.data, hora: a.hora } : {}
        if (s.status === status && !('data' in mov)) continue
        await tentar(async () => { await p.atualizarAgendamento(aid, { ...(s.status !== status ? { status } : {}), ...mov }); appSnap.set(aid, { ...s, status, data: k ? s.data : a.data, hora: k ? s.hora : a.hora }); if (a.appErro) { atualizarRegistro('agenda', a.id, { appErro: undefined }); mudou = true } },
          (m) => atualizarRegistro('agenda', a.id, { appErro: m }))
      }
    }
  } finally {
    ponteOcupada = false
    estado.appErro = erroRede ? 'Sem conexão com o app. Tentando de novo.' : undefined
    if (mudou) emitir(); else avisar()
    if (erroRede) { clearTimeout(ponteTimer); ponteTimer = setTimeout(() => { void enviarApp() }, 10000) }
  }
}
const servSnap = new Map<string, string>()
function servicoMudou(s: Dados['catalogo'][number]) {
  const atual = JSON.stringify([s.nome, s.preco, s.duracaoMin || 30, s.ativo])
  const antes = servSnap.get(s.appId!)
  return antes !== undefined && antes !== atual
}
function agendarApp() { if (ponte) { clearTimeout(ponteTimer); ponteTimer = setTimeout(() => { void enviarApp() }, 300) } }

/** Liga a Gestão ao app principal: lê agenda, clientes, serviços, profissionais e horários, e passa a enviar o que mudar. */
export async function conectarApp(p: Ponte) {
  ponte = p
  try {
    const app = await p.ler()
    if (ponte !== p) return
    servSnap.clear()
    for (const s of app.servicos) servSnap.set(s.id, JSON.stringify([s.nome, s.preco, s.duracao, s.ativo]))
    mesclarApp(app)
    await enviarApp()
  } catch (e) {
    estado.appErro = 'Não consegui ler o app: ' + (e instanceof Error ? e.message : String(e)); avisar()
    setTimeout(() => { if (ponte === p) void conectarApp(p) }, 10000)
  }
}
/** Envia já o que está esperando (nuvem e app), sem esperar mais que ~8 s. O que não sair fica na fila, como sempre. */
export async function enviarAgora() {
  const fim = Date.now() + 8000
  const pausa = () => new Promise((r) => setTimeout(r, 100))
  const tudo = (async () => {
    clearTimeout(timer); await enviar()
    while (ponteOcupada && Date.now() < fim) await pausa()
    clearTimeout(ponteTimer); await enviarApp()
  })()
  await Promise.race([tudo, new Promise((r) => setTimeout(r, Math.max(0, fim - Date.now())))])
}
export function desconectarApp() { ponte = null; clearTimeout(ponteTimer); appSnap = new Map(); itensSnap = new Map(); itensRecusados.clear(); correcoesRecusadas.clear(); servSnap.clear() }
export function atualizarDoApp() { if (ponte && !ponteOcupada) void conectarApp(ponte) }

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
/** Tipo, taxa (fração) e dias para recebimento de uma forma. Vale para as próximas comandas finalizadas. */
export function salvarCondicaoForma(nome: string, p: Pick<FormaPagamento, 'tipo' | 'taxa' | 'dias'>) {
  if (PAGAMENTOS_ESPECIAIS.includes(nome)) falha('Essa forma não tem taxa.')
  if (p.taxa != null && !(p.taxa >= 0 && p.taxa < 1)) falha('Informe uma taxa entre 0% e 99%.')
  if (p.dias != null && !(Number.isInteger(p.dias) && p.dias >= 0 && p.dias <= 365)) falha('Informe os dias para recebimento, de 0 a 365.')
  const f = estado.dados.config.formasPagamento.map((x) => (x.nome === nome ? { ...x, ...p } : x))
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
