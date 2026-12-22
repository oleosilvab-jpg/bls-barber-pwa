// Dia com o caixa fechado: nada que mude o faturamento ou o recebido dele passa, até reabrir.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../src/gestao/calc.ts'
import * as st from '../src/gestao/store.ts'

const DIA = '2030-06-10', OUTRO = '2030-06-11'
const d = () => st.getEstado().dados
const form = (p: Partial<st.FormComanda> = {}): st.FormComanda => ({
  id: null, agendamentoId: null, data: DIA, hora: '10:00', clienteId: 'cli-a', barbeiroId: 'bar-a', itens: [{ id: st.novoId('ci'), itemId: 'it-corte', valor: 76 }],
  pagamento: 'Pix', pagoInformado: '', recebidoEm: DIA, pacoteId: null, usoPacote: 'cabelo', ...p,
})
const FECHADO = /Caixa fechado/
/** Fecha o dia, confere que a ação é barrada sem mudar nada, reabre e confere que passa. */
const soComODiaAberto = (acao: () => unknown) => {
  st.alternarCaixa(DIA)
  const antes = c.caixaDia(d(), DIA)
  assert.throws(acao, FECHADO)
  assert.deepEqual(c.caixaDia(d(), DIA), antes)
  st.alternarCaixa(DIA)
  acao()
}

beforeEach(() => st.restaurarDemo())

test('fiado novo', () => soComODiaAberto(() => st.finalizarComanda(form({ pagamento: 'Fiado' }))))
test('atendimento do dia fechado recebido em outra data', () => soComODiaAberto(() => st.finalizarComanda(form({ recebidoEm: OUTRO }))))
test('atendimento de outro dia recebido no dia fechado', () => soComODiaAberto(() => st.finalizarComanda(form({ data: OUTRO }))))

test('comanda do dia fechado recebida em outra data: editar, reabrir, salvar na agenda e cancelar', () => {
  for (const acao of [
    (id: string) => st.finalizarComanda(form({ id, data: OUTRO, recebidoEm: OUTRO })),
    (id: string) => st.reabrirComanda(id),
    (id: string) => st.salvarComandaAberta(form({ id })),
    (id: string) => st.cancelarComanda(id, 'engano'),
  ]) {
    const id = st.finalizarComanda(form({ recebidoEm: OUTRO }))
    soComODiaAberto(() => acao(id))
  }
})

test('cancelar pacote vendido no dia fechado; encerrar continua livre', () => {
  const vender = () => {
    st.venderPacote({ clienteId: 'cli-a', barbeiroId: 'bar-a', nome: 'Pacote', creditosCabelo: 4, creditosBarba: 0, vendidoEm: DIA, valor: 200, pagamento: 'Pix' } as Parameters<typeof st.venderPacote>[0])
    return d().pacotes.at(-1)!.id
  }
  const a = vender(), b = vender()
  soComODiaAberto(() => st.mudarStatusPacote(a, 'Cancelado'))
  st.alternarCaixa(DIA)
  st.mudarStatusPacote(b, 'Encerrado')
  assert.equal(c.caixaDia(d(), DIA).recebido, 200)
})

test('receber hoje o fiado de um dia fechado continua livre', () => {
  st.finalizarComanda(form({ pagamento: 'Fiado' }))
  st.alternarCaixa(DIA)
  st.movimentarSaldo({ clienteId: 'cli-a', data: OUTRO, tipo: 'Entrada', valor: 76, pagamento: 'Pix', motivo: 'pagou' })
})
