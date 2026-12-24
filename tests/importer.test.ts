// Importação de dados de outros sistemas: colunas, datas, valores, durações e CSV.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { autoMap, findHeader, guessKind, parseDate, parseDuration, parseMoney, prepareRows } from '../src/lib/importer.ts'
import { parseCsv } from '../src/lib/xlsx.ts'

test('valores em reais', () => {
  assert.equal(parseMoney('R$ 1.234,56'), 1234.56)
  assert.equal(parseMoney('45'), 45)
  assert.equal(parseMoney('45,9'), 45.9)
  assert.equal(parseMoney('1,234.50'), 1234.5)
  assert.equal(parseMoney('1.500'), 1500)
  assert.equal(parseMoney('-R$ 10,00'), -10)
  assert.equal(parseMoney('abc'), null)
  assert.equal(parseMoney(''), null)
})

test('datas', () => {
  assert.equal(parseDate('03/11/2026'), '2026-11-03')
  assert.equal(parseDate('3/11/26 14:30'), '2026-11-03')
  assert.equal(parseDate('2026-11-03T10:00:00'), '2026-11-03')
  assert.equal(parseDate('46329'), '2026-11-03')
  assert.equal(parseDate('31/02/2026'), null)
  assert.equal(parseDate('ontem'), null)
})

test('durações', () => {
  assert.equal(parseDuration('40'), 40)
  assert.equal(parseDuration('40 min'), 40)
  assert.equal(parseDuration('1h30'), 90)
  assert.equal(parseDuration('1 hora'), 60)
  assert.equal(parseDuration('01:30'), 90)
  assert.equal(parseDuration('0,0416666667'), 60)
  assert.equal(parseDuration('rápido'), null)
})

test('reconhece colunas de outros sistemas', () => {
  const m = autoMap('clients', ['Cliente', 'Celular', 'E-mail', 'Data de Nascimento', 'Obs.'])
  assert.deepEqual([m.name, m.phone, m.email, m.birthday, m.notes], [0, 1, 2, 3, 4])
  const s = autoMap('sales', ['Data do atendimento', 'Nome do cliente', 'Serviço', 'Barbeiro', 'Valor total', 'Forma de pagamento'])
  assert.deepEqual([s.date, s.client, s.service, s.professional, s.amount, s.payment], [0, 1, 2, 3, 4, 5])
  const v = autoMap('services', ['Serviço*', 'Preço*', 'Duração (min)'])
  assert.deepEqual([v.name, v.price, v.duration], [0, 1, 2])
})

test('tipo da aba e linha do cabeçalho', () => {
  assert.equal(guessKind('Clientes', []), 'clients')
  assert.equal(guessKind('Serviços', []), 'services')
  assert.equal(guessKind('Histórico', []), 'sales')
  assert.equal(guessKind('Export', ['Data', 'Cliente', 'Valor']), 'sales')
  assert.equal(guessKind('Planilha1', ['Nome', 'Preço', 'Duração']), 'services')
  assert.equal(findHeader([['Relatório de clientes'], [''], ['Nome', 'Telefone']]), 2)
})

test('monta as linhas com o número da linha e os erros', () => {
  const rows = [['Nome', 'Telefone', 'Aniversário'], ['João', '11 99999-0000', '05/03/1990'], ['', '1199'], ['Ana', '', '']]
  const p = prepareRows('clients', rows, 0, autoMap('clients', rows[0]))
  assert.equal(p.length, 3)
  assert.equal(p[0].line, 2)
  assert.equal(p[0].data.notes, 'Aniversário: 05/03/1990')
  assert.equal(p[1].error, 'Sem nome do cliente')
  assert.equal(p[2].error, undefined)

  const sales = [['Data', 'Cliente', 'Valor'], ['03/11/2026', 'João', 'R$ 45,00'], ['03/11/2026', 'João', 'R$ 45,00'], ['x', 'Ana', '10']]
  const q = prepareRows('sales', sales, 0, autoMap('sales', sales[0]))
  assert.equal(q[0].data.amount, '45')
  assert.equal(q[0].data.dup, undefined)
  assert.equal(q[1].data.dup, '1')
  assert.equal(q[2].error, 'Data inválida')

  const serv = [['Serviço', 'Preço', 'Duração'], ['Corte', '45', '40 min'], ['Barba', '', ''], ['Pezinho', '15', '']]
  const s = prepareRows('services', serv, 0, autoMap('services', serv[0]))
  assert.equal(s[0].data.duration, '40')
  assert.equal(s[1].error, 'Preço inválido')
  assert.equal(s[2].data.duration, '30')
})

test('CSV com ponto e vírgula, vírgula e aspas', () => {
  assert.deepEqual(parseCsv('\uFEFFNome;Telefone\r\n"Silva; João";119\r\n\r\n'), [['Nome', 'Telefone'], ['Silva; João', '119']])
  assert.deepEqual(parseCsv('a,b\n"x ""y""",2'), [['a', 'b'], ['x "y"', '2']])
  assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']])
})

test('horas', async () => {
  const { parseTime } = await import('../src/lib/importer.ts')
  assert.equal(parseTime('14:30'), '14:30')
  assert.equal(parseTime('14h'), '14:00')
  assert.equal(parseTime('9:00:00'), '09:00')
  assert.equal(parseTime('03/11/2026 14:30'), '14:30')
  assert.equal(parseTime('2:30 PM'), '14:30')
  assert.equal(parseTime('0,6041666'), '14:30')
  assert.equal(parseTime('2026-11-03'), null)
  assert.equal(parseTime('25:00'), null)
})

test('agendamentos, produtos e pacotes', () => {
  const ag = [['Data', 'Hora', 'Cliente', 'Barbeiro', 'Serviço', 'Situação', 'Valor'], ['03/11/2026', '14:30', 'João', 'Leo', 'Corte', 'Concluído', '45'],
    ['03/11/2026 15:00', '', 'Ana', '', '', '', ''], ['04/11/2026', '', 'Rui', '', '', '', ''], ['04/11/2026', '10:00', '', '', '', '', '']]
  assert.equal(guessKind('Planilha1', ag[0]), 'appointments')
  assert.equal(guessKind('Atendimentos', ['Data', 'Cliente', 'Valor']), 'sales')
  assert.equal(guessKind('Atendimentos', ['Data', 'Hora', 'Cliente']), 'appointments')
  const a = prepareRows('appointments', ag, 0, autoMap('appointments', ag[0]))
  assert.deepEqual([a[0].data.time, a[0].data.professional, a[0].data.status, a[0].data.amount], ['14:30', 'Leo', 'Concluído', '45'])
  assert.equal(a[1].data.time, '15:00')
  assert.equal(a[2].error, 'Hora inválida')
  assert.equal(a[3].error, 'Sem nome do cliente')

  const pr = [['Produto', 'Preço de venda', 'Estoque atual'], ['Pomada', 'R$ 35,00', '12'], ['Gel', '20', '-1']]
  assert.equal(guessKind('Produtos', pr[0]), 'products')
  const p = prepareRows('products', pr, 0, autoMap('products', pr[0]))
  assert.deepEqual([p[0].data.price, p[0].data.stock], ['35', '12'])
  assert.equal(p[1].error, 'Estoque inválido')

  const pc = [['Cliente', 'Pacote', 'Créditos de cabelo restantes', 'Créditos de barba restantes', 'Valor pago'], ['João', '4 cortes', '2', '', ''], ['Ana', 'Barba', '0', '0', '']]
  assert.equal(guessKind('Pacotes', pc[0]), 'packages')
  const k = prepareRows('packages', pc, 0, autoMap('packages', pc[0]))
  assert.deepEqual([k[0].data.hair, k[0].data.beard, k[0].data.amount], ['2', '0', '0'])
  assert.equal(k[1].error, 'Sem créditos restantes')

  const cl = [['Nome', 'Celular', 'Pontos', 'Plano'], ['João', '11999990000', '350', 'Clube mensal']]
  const c = prepareRows('clients', cl, 0, autoMap('clients', cl[0]))
  assert.deepEqual([c[0].data.points, c[0].data.plan], ['350', 'Clube mensal'])
})
