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
