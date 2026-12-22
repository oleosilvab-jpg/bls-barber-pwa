// Taxas das formas de pagamento: saída automática ao finalizar a comanda, relatório e número da comanda.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../src/gestao/calc.ts'
import * as st from '../src/gestao/store.ts'
import { dadosDemo } from '../src/gestao/demoData.ts'

const DIA = '2030-05-20'
const CREDITO = 'Cartão de crédito'
const d = () => st.getEstado().dados
const form = (p: Partial<st.FormComanda> = {}): st.FormComanda => ({
  id: null, agendamentoId: null, data: DIA, hora: '10:00', clienteId: 'cli-a', barbeiroId: 'bar-a', itens: [{ id: st.novoId('ci'), itemId: 'it-corte', valor: 76 }],
  pagamento: CREDITO, pagoInformado: '', recebidoEm: DIA, pacoteId: null, usoPacote: 'cabelo', ...p,
})
const taxas = (id: string) => d().despesas.filter((x) => x.comandaId === id)
const comanda = (id: string) => d().comandas.find((x) => x.id === id)!

beforeEach(() => { st.restaurarDemo(); st.salvarCondicaoForma(CREDITO, { taxa: 0.035, dias: 30 }) })

test('finalizar no cartão lança a taxa nas saídas, com a comanda, sem mexer no valor recebido', () => {
  const id = st.finalizarComanda(form())
  const [t] = taxas(id)
  assert.equal(t.descricao, 'Taxa de cartão de crédito')
  assert.equal(t.valor, 2.66) // 3,5% de 76
  assert.equal(t.data, DIA)
  assert.equal(comanda(id).numero, 3)
  const k = c.caixaDia(d(), DIA)
  assert.deepEqual([k.recebido, k.saidas, k.saldo], [76, 2.66, 73.34])
})

test('forma sem taxa e Fiado não lançam saída', () => {
  assert.equal(taxas(st.finalizarComanda(form({ pagamento: 'Pix' }))).length, 0)
  assert.equal(taxas(st.finalizarComanda(form({ pagamento: 'Fiado' }))).length, 0)
})

test('editar, reabrir e cancelar a comanda acompanham a taxa, sem duplicar', () => {
  const id = st.finalizarComanda(form())
  const itens = comanda(id).itens.map((i) => ({ id: i.id, itemId: i.itemId, valor: 100 }))
  st.finalizarComanda(form({ id, itens }))
  assert.deepEqual(taxas(id).map((x) => [x.valor, x.status]), [[3.5, 'ativa']])
  st.finalizarComanda(form({ id, itens, pagamento: 'Pix' }))
  assert.equal(taxas(id)[0].status, 'cancelada')
  st.finalizarComanda(form({ id, itens }))
  st.reabrirComanda(id)
  assert.equal(taxas(id)[0].status, 'cancelada')
  st.finalizarComanda(form({ id, itens }))
  assert.deepEqual(taxas(id).map((x) => x.status), ['ativa'])
  st.cancelarComanda(id, 'teste')
  assert.deepEqual(taxas(id).map((x) => x.status), ['cancelada'])
  assert.equal(comanda(id).numero, 3)
})

test('mudar a taxa não recalcula comanda já finalizada, nem na edição', () => {
  const id = st.finalizarComanda(form())
  st.salvarCondicaoForma(CREDITO, { taxa: 0.05 })
  assert.equal(taxas(id)[0].valor, 2.66)
  st.finalizarComanda(form({ id, itens: comanda(id).itens.map((i) => ({ id: i.id, itemId: i.itemId, valor: i.valor })) }))
  assert.equal(taxas(id)[0].valor, 2.66)
  assert.equal(taxas(st.finalizarComanda(form()))[0].valor, 3.8)
})

test('a taxa só muda pela comanda; valores inválidos são recusados', () => {
  const id = st.finalizarComanda(form())
  assert.throws(() => st.cancelarDespesa('taxa-' + id), /vem da comanda/)
  assert.throws(() => st.salvarCondicaoForma(CREDITO, { taxa: 1.2 }), /taxa/)
  assert.throws(() => st.salvarCondicaoForma(CREDITO, { taxa: NaN }), /taxa/)
  assert.throws(() => st.salvarCondicaoForma(CREDITO, { dias: 1.5 }), /dias/)
  assert.throws(() => st.salvarCondicaoForma('Fiado', { taxa: 0.01 }), /não tem taxa/)
})

test('relatório: totais por forma e previsão de recebimento', () => {
  st.salvarCondicaoForma('Cartão de débito', { taxa: 0.0199, dias: 1 })
  st.finalizarComanda(form()); st.finalizarComanda(form()); st.finalizarComanda(form({ pagamento: 'Cartão de débito' }))
  st.finalizarComanda(form({ pagamento: 'Pix' }))
  const r = c.relatorioTaxas(d(), '2030-05-01', '2030-06-01')
  assert.deepEqual(r.total, { vendas: 3, valor: 228, taxa: 6.83, liquido: 221.17 })
  assert.deepEqual(r.porForma[0], { forma: CREDITO, vendas: 2, valor: 152, taxa: 5.32, liquido: 146.68 })
  assert.equal(r.linhas[0].previsao, '2030-06-19')
  assert.equal(c.relatorioTaxas(d(), '2030-06-01', '2030-07-01').linhas.length, 0)
})

test('nome da taxa segue o tipo da forma', () => {
  assert.equal(c.tipoDaForma({ nome: 'Stone credito' }), 'Cartão de crédito')
  assert.equal(c.nomeTaxa({ tipo: 'Cartão de débito', forma: 'Stone' }), 'Taxa de cartão de débito')
  assert.equal(c.nomeTaxa({ tipo: 'Outro', forma: 'Vale' }), 'Taxa de Vale')
})

test('numeração: antigas pela ordem de criação, repetidas corrigidas, busca exata pelo número', () => {
  const x = dadosDemo().comandas[0]
  const mk = (id: string, criadoEm: string, numero?: number) => ({ ...x, id, criadoEm, numero })
  assert.deepEqual(c.numerarComandas([mk('b', '2030-02'), mk('a', '2030-01')]).map((i) => i.numero), [2, 1])
  assert.deepEqual(c.numerarComandas([mk('b', '2030-02', 5), mk('a', '2030-01', 5), mk('z', '2030-03')]).map((i) => i.numero), [6, 5, 7])
  const y = dadosDemo()
  y.comandas = Array.from({ length: 12 }, (_, i) => mk('c' + i, '2030-01', i + 1))
  assert.deepEqual(c.buscarComandas(y, '1').map((i) => i.numero), [1])
  assert.deepEqual(c.buscarComandas(y, 'nº 12').map((i) => i.numero), [12])
  assert.equal(c.buscarComandas(y, 'exemplo a').length, 12)
  assert.equal(c.buscarComandas(y, '99').length, 0)
})

test('comanda no fiado ou no pacote: sem entrada de dinheiro e sem taxa', () => {
  st.salvarCondicaoForma('Pix', { taxa: 0.01 })
  for (const p of [{ pagamento: 'Fiado' }, { pagamento: 'Pacote', clienteId: 'cli-c', pacoteId: 'demo-p1' }, { pagamento: 'Presente' }]) {
    const id = st.finalizarComanda(form(p))
    assert.equal(taxas(id).length, 0)
    assert.equal(comanda(id).pago, 0)
  }
  assert.equal(c.saldoPacote(d(), 'demo-p1').restamCabelo, 3)
  const k = c.caixaDia(d(), DIA)
  assert.deepEqual([k.recebido, k.saidas, k.fiado], [0, 0, 76])
})

test('comanda antiga paga com pacote e gravada como recebida também sai do caixa', () => {
  const y = dadosDemo()
  y.comandas.push({ ...y.comandas[0], id: 'velha', numero: 9, pagamento: 'Pacote', data: DIA, recebidoEm: DIA })
  assert.equal(c.caixaDia(y, DIA).recebido, 0)
})

test('venda de pacote no cartão entra no caixa com taxa; cancelar tira a taxa', () => {
  st.venderPacote({ clienteId: 'cli-a', barbeiroId: 'bar-a', nome: 'Pacote', creditosCabelo: 4, creditosBarba: 0, vendidoEm: DIA, valor: 200, pagamento: CREDITO })
  const p = d().pacotes.at(-1)!
  const t = () => d().despesas.find((x) => x.pacoteId === p.id)!
  assert.deepEqual([t().valor, t().descricao, t().status], [7, 'Taxa de cartão de crédito', 'ativa'])
  assert.deepEqual([c.caixaDia(d(), DIA).recebido, c.caixaDia(d(), DIA).saidas], [200, 7])
  assert.equal(c.origemTaxa(d(), t())?.nome, 'Venda de pacote')
  assert.throws(() => st.cancelarDespesa(t().id), /outro lançamento/)
  st.mudarStatusPacote(p.id, 'Encerrado')
  assert.equal(t().status, 'ativa')
  st.mudarStatusPacote(p.id, 'Cancelado')
  assert.equal(t().status, 'cancelada')
})

test('pagamento de fiado no cartão entra no caixa com taxa; estornar tira a taxa; saída de saldo não tem taxa', () => {
  st.finalizarComanda(form({ pagamento: 'Fiado' }))
  st.movimentarSaldo({ clienteId: 'cli-a', data: DIA, tipo: 'Entrada', valor: 76, pagamento: CREDITO, motivo: '' })
  const m = d().saldos.at(-1)!
  const t = () => d().despesas.find((x) => x.saldoId === m.id)!
  assert.deepEqual([t().valor, t().status], [2.66, 'ativa'])
  assert.equal(c.saldoCliente(d(), 'cli-a'), 0) // o cliente quita o valor cheio
  const r = c.relatorioTaxas(d(), '2030-05-01', '2030-06-01')
  assert.deepEqual([r.linhas[0].origem, r.total.taxa], ['Entrada de saldo', 2.66])
  st.cancelarMovimentoSaldo(m.id)
  assert.equal(t().status, 'cancelada')
  const n = d().despesas.length
  st.movimentarSaldo({ clienteId: 'cli-a', data: DIA, tipo: 'Saída', valor: 5, pagamento: null, motivo: 'uso' })
  assert.equal(d().despesas.length, n)
})

// ---------- Faturamento: cada venda conta uma vez ----------
const MES = ['2030-05-01', '2030-06-01'] as const
const fat = () => c.dashboard(d(), ...MES).faturamento
const venda = (p = {}) => st.venderPacote({ clienteId: 'cli-a', barbeiroId: 'bar-a', nome: 'Pacote', creditosCabelo: 2, creditosBarba: 1, vendidoEm: DIA, valor: 200, pagamento: CREDITO, ...p })

test('pacote: a venda fatura uma vez; no uso o serviço é zerado e só desconta a quantidade', () => {
  const antes = fat()
  venda()
  const pac = d().pacotes.at(-1)!.id
  assert.equal(fat(), antes + 200)
  const id = st.finalizarComanda(form({ pagamento: 'Pacote', pacoteId: pac })) // serviço chega com 76
  assert.equal(comanda(id).itens[0].valor, 0)
  assert.equal(fat(), antes + 200)
  assert.equal(c.saldoPacote(d(), pac).restamCabelo, 1)
  const outra = st.finalizarComanda(form({ pagamento: 'Pacote', pacoteId: pac, usoPacote: 'ambos' }))
  assert.deepEqual([c.saldoPacote(d(), pac).restamCabelo, c.saldoPacote(d(), pac).restamBarba], [0, 0])
  assert.throws(() => st.finalizarComanda(form({ pagamento: 'Pacote', pacoteId: pac })), /não tem mais serviços de cabelo/)
  // editar a mesma comanda não desconta de novo; trocar o uso devolve o que sobrou
  st.finalizarComanda(form({ id: outra, pagamento: 'Pacote', pacoteId: pac, usoPacote: 'barba' }))
  assert.deepEqual([c.saldoPacote(d(), pac).restamCabelo, c.saldoPacote(d(), pac).restamBarba], [1, 0])
  st.cancelarComanda(outra, 'teste')
  assert.equal(c.saldoPacote(d(), pac).restamBarba, 1)
  assert.throws(() => st.finalizarComanda(form({ pagamento: 'Pacote', pacoteId: pac, itens: [{ id: 'p', itemId: 'it-prod', valor: 18 }] })), /outra comanda/)
})

test('pacote: valor e quantidades editáveis depois da venda, com a taxa acompanhando', () => {
  const antes = fat()
  venda()
  const { id, clienteId, barbeiroId, nome, vendidoEm, pagamento } = d().pacotes.at(-1)!
  const base = { clienteId, barbeiroId, nome, vendidoEm, pagamento, creditosCabelo: 3, creditosBarba: 1 }
  st.editarPacote(id, { ...base, valor: 150 })
  assert.equal(fat(), antes + 150)
  assert.equal(d().despesas.find((x) => x.pacoteId === id)!.valor, 5.25)
  st.finalizarComanda(form({ pagamento: 'Pacote', pacoteId: id }))
  assert.throws(() => st.editarPacote(id, { ...base, valor: 150, creditosCabelo: 0 }), /já usada/)
  assert.throws(() => st.editarPacote(id, { ...base, valor: 150, clienteId: 'cli-b' }), /trocar o cliente/)
})

test('fiado com pago 0: não fatura, saldo negativo; fatura quando o cliente paga', () => {
  const antes = fat()
  const id = st.finalizarComanda(form({ pagamento: 'Pix', pagoInformado: 0, itens: [{ id: 'i', itemId: 'it-corte', valor: 100 }] }))
  assert.equal(comanda(id).pagamento, 'Fiado')
  assert.deepEqual([fat(), c.saldoCliente(d(), 'cli-a'), c.caixaDia(d(), DIA).fiado], [antes, -100, 100])
  st.movimentarSaldo({ clienteId: 'cli-a', data: DIA, tipo: 'Entrada', valor: 100, pagamento: 'Pix', motivo: '' })
  assert.deepEqual([fat(), c.saldoCliente(d(), 'cli-a')], [antes + 100, 0])
})

test('pagou uma parte: fatura e tem taxa só do que pagou; o resto vai para o fiado', () => {
  const antes = fat()
  const itens = [{ id: 'i1', itemId: 'it-corte', valor: 50 }, { id: 'i2', itemId: 'it-barba', valor: 50 }, { id: 'i3', itemId: 'it-prod', valor: 0.01 }]
  const id = st.finalizarComanda(form({ pagoInformado: 40, itens }))
  assert.equal(fat(), antes + 40)
  assert.equal(c.saldoCliente(d(), 'cli-a'), -60.01)
  assert.equal(c.aReceber(d()).find((x) => x.cliente.id === 'cli-a')!.pendente, 60.01)
  assert.equal(taxas(id)[0].valor, 1.4)
  const k = c.caixaDia(d(), DIA)
  assert.deepEqual([k.recebido, k.fiado, k.bruto], [40, 60.01, 40])
  assert.throws(() => st.finalizarComanda(form({ pagoInformado: 80 })), /maior que o total/)
  assert.throws(() => { st.salvarFormaPagamento('Fiado', 'desativar'); st.finalizarComanda(form({ pagoInformado: 40 })) }, /ative Fiado/)
})
