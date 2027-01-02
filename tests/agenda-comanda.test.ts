// A agenda do app fica igual à comanda: serviços, produtos, valores e duração.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as st from '../src/gestao/store.ts'
import * as calc from '../src/gestao/calc.ts'
import type { AppLeitura, ItemAgenda, Ponte } from '../src/gestao/types.ts'
import { linkPosComanda, numeroWhatsapp } from '../src/lib/whatsapp.ts'
import { apptMerged, apptPrice, apptServices } from '../src/lib/apptItems.ts'

const DIA = '2030-05-20'
const linha = (id: string, hora: string, servicoId: string): AppLeitura['agenda'][number] =>
  ({ id, data: DIA, hora, duracao: 60, servicoId, clienteId: 'c1', profissionalId: 'p1', status: 'approved', endereco: '', itens: null })
let app: AppLeitura
let envios: { ids: string[]; itens: ItemAgenda[]; duracao: number }[]
let recusar = false
let correcoes: Parameters<Ponte['corrigirPelaComanda']>[1][]
const ponte: Ponte = {
  ler: async () => structuredClone(app),
  salvarTelefone: async (id, telefone) => { app.clientes.find((c) => c.id === id)!.telefone = telefone },
  criarCliente: async (c) => { if (recusar) throw new Error('Telefone já cadastrado'); app.clientes.push({ id: 'cn', ...c }); return 'cn' }, salvarServico: async (s) => s.appId ?? 'x',
  agendar: async (p) => p.servicoIds.map((s, k) => { app.agenda.push(linha(`n${k}`, p.hora, s)); return `n${k}` }),
  atualizarAgendamento: async (id, p) => { Object.assign(app.agenda.find((a) => a.id === id)!, p) },
  corrigirPelaComanda: async (ids, p) => {
    if (recusar) throw new Error('Sem permissão')
    correcoes.push(p)
    const r = app.regioes?.find((x) => x.id === p.regiaoId)
    for (const a of app.agenda.filter((x) => ids.includes(x.id))) Object.assign(a, p.clienteId && { clienteId: p.clienteId }, p.profissionalId && { profissionalId: p.profissionalId }, p.data && { data: p.data, hora: p.hora }, p.regiaoId !== undefined && { regiao: r && { id: r.id, nome: r.city, tipo: r.adjustment_type, ajuste: r.adjustment_value } })
  },
  sincronizarItens: async (ids, itens, duracao) => {
    if (recusar) throw new Error('Sem permissão')
    envios.push({ ids, itens, duracao })
    app.agenda = app.agenda.filter((a) => !ids.slice(1).includes(a.id))
    Object.assign(app.agenda.find((a) => a.id === ids[0])!, { itens, duracao })
  },
}
const ag = (id = 'a1') => st.getEstado().dados.agenda.find((a) => a.id === id)!
const form = (itens: [string, number][], p: Partial<st.FormComanda> = {}): st.FormComanda => ({
  id: null, agendamentoId: 'a1', data: DIA, hora: '16:00', clienteId: 'c1', barbeiroId: ag().barbeiroId, itens: itens.map(([itemId, valor]) => ({ id: st.novoId('ci'), itemId, valor })),
  pagamento: '', pagoInformado: '', recebidoEm: DIA, pacoteId: null, usoPacote: 'cabelo', ...p,
})

beforeEach(async () => {
  st.desconectarApp(); st.comecarDoZero(); envios = []; correcoes = []; recusar = false
  app = {
    profissionais: [{ id: 'p1', nome: 'Léo', ativo: true }],
    servicos: [{ id: 's1', nome: 'Corte + barba', preco: 200, duracao: 60, ativo: true }, { id: 's2', nome: 'Corte', preco: 100, duracao: 60, ativo: true }, { id: 's3', nome: 'Sobrancelha', preco: 50, duracao: 15, ativo: true }],
    clientes: [{ id: 'c1', nome: 'Ana', telefone: '11911112222', email: '', endereco: '', observacoes: '' }],
    disponibilidade: [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, inicio: '08:00', fim: '20:00' })), agenda: [linha('a1', '16:00', 's1')],
  }
  await st.conectarApp(ponte)
})

test('trocar o serviço na comanda e salvar na agenda troca no app', async () => {
  st.salvarComandaAberta(form([['s2', 100]]))
  await st.enviarAgora()
  assert.deepEqual(envios, [{ ids: ['a1'], itens: [{ servicoId: 's2', nome: 'Corte', tipo: 'Serviço', valor: 100 }], duracao: 60 }])
})

test('finalizar direto com serviço a mais também leva para a agenda, com a duração somada', async () => {
  st.finalizarComanda(form([['s1', 200], ['s3', 50]], { pagamento: 'Pix' }))
  await st.enviarAgora()
  assert.deepEqual(ag().servicos, ['s1', 's3'])
  assert.equal(envios.length, 1)
  assert.equal(envios[0].duracao, 75)
  assert.equal(envios[0].itens.reduce((s, i) => s + i.valor, 0), 250)
  assert.equal(app.agenda[0].status, 'completed')
})

test('mudar só o valor na comanda muda o valor na agenda', async () => {
  st.salvarComandaAberta(form([['s1', 170]]))
  await st.enviarAgora()
  assert.equal(envios[0].itens[0].valor, 170)
})

test('comanda igual ao agendamento não envia nada, nem ao abrir de novo', async () => {
  st.salvarComandaAberta(form([['s1', 200]]))
  await st.enviarAgora(); await st.conectarApp(ponte)
  assert.equal(envios.length, 0)
})

test('diferença antiga é corrigida ao abrir, uma vez só', async () => {
  st.desconectarApp()
  st.salvarComandaAberta(form([['s2', 100]]))
  assert.equal(envios.length, 0)
  await st.conectarApp(ponte); await st.conectarApp(ponte)
  assert.equal(envios.length, 1)
})

test('agendamento com vários serviços (uma linha por serviço no app) vira uma linha só', async () => {
  const id = st.salvarAgendamento({ data: DIA, hora: '10:00', clienteId: 'c1', barbeiroId: ag().barbeiroId, servicos: ['s2', 's3'], duracaoMin: 75 })
  await st.enviarAgora()
  assert.deepEqual(ag(id).appIds, ['n0', 'n1'])
  assert.equal(envios.length, 0)
  st.salvarComandaAberta(form([['s2', 100]], { agendamentoId: id, hora: '10:00' }))
  await st.enviarAgora()
  assert.deepEqual(envios.map((e) => e.ids), [['n0', 'n1']])
  assert.deepEqual(ag(id).appIds, ['n0'])
})

test('se o app recusar, o aviso fica no agendamento e não insiste', async () => {
  recusar = true
  st.salvarComandaAberta(form([['s2', 100]]))
  await st.enviarAgora()
  assert.equal(ag().appErro, 'Sem permissão')
  recusar = false
  await st.enviarAgora()
  assert.equal(envios.length, 0)
  await st.conectarApp(ponte)
  assert.equal(envios.length, 1)
  assert.equal(ag().appErro, undefined)
})

test('texto e valor na agenda: comanda quando existe, serviço agendado quando não', () => {
  const services = { name: 'Corte + barba', price: 200 }
  const item = (name: string, price: number) => ({ service_id: null, name, type: 'Serviço', price })
  const a = { items: [item('Corte + barba', 200), item('Sobrancelha', 50)], services }
  assert.equal(apptServices(a), 'Corte + barba, Sobrancelha'); assert.equal(apptPrice(a), 250)
  assert.equal(apptServices({ items: null, services }), 'Corte + barba'); assert.equal(apptPrice({ items: null, services }), 200)
  assert.equal(apptMerged({ items: [] }), true); assert.equal(apptMerged({ items: null }), false)
})

test('serviço excluído no app sai da Gestão, mas o horário já marcado continua e a comanda finaliza', async () => {
  Object.assign(app.servicos[0], { ativo: false, excluido: true })
  await st.conectarApp(ponte)
  const s1 = st.getEstado().dados.catalogo.find((c) => c.appId === 's1')!
  assert.deepEqual([s1.ativo, s1.excluido, s1.nome], [false, true, 'Corte + barba'])
  assert.deepEqual(ag().servicos, ['s1'])
  st.finalizarComanda(form([['s1', 200]], { pagamento: 'Pix' }))
  await st.enviarAgora()
  assert.equal(app.agenda[0].status, 'completed')
  assert.equal(st.getEstado().dados.comandas[0].itens[0].nome, 'Corte + barba')
})

test('serviço novo na Gestão com o nome de um excluído não se junta ao excluído', async () => {
  app.servicos.push({ id: 's9', nome: 'Barba', preco: 40, duracao: 30, ativo: false, excluido: true })
  st.desconectarApp()
  st.salvarItemCatalogo({ nome: 'Barba', tipo: 'Serviço', preco: 60, duracaoMin: 30, comissaoItem: null, ativo: true })
  await st.conectarApp(ponte)
  const barbas = st.getEstado().dados.catalogo.filter((c) => c.nome === 'Barba')
  assert.equal(barbas.length, 2)
  assert.equal(barbas.find((c) => !c.excluido)!.appId, 'x')
})

const visiveis = () => calc.clientesVisiveis(st.getEstado().dados).map((c) => c.nome)

test('cliente editado no app muda na Gestão, inclusive a observação; a observação só da Gestão não se perde', async () => {
  st.salvarCliente({ id: 'c1', nome: 'Ana', telefone: '11911112222', observacoes: 'só na Gestão' })
  await st.conectarApp(ponte)
  assert.equal(st.getEstado().dados.clientes[0].observacoes, 'só na Gestão')
  Object.assign(app.clientes[0], { nome: 'Ana Lima', telefone: '11933334444', email: 'ana@exemplo.com', observacoes: 'alergia' })
  await st.conectarApp(ponte)
  const c = st.getEstado().dados.clientes[0]
  assert.deepEqual([c.nome, c.telefone, c.email, c.observacoes], ['Ana Lima', '11933334444', 'ana@exemplo.com', 'alergia'])
})

test('cliente excluído no app sai da Gestão, mas o horário marcado e a comanda continuam com o nome', async () => {
  Object.assign(app.clientes[0], { excluido: true })
  await st.conectarApp(ponte)
  assert.deepEqual(visiveis(), [])
  assert.equal(ag().clienteId, 'c1')
  st.finalizarComanda(form([['s1', 200]], { pagamento: 'Pix' }))
  await st.enviarAgora()
  assert.equal(app.agenda[0].status, 'completed')
  assert.equal(calc.diario(st.getEstado().dados)[0].cliente, 'Ana')
  delete app.clientes[0].excluido
  await st.conectarApp(ponte)
  assert.deepEqual(visiveis(), ['Ana'])
})

test('excluído com fiado continua na Gestão até quitar; com pacote em aberto também', async () => {
  st.finalizarComanda(form([['s1', 200]], { pagamento: 'Fiado' }))
  await st.enviarAgora()
  Object.assign(app.clientes[0], { excluido: true })
  await st.conectarApp(ponte)
  assert.deepEqual(visiveis(), ['Ana'])
  assert.deepEqual(calc.pendenciasCliente(st.getEstado().dados, 'c1'), { saldo: -200, pacotes: 0 })
  st.movimentarSaldo({ clienteId: 'c1', data: DIA, tipo: 'Entrada', valor: 200, pagamento: 'Pix', motivo: '' })
  assert.deepEqual(visiveis(), [])
  st.venderPacote({ clienteId: 'c1', barbeiroId: ag().barbeiroId, nome: 'Mensal', creditosCabelo: 4, creditosBarba: 0, vendidoEm: DIA, valor: 100, pagamento: 'Pix' })
  assert.deepEqual(visiveis(), ['Ana'])
})

test('cliente novo na Gestão com o telefone de um excluído não se junta ao excluído na leitura', async () => {
  app.clientes.push({ id: 'c9', nome: 'Beto', telefone: '11955556666', email: '', endereco: '', observacoes: '', excluido: true })
  st.desconectarApp()
  st.salvarCliente({ nome: 'Beto Novo', telefone: '(11) 95555-6666' })
  st.mesclarApp(structuredClone(app))
  assert.deepEqual(visiveis(), ['Ana', 'Beto Novo'])
})

test('WhatsApp cadastrado depois da comanda vai para o app e continua lá na próxima leitura', async () => {
  await assert.rejects(st.salvarWhatsapp('c1', '91111-2222'), /com DDD/)
  await st.salvarWhatsapp('c1', '(11) 93333-4444')
  await st.conectarApp(ponte)
  assert.equal(app.clientes[0].telefone, '(11) 93333-4444')
  assert.equal(st.getEstado().dados.clientes.find((c) => c.id === 'c1')!.telefone, '(11) 93333-4444')
})

test('número do WhatsApp: põe o 55 e recusa número incompleto', () => {
  for (const t of ['(11) 99999-0001', '011999990001', '+55 11 99999-0001']) assert.equal(numeroWhatsapp(t), '5511999990001')
  for (const t of ['', null, '99999-0001', '(00) 00000-0000']) assert.equal(numeroWhatsapp(t), null)
  assert.equal(linkPosComanda({ nome: 'Ana', telefone: '' }), null)
})

// ---------- Duração mudada à mão e horários que não chegam ao app ----------
const novo = (p: Partial<Parameters<typeof st.salvarAgendamento>[0]> = {}) => ({ data: DIA, hora: '10:00', clienteId: 'c1', barbeiroId: ag().barbeiroId, servicos: ['s1'], duracaoMin: 60, ...p })

test('duração mudada ao agendar vai para o app, uma vez só', async () => {
  const id = st.salvarAgendamento(novo({ duracaoMin: 90 }))
  await st.enviarAgora()
  assert.deepEqual(envios.map((e) => [e.ids, e.duracao]), [[['n0'], 90]])
  await st.enviarAgora(); await st.conectarApp(ponte)
  assert.equal(envios.length, 1)
  assert.equal(ag(id).duracaoMin, 90)
})

test('duração mudada num horário que já está no app também vai, junto com a hora nova', async () => {
  st.salvarAgendamento(novo({ id: 'a1', hora: '15:00', duracaoMin: 120 }))
  await st.enviarAgora()
  assert.deepEqual([app.agenda[0].duracao, app.agenda[0].hora], [120, '15:00'])
})

test('duração mudada enquanto o app relê a agenda não se perde', async () => {
  st.salvarAgendamento(novo({ id: 'a1', hora: '16:00', duracaoMin: 45 }))
  await st.conectarApp(ponte)
  assert.deepEqual([ag().duracaoMin, app.agenda[0].duracao], [45, 45])
})

test('duração mudada em outro aparelho entra aqui e não é desfeita', async () => {
  app.agenda[0].duracao = 90
  await st.conectarApp(ponte)
  assert.equal(ag().duracaoMin, 90)
  assert.equal(envios.length, 0)
})

test('com o app ligado, agendar exige serviço e telefone de quem ainda não está no app', async () => {
  assert.throws(() => st.salvarAgendamento(novo({ servicos: [] })), /Escolha o serviço/)
  const c = st.salvarCliente({ nome: 'Sem Telefone', telefone: '' })
  assert.throws(() => st.salvarAgendamento(novo({ clienteId: c })), /WhatsApp do cliente com DDD/)
  assert.throws(() => st.conferirAgendamento(novo({ clienteId: '__novo' }), '9999-0000'), /WhatsApp do cliente com DDD/)
  st.conferirAgendamento(novo({ clienteId: '__novo' }), '(11) 99999-0000')
  assert.equal(st.getEstado().dados.agenda.length, 1)
})

test('cliente que já está no app sem telefone pode ser agendado', async () => {
  app.clientes[0].telefone = ''
  await st.conectarApp(ponte)
  const id = st.salvarAgendamento(novo())
  await st.enviarAgora()
  assert.deepEqual(ag(id).appIds, ['n0'])
})

test('horário antigo que ficou só na Gestão aparece com o motivo e entra depois de corrigir o cliente', async () => {
  st.desconectarApp()
  const c = st.salvarCliente({ nome: 'Bia', telefone: '' })
  const id = st.salvarAgendamento(novo({ clienteId: c }))
  await st.conectarApp(ponte)
  assert.match(st.motivoForaDoApp(ag(id))!, /sem WhatsApp com DDD/)
  recusar = true
  st.salvarCliente({ id: c, nome: 'Bia', telefone: '11999990000' })
  await st.enviarAgora()
  assert.match(st.motivoForaDoApp(ag(id))!, /Telefone já cadastrado/)
  recusar = false
  st.salvarCliente({ id: c, nome: 'Bia', telefone: '11999990001' }) // corrigir faz tentar de novo
  await st.enviarAgora()
  assert.deepEqual(ag(id).appIds, ['n0'])
  assert.equal(st.motivoForaDoApp(ag(id)), null)
})

// ---------- O que é editado na comanda vale no agendamento ----------
const comLeandro = async () => {
  app.clientes.push({ id: 'c2', nome: 'Leo', telefone: '11922223333', email: '', endereco: '', observacoes: '', cidade: 'Piçarras' })
  app.regioes = [{ id: 'r1', city: 'Piçarras', region: null, adjustment_type: 'percent', adjustment_value: -40 }, { id: 'r2', city: 'Camboriú', region: null, adjustment_type: null, adjustment_value: 0 }]
  await st.conectarApp(ponte)
}

test('finalizar com outro cliente, horário passado e cidade corrige o agendamento, uma vez só', async () => {
  await comLeandro()
  st.finalizarComanda(form([['s2', 60]], { clienteId: 'c2', data: '2026-12-30', hora: '09:00', recebidoEm: '2026-12-30', regiaoId: 'r1', pagamento: 'Pix' }))
  await st.enviarAgora()
  assert.deepEqual(correcoes, [{ clienteId: 'c2', data: '2026-12-30', hora: '09:00', regiaoId: 'r1' }])
  assert.deepEqual([app.agenda[0].clienteId, app.agenda[0].hora, app.agenda[0].status], ['c2', '09:00', 'completed'])
  await st.conectarApp(ponte); await st.enviarAgora()
  assert.equal(correcoes.length, 1)
  assert.deepEqual([ag().clienteId, ag().hora, ag().regiao?.id, ag().status], ['c2', '09:00', 'r1', 'Feito'])
})

test('reabrir a comanda finalizada, mudar só o horário e finalizar de novo também é aceito', async () => {
  const id = st.finalizarComanda(form([['s1', 200]], { pagamento: 'Pix' }))
  await st.enviarAgora()
  st.finalizarComanda(form([['s1', 200]], { id, hora: '08:10', pagamento: 'Pix' }))
  await st.enviarAgora()
  assert.deepEqual(correcoes, [{ data: DIA, hora: '08:10' }])
  assert.equal(st.getEstado().dados.comandas.length, 1)
})

test('correção recusada pelo app fica avisada e não insiste até ler de novo', async () => {
  await comLeandro(); recusar = true
  st.salvarComandaAberta(form([['s1', 200]], { clienteId: 'c2' }))
  await st.enviarAgora()
  assert.equal(ag().appErro, 'Sem permissão')
  recusar = false
  await st.enviarAgora()
  assert.equal(correcoes.length, 0)
})

test('remarcado na agenda do app, a comanda aberta acompanha e não devolve o horário antigo', async () => {
  st.salvarComandaAberta(form([['s1', 200]]))
  await st.enviarAgora()
  app.agenda[0].hora = '18:00'
  await st.conectarApp(ponte)
  assert.deepEqual([ag().hora, st.getEstado().dados.comandas[0].hora], ['18:00', '18:00'])
  assert.equal(correcoes.length, 0)
})
