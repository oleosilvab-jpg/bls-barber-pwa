// Preço por região: a conta feita na tela é a mesma do banco (supabase/tests/preco_por_regiao.sql).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { acharRegiao, avisoRegiao, precosComAjuste, rotuloAjuste, type Regiao } from '../src/lib/regioes.ts'
import * as st from '../src/gestao/store.ts'
import type { AppLeitura, ItemAgenda, Ponte } from '../src/gestao/types.ts'

const r = (id: string, city: string, region: string | null, adjustment_type: Regiao['adjustment_type'], adjustment_value: number): Regiao => ({ id, city, region, adjustment_type, adjustment_value })
const lista = [r('penha', 'Penha', null, 'fixed', 20), r('arm', 'Penha', 'Armação', 'percent', -10), r('bc', 'Balneário Camboriu', null, 'fixed', -120), r('faz', 'Itajaí', 'Fazenda', null, 0)]

test('acha a região sem ligar para acento, maiúscula e sigla do estado; o bairro vale antes da cidade', () => {
  assert.equal(acharRegiao(lista, 'Centro', ' PENHA - SC')?.id, 'penha')
  assert.equal(acharRegiao(lista, 'armacao', 'penha')?.id, 'arm')
  assert.equal(acharRegiao(lista, null, 'balneario camboriú')?.id, 'bc')
  assert.equal(acharRegiao(lista, 'Centro', 'Itajaí'), undefined)
})
test('R$ conta uma vez, % conta em todos, e o desconto nunca deixa o preço negativo', () => {
  assert.deepEqual(precosComAjuste(lista[0], [100, 50]), [120, 50])
  assert.deepEqual(precosComAjuste(lista[1], [100, 50]), [90, 45])
  assert.deepEqual(precosComAjuste(lista[2], [100, 50]), [0, 30])
  assert.deepEqual(precosComAjuste(undefined, [100, 50]), [100, 50])
})
test('textos do profissional', () => {
  assert.match(rotuloAjuste('fixed', 20), /^\+ R\$\s20,00$/)
  assert.equal(rotuloAjuste('percent', -10), '− 10%')
  assert.equal(avisoRegiao(null), null)
  assert.match(avisoRegiao({ outside: true })!, /fora das cidades/)
})

// Na Gestão
let app: AppLeitura, envios: { ids: string[]; itens: ItemAgenda[] }[], pedidos: { regiaoId?: string }[]
const DIA = '2030-05-20'
const ponte: Ponte = {
  ler: async () => structuredClone(app), salvarTelefone: async () => {}, criarCliente: async () => 'cn', salvarServico: async (s) => s.appId ?? 'x',
  agendar: async (p) => { pedidos.push(p); return p.servicoIds.map((_, k) => `n${k}`) },
  atualizarAgendamento: async () => {}, corrigirPelaComanda: async () => {}, sincronizarItens: async (ids, itens) => { envios.push({ ids, itens }) },
}
beforeEach(async () => {
  st.desconectarApp(); st.comecarDoZero(); envios = []; pedidos = []
  app = {
    profissionais: [{ id: 'p1', nome: 'Léo', ativo: true }],
    servicos: [{ id: 's1', nome: 'Corte', preco: 100, duracao: 60, ativo: true }, { id: 's2', nome: 'Barba', preco: 50, duracao: 30, ativo: true }],
    clientes: [{ id: 'c1', nome: 'Ana', telefone: '11911112222', email: '', endereco: '', observacoes: '', cidade: 'Penha' }], regioes: lista,
    disponibilidade: [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, inicio: '08:00', fim: '20:00' })),
    agenda: [{ id: 'a1', data: DIA, hora: '16:00', duracao: 60, servicoId: 's1', clienteId: 'c1', profissionalId: 'p1', status: 'approved', endereco: '',
      itens: [{ servicoId: 's1', nome: 'Corte', tipo: 'Serviço', valor: 120 }], regiao: { nome: 'Penha', tipo: 'fixed', ajuste: 20, valor: 120, servico: 's1' } }],
  }
  await st.conectarApp(ponte)
})
const a1 = () => st.getEstado().dados.agenda.find((x) => x.id === 'a1')!

test('a comanda parte do valor agendado, mesmo se a tabela mudar depois', () => {
  assert.equal(st.precoNaRegiao(a1(), 's1', 100, true), 120)
  assert.equal(st.precoNaRegiao(a1(), 's1', 999, true), 120)
})
test('serviço trocado leva o ajuste em R$ uma vez; serviço a mais entra com o preço da tabela', () => {
  assert.equal(st.precoNaRegiao(a1(), 's2', 50, true), 70)
  assert.equal(st.precoNaRegiao(a1(), 's2', 50, false), 50)
})
test('mudar só a duração não apaga o ajuste no app', async () => {
  st.salvarAgendamento({ ...a1(), duracaoMin: 90 })
  await st.enviarAgora()
  assert.equal(envios.length, 1)
  assert.equal(envios[0].itens[0].valor, 120)
})
test('agendar pela Gestão manda a região para o app', async () => {
  st.salvarAgendamento({ data: DIA, hora: '10:00', clienteId: 'c1', barbeiroId: a1().barbeiroId, servicos: ['s1'], duracaoMin: 60, regiao: { id: 'penha', nome: 'Penha', tipo: 'fixed', ajuste: 20, valor: 120, servico: 's1' } })
  await st.enviarAgora()
  assert.deepEqual(pedidos.map((p) => p.regiaoId), ['penha'])
  assert.equal(envios.length, 0)
})
test('região tirada do horário no app sai também da Gestão', async () => {
  app.agenda[0] = { ...app.agenda[0], itens: null, regiao: undefined }
  await st.conectarApp(ponte)
  assert.equal(a1().regiao, undefined)
  assert.equal(st.precoNaRegiao(a1(), 's1', 100, true), 100)
})
