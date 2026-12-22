// Confere o motor de cálculo com os valores que o "Modelo de gestão BLS" (.xlsx) produz para os dados de exemplo.
// Rodar: node --test tests/
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../src/gestao/calc.ts'
import { dadosDemo } from '../src/gestao/demoData.ts'
import { dividirTurno, erroNosTurnos, juntarTurnos } from '../src/lib/turnos.ts'

test('Diário: comissão (J/H) e líquido (I) seguem a regra do modelo', () => {
  const d = dadosDemo()
  const l = c.diario(d)
  const by = (id: string) => l.find((x) => x.id === id)!
  assert.equal(by('demo-c1-1').taxa, 0.6) // corte sem regra no item → % geral do barbeiro
  assert.equal(by('demo-c1-1').comissao, 45.6)
  assert.equal(by('demo-c1-1').liquido, 30.4)
  assert.equal(by('demo-c1-2').comissao, 0) // produto com 0% no item
  assert.equal(by('demo-c1-3').comissao, 12) // gorjeta 100%
  assert.equal(by('demo-c2-1').comissao, 28.8) // taxa histórica 60%
  assert.equal(by('demo-c2-1').pago, 0) // fiado não vira dinheiro
  assert.equal(by('demo-c1-1').operacao, 'Atendimento')
  assert.equal(by('demo-c1-2').operacao, 'Item adicional')
})

test('Diário J: produto sem regra = 0; taxa histórica prevalece sobre mudança na Config', () => {
  const d = dadosDemo()
  d.catalogo.find((x) => x.id === 'it-prod')!.comissaoItem = null
  assert.equal(c.diario(d).find((x) => x.id === 'demo-c1-2')!.taxa, 0)
  d.barbeiros[0].comissaoGeral = 0.5
  assert.equal(c.diario(d).find((x) => x.id === 'demo-c2-1')!.comissao, 28.8)
  assert.equal(c.diario(d).find((x) => x.id === 'demo-c1-1')!.comissao, 38)
})

// Valores esperados = planilha recalculada no LibreOffice (Resumo!C9:J9, Caixa!C5:H6, Base, Clientes, A receber, Metas).
// O faturamento difere da planilha de propósito: ela somava o fiado (48) na comanda e de novo no pagamento.
test('Resumo de maio/2030 bate com a planilha, sem o fiado ainda não pago', () => {
  const r = c.resumoMes(dadosDemo(), 5)
  assert.deepEqual([r.bruto, r.comissoes, r.fixas, r.variaveis, r.despesas, r.resultado, r.recebido], [217, 144, 9, 22, 31, 42, 217])
  assert.equal(r.margem, 42 / 217)
  assert.equal(r.atendimentos, 2)
})

test('Entradas e Caixa batem com a planilha', () => {
  const d = dadosDemo()
  const e = c.entradasDia(d, '2030-05-15')
  assert.equal(e.porForma.find((x) => x.forma === 'Pix')!.valor, 106)
  assert.equal(e.total, 106)
  const k = c.caixaDia(d, '2030-05-15')
  assert.deepEqual([k.atendimentos, k.bruto, k.recebido, k.saidas, k.saldo, k.fiado], [2, 106, 106, 22, 84, 48])
  const k2 = c.caixaDia(d, '2030-05-16')
  assert.deepEqual([k2.atendimentos, k2.recebido, k2.saidas, k2.saldo], [0, 111, 9, 102])
})

test('Clientes, A receber, Comissões e venda de pacote', () => {
  const d = dadosDemo()
  assert.deepEqual(d.clientes.slice(0, 3).map((x) => c.saldoCliente(d, x.id)), [0, -33, 0])
  const ar = c.aReceber(d)
  assert.equal(ar.reduce((a, x) => a + x.pendente, 0), 33)
  assert.equal(c.comissoes(d, '2030-05-01', '2030-06-01').find((x) => x.barbeiro.id === 'bar-a')!.comissao, 144)
  const venda = c.diario(d).find((l) => l.operacao === 'Venda de pacote')!
  assert.deepEqual([venda.valor, venda.comissao, venda.liquido, venda.pago], [96, 57.6, 38.4, 96])
})

test('Entrada de saldo quita o fiado e entra no recebido do dia', () => {
  const d = dadosDemo()
  d.saldos.push({ id: 's1', criadoEm: '', atualizadoEm: '', sync: 'pendente', clienteId: 'cli-b', data: '2030-05-17', tipo: 'Entrada', valor: 33, pagamento: 'Dinheiro', motivo: '', status: 'ativo' })
  assert.equal(c.saldoCliente(d, 'cli-b'), 0)
  assert.equal(c.aReceber(d)[0].pendente, 0)
  assert.equal(c.caixaDia(d, '2030-05-17').recebido, 33)
  assert.equal(c.entradasDia(d, '2030-05-17').porForma.find((x) => x.forma === 'Dinheiro')!.valor, 33)
})

test('Data do atendimento × data do recebimento', () => {
  const d = dadosDemo()
  d.comandas[0].recebidoEm = '2030-06-02'
  assert.equal(c.resumoMes(d, 5).bruto, 217)
  assert.equal(c.resumoMes(d, 5).recebido, 111)
  assert.equal(c.resumoMes(d, 6).recebido, 106)
})

test('Metas: falta e projeção', () => {
  const m = c.metas(dadosDemo())
  const maio = m.meses[4]
  assert.equal(maio.realizado, 217)
  assert.equal(maio.falta, 133)
  assert.equal(maio.proxima, 227.85) // Metas E5 = C5*(1+5%)
  assert.equal(m.meses[5].projecao, 227.85)
})

test('Metas: mesma projeção da planilha do Wellington (nov = 2.995, dez = 3.144,75)', () => {
  const d = dadosDemo()
  d.pacotes = []
  d.saldos = []
  d.despesas = []
  d.comandas = [{ ...d.comandas[0], data: '2030-11-10', recebidoEm: '2030-11-10', pago: 2995, itens: [{ id: 'x', itemId: 'it-corte', nome: 'Corte', tipo: 'Serviço', valor: 2995, taxaHistorica: null }] }]
  const m = c.metas(d)
  assert.equal(m.meses[11].projecao, 3144.75)
  assert.equal(m.projecaoAno, 6139.75)
})

test('Pacotes e Estoque', () => {
  const d = dadosDemo()
  assert.deepEqual(c.saldoPacote(d, 'demo-p1'), { usadosCabelo: 0, usadosBarba: 0, restamCabelo: 4, restamBarba: 0 })
  assert.equal(c.saldoEstoque(d, 'it-prod').atual, 9) // 8 + 2 − 1
})

test('Comanda C16: valor pago efetivo', () => {
  assert.equal(c.pagoEfetivo('Fiado', 50, 100), 0)
  assert.equal(c.pagoEfetivo('Pix', '', 100), 100)
  assert.equal(c.pagoEfetivo('Pix', 80, 100), 80)
})

test('Dashboard do mês', () => {
  const x = c.dashboard(dadosDemo(), '2030-05-01', '2030-06-01')
  assert.deepEqual([x.faturamento, x.recebido, x.aReceber, x.despesas, x.comissoes, x.lucro, x.atendimentos, x.ticket], [217, 217, 33, 31, 144, 42, 2, 108.5])
})

test('Entrada avulsa (sem cliente) entra no recebido do dia, com a descrição, e não mexe no saldo de ninguém', () => {
  const d = dadosDemo()
  const antes = c.caixaDia(d, '2030-05-17')
  const saldos = d.clientes.map((x) => c.saldoCliente(d, x.id))
  d.saldos.push({ id: 's2', criadoEm: '', atualizadoEm: '', sync: 'pendente', clienteId: '', data: '2030-05-17', tipo: 'Entrada', valor: 25, pagamento: 'Pix', motivo: 'Aluguel da cadeira', status: 'ativo' })
  const k = c.caixaDia(d, '2030-05-17')
  assert.deepEqual([k.recebido, k.atendimentos], [antes.recebido + 25, antes.atendimentos])
  assert.equal(c.diario(d).find((l) => l.id === 's2')!.item, 'Aluguel da cadeira')
  assert.deepEqual(d.clientes.map((x) => c.saldoCliente(d, x.id)), saldos)
})

// Dois turnos no dia (manhã e tarde) e o intervalo entre eles.
test('dividir o dia sugere almoço das 12 às 13', () => {
  assert.deepEqual(dividirTurno({ inicio: '09:00', fim: '18:00' }), [{ inicio: '09:00', fim: '12:00' }, { inicio: '13:00', fim: '18:00' }])
})
test('dia que não passa do almoço ganha um turno depois', () => {
  assert.deepEqual(dividirTurno({ inicio: '08:00', fim: '12:00' }), [{ inicio: '08:00', fim: '12:00' }, { inicio: '13:00', fim: '17:00' }])
  assert.deepEqual(dividirTurno({ inicio: '14:00', fim: '20:00' })?.[1], { inicio: '21:00', fim: '23:45' })
  assert.equal(dividirTurno({ inicio: '14:00', fim: '23:00' }), null)
})
test('turnos inválidos são recusados', () => {
  const manha = { inicio: '09:00', fim: '12:00' }
  assert.equal(erroNosTurnos([manha, { inicio: '13:00', fim: '18:00' }]), null)
  assert.match(erroNosTurnos([{ inicio: '09:00', fim: '09:00' }])!, /^o fim precisa/)
  assert.match(erroNosTurnos([manha, { inicio: '11:00', fim: '18:00' }])!, /2º turno precisa começar depois/)
  assert.match(erroNosTurnos([manha, { inicio: '13:00', fim: '' }])!, /2º turno, preencha/)
})
test('juntar só mantém o intervalo que é de todos', () => {
  const a = [{ inicio: '13:00', fim: '18:00' }, { inicio: '09:00', fim: '12:00' }]
  assert.deepEqual(juntarTurnos(a), [a[1], a[0]])
  assert.deepEqual(juntarTurnos([...a, { inicio: '10:00', fim: '16:00' }]), [{ inicio: '09:00', fim: '18:00' }])
})
