// Motor de cálculo. Cada função reproduz uma fórmula do "Modelo de gestão BLS" (aba e célula indicadas).
// Regra geral do modelo: Bruto usa a data do atendimento (Diário A); Recebido usa a data de pagamento (Diário L).
// Diferença pedida pela Talita: o faturamento conta cada venda uma vez só. O pacote conta na venda (o uso não), e o
// fiado conta quando o cliente paga. Na planilha modelo, os dois somavam duas vezes no Bruto.
import type { Dados, Despesa, LinhaDiario, Comanda, FormaPagamento, ItemTipo, Pagamento, TaxaForma, TipoForma } from './types.ts'
import { PAGAMENTOS_CAIXA, PAGAMENTOS_ESPECIAIS } from './types.ts'

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const inMonth = (iso: string | null, ano: number, mes: number) => !!iso && iso.startsWith(`${ano}-${String(mes).padStart(2, '0')}`)
const between = (iso: string | null, ini: string, fimExclusivo: string) => !!iso && iso >= ini && iso < fimExclusivo
const sum = <T,>(xs: T[], f: (x: T) => number) => round2(xs.reduce((a, x) => a + f(x), 0))

/**
 * Diário J (% Comissão):
 * taxa histórica informada > entrada de saldo = 0 > comissão do item na Config > produto sem regra = 0 > % geral do barbeiro.
 */
export function taxaComissao(d: Dados, p: { itemId: string; tipo: ItemTipo | ''; barbeiroId: string; operacao: string; taxaHistorica: number | null }): number {
  if (p.taxaHistorica != null) return p.taxaHistorica
  if (p.operacao === 'Entrada de saldo') return 0
  const item = d.catalogo.find((c) => c.id === p.itemId)
  if (item && item.comissaoItem != null) return item.comissaoItem
  if (p.tipo === 'Produto') return 0
  return d.barbeiros.find((b) => b.id === p.barbeiroId)?.comissaoGeral ?? 0
}

/** Taxa que fica gravada no item quando a comanda é finalizada (Diário P), para não recalcular o histórico. */
export function taxaParaGravar(d: Dados, itemId: string, tipo: ItemTipo, barbeiroId: string): number {
  return taxaComissao(d, { itemId, tipo, barbeiroId, operacao: 'Atendimento', taxaHistorica: null })
}

export const totalComanda = (c: Pick<Comanda, 'itens'>) => sum(c.itens, (i) => Number(i.valor) || 0)

/** Fiado, Pacote, Parceria e Presente não são entrada de dinheiro (o pacote já entrou no caixa quando foi vendido). */
export const semDinheiro = (pagamento: Pagamento | '') => PAGAMENTOS_ESPECIAIS.includes(pagamento)

/** Comanda C16: valor pago efetivo = 0 no fiado e nas outras formas sem dinheiro; em branco = total; senão o informado. */
export function pagoEfetivo(pagamento: Pagamento | '', informado: number | '' | null, total: number): number {
  if (semDinheiro(pagamento)) return 0
  if (informado === '' || informado == null) return total
  return Number(informado)
}

/** Quanto da comanda ficou no fiado: tudo na forma Fiado; nas formas com dinheiro, o que faltou pagar. */
export function fiadoComanda(c: Pick<Comanda, 'itens' | 'pagamento' | 'pago'>): number {
  if (c.pagamento === 'Fiado') return totalComanda(c)
  if (semDinheiro(c.pagamento)) return 0
  return Math.max(0, round2(totalComanda(c) - c.pago))
}

/** Divide o valor pago entre os itens, na proporção de cada um; os centavos que sobram ficam no último. */
function ratear(valores: number[], pago: number): number[] {
  const total = sum(valores, (v) => v)
  if (total === pago || !total) return valores
  let resta = pago
  return valores.map((v, i) => { const x = i === valores.length - 1 ? round2(resta) : round2((pago * v) / total); resta -= x; return x })
}

/** Gera as linhas do Diário (A–P) a partir das comandas finalizadas e das entradas de saldo. */
export function diario(d: Dados): LinhaDiario[] {
  const nomeCli = (id: string) => d.clientes.find((c) => c.id === id)?.nome ?? ''
  const nomeBar = (id: string) => d.barbeiros.find((b) => b.id === id)?.nome ?? ''
  const rows: LinhaDiario[] = []
  for (const c of d.comandas) {
    if (c.status !== 'finalizada') continue
    const primeiroServico = c.itens.find((i) => i.tipo === 'Serviço')?.id
    const devendo = fiadoComanda(c)
    const pagos = ratear(c.itens.map((i) => round2(Number(i.valor) || 0)), round2(totalComanda(c) - devendo))
    for (const [n, it] of c.itens.entries()) {
      const operacao = it.id === primeiroServico ? 'Atendimento' : 'Item adicional'
      const valor = round2(Number(it.valor) || 0)
      const taxa = taxaComissao(d, { itemId: it.itemId, tipo: it.tipo, barbeiroId: c.barbeiroId, operacao, taxaHistorica: it.taxaHistorica })
      const comissao = valor ? round2(valor * taxa) : 0 // H
      const pago = semDinheiro(c.pagamento) ? 0 : pagos[n] // K
      const fiado = devendo ? round2(valor - pagos[n]) : 0
      const faturado = c.pagamento === 'Pacote' ? 0 : round2(valor - fiado) // o pacote já foi faturado na venda
      rows.push({
        id: it.id, data: c.data, cliente: nomeCli(c.clienteId), barbeiro: nomeBar(c.barbeiroId), item: it.nome, tipo: it.tipo,
        valor, pagamento: c.pagamento, comissao, liquido: round2(valor - comissao), taxa: valor ? taxa : 0, pago, faturado, fiado,
        recebidoEm: semDinheiro(c.pagamento) ? null : c.recebidoEm, comandaId: c.id, agendaId: c.agendamentoId ?? '',
        operacao, taxaHistorica: it.taxaHistorica, barbeiroId: c.barbeiroId, clienteId: c.clienteId,
      })
    }
  }
  for (const p of d.pacotes) {
    if (p.status === 'Cancelado') continue
    // Modelo, Diário linha 9: a venda do pacote é uma linha própria ("Venda de pacote"), com comissão pela regra normal.
    const taxa = taxaComissao(d, { itemId: '', tipo: 'Serviço', barbeiroId: p.barbeiroId, operacao: 'Venda de pacote', taxaHistorica: p.taxaHistorica ?? null })
    const valor = round2(p.valor)
    const comissao = round2(valor * taxa)
    const naoPago = p.pagamento === 'Fiado'
    rows.push({
      id: p.id, data: p.vendidoEm, cliente: nomeCli(p.clienteId), barbeiro: nomeBar(p.barbeiroId), item: p.nome, tipo: 'Serviço', valor,
      pagamento: p.pagamento, comissao, liquido: round2(valor - comissao), taxa: valor ? taxa : 0, pago: naoPago ? 0 : valor, faturado: naoPago ? 0 : valor, fiado: naoPago ? valor : 0,
      recebidoEm: naoPago ? null : p.vendidoEm, comandaId: p.id, agendaId: '', operacao: 'Venda de pacote', taxaHistorica: p.taxaHistorica ?? null,
      barbeiroId: p.barbeiroId, clienteId: p.clienteId,
    })
  }
  for (const m of d.saldos) {
    if (m.status !== 'ativo' || m.tipo !== 'Entrada') continue
    // Modelo, Diário linha 10: a entrada de saldo tem F = K = valor e comissão zero (J). É quando o fiado conta como faturamento.
    const valor = round2(m.valor)
    rows.push({
      id: m.id, data: m.data, cliente: nomeCli(m.clienteId), barbeiro: '', item: m.clienteId ? 'Entrada de saldo' : m.motivo || 'Entrada avulsa', tipo: 'Produto', valor,
      pagamento: m.pagamento ?? '', comissao: 0, liquido: valor, taxa: 0, pago: valor, faturado: valor, fiado: 0, recebidoEm: m.data,
      comandaId: m.id, agendaId: '', operacao: 'Entrada de saldo', taxaHistorica: null, barbeiroId: '', clienteId: m.clienteId,
    })
  }
  return rows.sort((a, b) => a.data.localeCompare(b.data))
}

const despesasAtivas = (d: Dados) => d.despesas.filter((x) => x.status === 'ativa')

/** Resumo C–J para um mês do ano de referência. */
export function resumoMes(d: Dados, mes: number, ano = d.config.ano, linhas = diario(d)) {
  const doMes = linhas.filter((l) => inMonth(l.data, ano, mes))
  const desp = despesasAtivas(d).filter((x) => inMonth(x.data, ano, mes))
  const bruto = sum(doMes, (l) => l.faturado) // C
  const comissoes = sum(doMes, (l) => l.comissao) // D
  const fixas = sum(desp.filter((x) => x.tipo === 'Fixa'), (x) => x.valor) // E
  const variaveis = sum(desp.filter((x) => x.tipo === 'Variável'), (x) => x.valor) // F
  const despesas = round2(fixas + variaveis) // G
  const resultado = round2(bruto - comissoes - despesas) // H
  const margem = bruto === 0 ? 0 : resultado / bruto // I
  const recebido = sum(linhas.filter((l) => inMonth(l.recebidoEm, ano, mes)), (l) => l.pago) // J
  const atendimentos = doMes.filter((l) => l.operacao === 'Atendimento').length
  return { mes, bruto, comissoes, fixas, variaveis, despesas, resultado, margem, recebido, atendimentos, ticket: atendimentos ? round2(bruto / atendimentos) : 0 }
}

export function resumoAno(d: Dados, ano = d.config.ano) {
  const linhas = diario(d)
  const meses = Array.from({ length: 12 }, (_, i) => resumoMes(d, i + 1, ano, linhas))
  const t = (k: 'bruto' | 'comissoes' | 'fixas' | 'variaveis' | 'despesas' | 'resultado' | 'recebido' | 'atendimentos') => sum(meses, (m) => m[k])
  const total = { bruto: t('bruto'), comissoes: t('comissoes'), fixas: t('fixas'), variaveis: t('variaveis'), despesas: t('despesas'), resultado: t('resultado'), recebido: t('recebido'), atendimentos: t('atendimentos') }
  return { meses, total: { ...total, margem: total.bruto ? total.resultado / total.bruto : 0, ticket: total.atendimentos ? round2(total.bruto / total.atendimentos) : 0 } }
}

/** Formas cadastradas que viram dinheiro no caixa (todas menos Fiado, Pacote, Parceria e Presente). */
export function formasCaixa(d: Dados): string[] {
  const f = (d.config.formasPagamento ?? []).map((x) => x.nome).filter((n) => !PAGAMENTOS_ESPECIAIS.includes(n))
  const usadas = [...new Set([...d.comandas.map((c) => c.pagamento), ...d.saldos.map((s) => s.pagamento ?? '')])].filter((n) => n && !PAGAMENTOS_ESPECIAIS.includes(n) && !f.includes(n))
  return f.length ? [...f, ...usadas] : PAGAMENTOS_CAIXA
}

/** Entradas B5:B10 — recebimentos efetivos de um dia, por forma. */
export function entradasDia(d: Dados, data: string, linhas = diario(d)) {
  const doDia = linhas.filter((l) => l.recebidoEm === data)
  const porForma = formasCaixa(d).map((f) => ({ forma: f, valor: sum(doDia.filter((l) => l.pagamento === f), (l) => l.pago) }))
  return { porForma, total: sum(porForma, (x) => x.valor), linhas: doDia }
}

/** Caixa C–H de um dia. */
export function caixaDia(d: Dados, data: string, linhas = diario(d)) {
  const doDia = linhas.filter((l) => l.data === data)
  const atendimentos = doDia.filter((l) => l.operacao === 'Atendimento').length // C
  const bruto = sum(doDia, (l) => l.faturado) // D
  const recebido = sum(linhas.filter((l) => l.recebidoEm === data), (l) => l.pago) // E
  const saidas = sum(despesasAtivas(d).filter((x) => x.data === data), (x) => x.valor) // F
  const fiado = sum(doDia, (l) => l.fiado) // H
  const estado = d.caixas.find((c) => c.data === data)?.estado ?? 'Aberto' // B
  return { data, estado, atendimentos, bruto, recebido, saidas, saldo: round2(recebido - saidas), fiado, ticket: atendimentos ? round2(bruto / atendimentos) : 0 }
}

/** Dias do mês: Caixa dia a dia. Ticket usa só atendimentos (não o número de linhas). */
export function diasDoMes(d: Dados, ano: number, mes: number) {
  const linhas = diario(d)
  const n = new Date(Date.UTC(ano, mes, 0)).getUTCDate()
  return Array.from({ length: n }, (_, i) => caixaDia(d, `${ano}-${String(mes).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`, linhas))
}

/** Clientes C: entradas de saldo − fiado (− saídas de saldo registradas pelo app). */
export function saldoCliente(d: Dados, clienteId: string, linhas = diario(d)) {
  const entradas = sum(linhas.filter((l) => l.clienteId === clienteId && l.operacao === 'Entrada de saldo'), (l) => l.pago)
  const fiado = sum(linhas.filter((l) => l.clienteId === clienteId), (l) => l.fiado)
  const saidas = sum(d.saldos.filter((m) => m.status === 'ativo' && m.tipo === 'Saída' && m.clienteId === clienteId), (m) => m.valor)
  return round2(entradas - fiado - saidas)
}

/** O que o cliente ainda tem em aberto: saldo (negativo = deve) e pacotes com serviço para usar. */
export function pendenciasCliente(d: Dados, clienteId: string, linhas = diario(d)) {
  const pacotes = d.pacotes.filter((p) => p.clienteId === clienteId && p.status === 'Ativo').filter((p) => { const s = saldoPacote(d, p.id); return s.restamCabelo + s.restamBarba > 0 }).length
  return { saldo: saldoCliente(d, clienteId, linhas), pacotes }
}

/** Clientes para mostrar nas listas: os em uso e os excluídos no app que ainda têm saldo ou pacote em aberto. */
export function clientesVisiveis(d: Dados, linhas?: LinhaDiario[]) {
  if (d.clientes.every((c) => c.ativo)) return d.clientes
  const l = linhas ?? diario(d)
  return d.clientes.filter((c) => { if (c.ativo) return true; const p = pendenciasCliente(d, c.id, l); return p.saldo !== 0 || p.pacotes > 0 })
}

/** A receber B–D por cliente: fiado − entradas, nunca negativo. */
export function aReceber(d: Dados) {
  const linhas = diario(d)
  return d.clientes
    .map((c) => {
      const fiado = sum(linhas.filter((l) => l.clienteId === c.id), (l) => l.fiado)
      const entradas = sum(linhas.filter((l) => l.clienteId === c.id && l.operacao === 'Entrada de saldo'), (l) => l.pago)
      return { cliente: c, fiado, entradas, pendente: Math.max(0, round2(fiado - entradas)) }
    })
    .filter((x) => x.fiado > 0 || x.entradas > 0)
}

/** Comissões D: por barbeiro entre início e fim (exclusivo), pela data do atendimento. */
export function comissoes(d: Dados, ini: string, fimExclusivo: string) {
  const linhas = diario(d).filter((l) => between(l.data, ini, fimExclusivo))
  return d.barbeiros.map((b) => {
    const dele = linhas.filter((l) => l.barbeiroId === b.id)
    const atendimentos = dele.filter((l) => l.operacao === 'Atendimento').length
    const bruto = sum(dele.filter((l) => l.pagamento !== 'Pacote'), (l) => l.valor) // o que ele produziu, mesmo que o cliente ainda deva
    return { barbeiro: b, comissao: sum(dele, (l) => l.comissao), bruto, atendimentos, ticket: atendimentos ? round2(bruto / atendimentos) : 0 }
  })
}

/** Comissões por barbeiro e mês (formato da planilha em uso pelos mentorados). */
export function comissoesPorMes(d: Dados, ano = d.config.ano) {
  const linhas = diario(d)
  return d.barbeiros.map((b) => {
    const meses = Array.from({ length: 12 }, (_, i) => sum(linhas.filter((l) => l.barbeiroId === b.id && inMonth(l.data, ano, i + 1)), (l) => l.comissao))
    return { barbeiro: b, meses, total: sum(meses, (x) => x) }
  })
}

/**
 * Metas e Projeções. Meses já lançados usam o valor real; os seguintes crescem a partir do último mês lançado
 * pela taxa de crescimento (Config). Falta = MAX(0, meta − realizado).
 */
export function metas(d: Dados, ano = d.config.ano) {
  const r = resumoAno(d, ano)
  const g = d.config.crescimentoMensal
  const ultimo = r.meses.reduce((u, m) => (m.bruto !== 0 ? m.mes : u), 0)
  let base = ultimo ? r.meses[ultimo - 1].bruto : 0
  const meses = r.meses.map((m) => {
    const meta = d.metas.find((x) => x.ano === ano && x.mes === m.mes)
    let projecao = m.bruto
    if (ultimo && m.mes > ultimo) { base = round2(base * (1 + g)); projecao = base }
    const mf = meta?.metaFaturamento ?? null
    const ml = meta?.metaLucro ?? null
    return {
      mes: m.mes, metaFaturamento: mf, realizado: m.bruto, pctMeta: mf ? m.bruto / mf : null, falta: mf != null ? Math.max(0, round2(mf - m.bruto)) : null,
      metaLucro: ml, lucro: m.resultado, pctLucro: ml ? m.resultado / ml : null, atendimentos: m.atendimentos, ticket: m.ticket,
      projecao: ultimo ? projecao : 0, proxima: round2(m.bruto * (1 + g)),
    }
  })
  const metaAnual = meses.every((m) => m.metaFaturamento == null) ? null : sum(meses, (m) => m.metaFaturamento ?? 0)
  const projecaoAno = sum(meses, (m) => m.projecao)
  const lancados = r.meses.filter((m) => m.bruto !== 0).length
  return {
    meses, ultimoMes: ultimo, metaAnual, realizadoAno: r.total.bruto, projecaoAno,
    faltaPelaProjecao: metaAnual != null ? Math.max(0, round2(metaAnual - projecaoAno)) : null,
    ticketAno: r.total.ticket, mediaMensal: lancados ? round2(r.total.bruto / lancados) : 0,
  }
}

/** Pacotes G–H: créditos restantes. Reserva na agenda não baixa crédito; só o uso registrado na comanda. */
export function saldoPacote(d: Dados, pacoteId: string) {
  const p = d.pacotes.find((x) => x.id === pacoteId)
  const usos = d.usosPacote.filter((u) => u.pacoteId === pacoteId && u.status === 'ativo')
  const usadosCabelo = usos.filter((u) => u.tipo === 'cabelo').length
  const usadosBarba = usos.filter((u) => u.tipo === 'barba').length
  return {
    usadosCabelo, usadosBarba,
    restamCabelo: Math.max(0, (p?.creditosCabelo ?? 0) - usadosCabelo),
    restamBarba: Math.max(0, (p?.creditosBarba ?? 0) - usadosBarba),
  }
}

/** Estoque E: inicial + entradas − saídas. */
export function saldoEstoque(d: Dados, itemId: string) {
  const p = d.produtos.find((x) => x.itemId === itemId)
  const movs = d.estoque.filter((m) => m.itemId === itemId && m.status === 'ativo')
  const entradas = sum(movs.filter((m) => m.tipo === 'Entrada'), (m) => m.quantidade)
  const saidas = sum(movs.filter((m) => m.tipo === 'Saída'), (m) => m.quantidade)
  return { inicial: p?.quantidadeInicial ?? 0, entradas, saidas, atual: (p?.quantidadeInicial ?? 0) + entradas - saidas }
}

/** Dashboard (aba Base + indicadores pedidos no adendo) para um período de datas. */
export function dashboard(d: Dados, ini: string, fimExclusivo: string) {
  const linhas = diario(d)
  const doPeriodo = linhas.filter((l) => between(l.data, ini, fimExclusivo))
  const faturamento = sum(doPeriodo, (l) => l.faturado)
  const recebido = sum(linhas.filter((l) => between(l.recebidoEm, ini, fimExclusivo)), (l) => l.pago)
  const comissao = sum(doPeriodo, (l) => l.comissao)
  const despesas = sum(despesasAtivas(d).filter((x) => between(x.data, ini, fimExclusivo)), (x) => x.valor)
  const atendimentos = doPeriodo.filter((l) => l.operacao === 'Atendimento').length
  const receber = sum(aReceber(d), (x) => x.pendente)
  const porForma = [...new Set(linhas.map((l) => l.pagamento).filter(Boolean))].map((f) => ({
    forma: f, valor: sum(linhas.filter((l) => between(l.recebidoEm, ini, fimExclusivo) && l.pagamento === f), (l) => l.pago),
  })).filter((x) => x.valor)
  return {
    faturamento, recebido, aReceber: receber, despesas, comissoes: comissao,
    lucro: round2(faturamento - comissao - despesas), atendimentos, ticket: atendimentos ? round2(faturamento / atendimentos) : 0,
    porBarbeiro: comissoes(d, ini, fimExclusivo), porForma,
  }
}

// ---------- Taxas das formas de pagamento ----------
/** Tipo cadastrado ou, se ainda não foi escolhido, o que o nome da forma indica. */
export function tipoDaForma(f: Pick<FormaPagamento, 'nome' | 'tipo'>): TipoForma {
  if (f.tipo) return f.tipo
  const n = f.nome.toLowerCase()
  return /cr[eé]dito/.test(n) ? 'Cartão de crédito' : /d[eé]bito/.test(n) ? 'Cartão de débito' : /pix/.test(n) ? 'Pix' : /dinheiro/.test(n) ? 'Dinheiro' : 'Outro'
}

/**
 * Taxa e prazo que valem para a comanda. Se ela já foi finalizada nesta forma com taxa, mantém a gravada;
 * senão usa a Config de hoje. Fiado, Pacote, Parceria e Presente não têm taxa.
 */
export function taxaDaForma(d: Dados, forma: Pagamento | '', anterior?: Pick<Comanda, 'taxaForma'>): TaxaForma | undefined {
  if (!forma || PAGAMENTOS_ESPECIAIS.includes(forma)) return undefined
  if (anterior?.taxaForma?.forma === forma && anterior.taxaForma.taxa > 0) return anterior.taxaForma
  const f = d.config.formasPagamento.find((x) => x.nome === forma)
  if (!f || !(f.taxa || f.dias)) return undefined
  return { forma, tipo: tipoDaForma(f), taxa: f.taxa ?? 0, dias: f.dias ?? 0 }
}
export const valorTaxa = (pago: number, t?: Pick<TaxaForma, 'taxa'>) => round2(pago * (t?.taxa ?? 0))
export const nomeTaxa = (t: Pick<TaxaForma, 'tipo' | 'forma'>) => {
  const n = t.tipo === 'Outro' ? t.forma : t.tipo
  return 'Taxa de ' + (n.startsWith('Cartão') ? 'c' + n.slice(1) : n)
}
/** Dia em que o dinheiro cai na conta: recebimento + dias corridos. */
export function previsaoRecebimento(recebidoEm: string, dias: number) {
  const x = new Date(recebidoEm + 'T12:00:00Z')
  x.setUTCDate(x.getUTCDate() + dias)
  return x.toISOString().slice(0, 10)
}

/** Despesa que é taxa de forma de pagamento: só muda pelo lançamento que a gerou. */
export const ehTaxa = (x: Pick<Despesa, 'comandaId' | 'pacoteId' | 'saldoId'>) => !!(x.comandaId || x.pacoteId || x.saldoId)
export const nomeEntrada = (clienteId: string) => (clienteId ? 'Entrada de saldo' : 'Entrada avulsa')

/** De onde veio a taxa, para mostrar na saída. */
export function origemTaxa(d: Dados, x: Pick<Despesa, 'comandaId' | 'pacoteId' | 'saldoId'>) {
  const c = d.comandas.find((i) => i.id === x.comandaId)
  if (c) return { nome: c.numero ? `Comanda nº ${c.numero}` : 'Comanda', clienteId: c.clienteId, valor: c.pago, taxa: c.taxaForma?.taxa ?? 0 }
  const p = d.pacotes.find((i) => i.id === x.pacoteId)
  if (p) return { nome: 'Venda de pacote', clienteId: p.clienteId, valor: p.valor, taxa: p.taxaForma?.taxa ?? 0 }
  const s = d.saldos.find((i) => i.id === x.saldoId)
  if (s) return { nome: nomeEntrada(s.clienteId), clienteId: s.clienteId, valor: s.valor, taxa: s.taxaForma?.taxa ?? 0 }
  return undefined
}

/** Relatório de taxas do período (data de recebimento): comandas, vendas de pacote e entradas de saldo em formas com taxa ou prazo. */
export function relatorioTaxas(d: Dados, ini: string, fimExclusivo: string) {
  type Origem = { id: string; origem: string; numero?: number; comandaId?: string; clienteId: string; data: string | null; valor: number; t?: TaxaForma }
  const origens: Origem[] = [
    ...d.comandas.filter((c) => c.status === 'finalizada').map((c) => ({ id: c.id, origem: 'Comanda', numero: c.numero, comandaId: c.id, clienteId: c.clienteId, data: c.recebidoEm, valor: c.pago, t: c.taxaForma })),
    ...d.pacotes.filter((p) => p.status !== 'Cancelado').map((p) => ({ id: p.id, origem: 'Venda de pacote', clienteId: p.clienteId, data: p.vendidoEm, valor: p.valor, t: p.taxaForma })),
    ...d.saldos.filter((s) => s.status === 'ativo' && s.tipo === 'Entrada').map((s) => ({ id: s.id, origem: nomeEntrada(s.clienteId), clienteId: s.clienteId, data: s.data, valor: s.valor, t: s.taxaForma })),
  ]
  const linhas = origens
    .filter((o) => o.t && between(o.data, ini, fimExclusivo))
    .map(({ t, data, ...o }) => {
      const taxa = valorTaxa(o.valor, t)
      return { ...o, data: data!, forma: t!.forma, pct: t!.taxa, dias: t!.dias, taxa, liquido: round2(o.valor - taxa), previsao: previsaoRecebimento(data!, t!.dias) }
    })
    .sort((a, b) => a.data.localeCompare(b.data) || (a.numero ?? 0) - (b.numero ?? 0))
  const soma = (xs: typeof linhas) => ({ vendas: xs.length, valor: sum(xs, (x) => x.valor), taxa: sum(xs, (x) => x.taxa), liquido: sum(xs, (x) => x.liquido) })
  const porForma = [...new Set(linhas.map((l) => l.forma))].map((forma) => ({ forma, ...soma(linhas.filter((l) => l.forma === forma)) }))
  return { linhas, porForma, total: soma(linhas) }
}

// ---------- Número da comanda ----------
export const proximoNumero = (d: Dados) => d.comandas.reduce((m, c) => Math.max(m, c.numero ?? 0), 0) + 1
/**
 * Dá número às comandas que não têm (as antigas, da primeira para a última) e corrige repetidos
 * (dois aparelhos fechando comanda ao mesmo tempo): a mais antiga fica com o número.
 */
export function numerarComandas(comandas: Comanda[]): Comanda[] {
  const ordem = [...comandas].sort((a, b) => (a.criadoEm ?? '').localeCompare(b.criadoEm ?? '') || a.id.localeCompare(b.id))
  const usados = new Set<number>()
  const novos = new Map<string, number>()
  const faltam: string[] = []
  for (const c of ordem) { if (c.numero && !usados.has(c.numero)) usados.add(c.numero); else faltam.push(c.id) }
  let n = Math.max(0, ...usados)
  for (const id of faltam) novos.set(id, ++n)
  return novos.size ? comandas.map((c) => (novos.has(c.id) ? { ...c, numero: novos.get(c.id)! } : c)) : comandas
}
/** Busca da tela Comanda: número exato ou parte do nome do cliente. Sem busca, as mais recentes. */
export function buscarComandas(d: Dados, busca: string, limite = 30): Comanda[] {
  const q = busca.trim().toLowerCase()
  const num = /^(?:n[ºo°]?\s*|#)?(\d+)$/.exec(q)?.[1]
  const nomes = new Map(d.clientes.map((c) => [c.id, c.nome.toLowerCase()]))
  return d.comandas
    .filter((c) => (num ? c.numero === Number(num) : !q || (nomes.get(c.clienteId) ?? '').includes(q)))
    .sort((a, b) => (b.numero ?? 0) - (a.numero ?? 0))
    .slice(0, limite)
}

/** Primeiro dia do mês seguinte (fim exclusivo). */
export function proximoMes(ano: number, mes: number) {
  return mes === 12 ? `${ano + 1}-01-01` : `${ano}-${String(mes + 1).padStart(2, '0')}-01`
}
export const inicioMes = (ano: number, mes: number) => `${ano}-${String(mes).padStart(2, '0')}-01`
