// Regravação por ID na planilha, com uma planilha em memória no lugar do Google Sheets.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as P from '../supabase/functions/_shared/planilha.ts'

class Memoria implements P.PlanilhaApi {
  abas = new Map<string, P.Celula[][]>()
  chamadas = 0
  private aba(a: string) { if (!this.abas.has(a)) this.abas.set(a, []); return this.abas.get(a)! }
  async lerIds(a: string, col: string, primeira: number) { this.chamadas++; return this.aba(a).slice(primeira - 1).map((l) => String(l?.[P.columnIndex(col)] ?? '')) }
  async gravar(a: string, ls: { r: number; valores: P.Celula[] }[]) { const t = this.aba(a); for (const l of ls) t[l.r - 1] = l.valores }
  async lerLinha(a: string, r: number) { return this.aba(a)[r - 1] ?? [] }
  async apagarLinhas(a: string, rs: number[]) { const t = this.aba(a); for (const r of [...rs].sort((x, y) => y - x)) t.splice(r - 1, 1) }
  linhas(a: string) { return this.aba(a).slice(4).filter(Boolean) }
}
const ctx: P.Ctx = { cliente: (id) => ({ c1: 'Cliente A', c2: 'Cliente B' } as Record<string, string>)[id] ?? id, barbeiro: () => 'Wellington' }
const comanda = (over: Partial<P.OrderRow> = {}): P.OrderRow => ({
  id: 'o1', appointment_id: 'a1', client_id: 'c1', professional_id: 'p1', attended_on: '2026-11-10', payment_method: 'Pix', received_on: '2026-11-10', status: 'finalizada',
  items: [{ id: 'i1', name: 'Corte', kind: 'Serviço', amount: 35, commission_rate: 0.5 }, { id: 'i2', name: 'Pomada', kind: 'Produto', amount: 35, commission_rate: 0 }], ...over,
})

test('Diário: colunas do modelo, fórmulas com o número da linha e ID na coluna Q', async () => {
  const api = new Memoria()
  await P.sincronizarGrupo(api, 'Diário', P.linhasComanda(comanda(), ctx), { colGrupo: 'M', grupo: 'o1' })
  const [l1, l2] = api.linhas('Diário')
  assert.equal(l1[0], '=DATE(2026,11,10)')
  assert.equal(l1[7], '=IF(F5="",0,ROUND(F5*J5,2))')
  assert.equal(l2[8], '=IF(F6="",0,F6-H6)')
  assert.equal(l1[14], 'Atendimento')
  assert.equal(l2[14], 'Item adicional')
  assert.equal(l1[12], 'o1')
  assert.equal(l1[16], 'i1')
})

test('Reprocessar não duplica; edição atualiza a mesma linha; item removido vai para o Histórico', async () => {
  const api = new Memoria()
  const o = comanda()
  await P.sincronizarGrupo(api, 'Diário', P.linhasComanda(o, ctx), { colGrupo: 'M', grupo: 'o1' })
  await P.sincronizarGrupo(api, 'Diário', P.linhasComanda(o, ctx), { colGrupo: 'M', grupo: 'o1' })
  assert.equal(api.linhas('Diário').length, 2)
  // outra comanda no meio
  await P.sincronizarGrupo(api, 'Diário', P.linhasComanda(comanda({ id: 'o2', client_id: 'c2', items: [{ id: 'i9', name: 'Barba', kind: 'Serviço', amount: 25, commission_rate: 0.5 }] }), ctx), { colGrupo: 'M', grupo: 'o2' })
  // edição: muda valor do corte e tira a pomada
  await P.sincronizarGrupo(api, 'Diário', P.linhasComanda({ ...o, items: [{ ...o.items[0], amount: 40 }] }, ctx), { colGrupo: 'M', grupo: 'o1', motivo: 'Item retirado da comanda' })
  const ls = api.linhas('Diário')
  assert.deepEqual(ls.map((l) => l[16]), ['i1', 'i9'])
  assert.equal(ls[0][5], 40)
  assert.equal(api.linhas('Histórico').length, 0) // Histórico começa na linha 2
  assert.equal(api.abas.get('Histórico')![1][0], 'i2')
})

test('Cancelamento tira todas as linhas da comanda e guarda no Histórico', async () => {
  const api = new Memoria()
  await P.sincronizarGrupo(api, 'Diário', P.linhasComanda(comanda(), ctx), { colGrupo: 'M', grupo: 'o1' })
  await P.sincronizarGrupo(api, 'Diário', P.linhasComanda(comanda({ status: 'cancelada' }), ctx), { colGrupo: 'M', grupo: 'o1', motivo: 'Lançada por engano' })
  assert.equal(api.linhas('Diário').length, 0)
  assert.equal(api.abas.get('Histórico')!.filter(Boolean).length, 2)
  assert.equal(api.abas.get('Histórico')![1][3], 'Lançada por engano')
})

test('Fiado: pago 0 e sem data de recebimento', () => {
  const v = P.linhasComanda(comanda({ payment_method: 'Fiado', received_on: null }), ctx)[0].valores(5)
  assert.equal(v[10], 0)
  assert.equal(v[11], '')
})

test('Entrada de saldo e venda de pacote seguem as linhas 9 e 10 do modelo', () => {
  const e = P.linhaEntradaSaldo({ id: 'm1', client_id: 'c2', moved_on: '2030-05-16', kind: 'Entrada', amount: 15, payment_method: 'Pix', status: 'ativo' }, ctx)[0].valores(9)
  assert.deepEqual([e[3], e[4], e[5], e[10], e[14]], ['Entrada de saldo', 'Produto', 15, 15, 'Entrada de saldo'])
  const p = P.linhasPacote({ id: 'p1', client_id: 'c1', professional_id: 'b', name: 'Pacote', hair_credits: 4, beard_credits: 0, sold_on: '2030-05-16', amount: 96, payment_method: 'Dinheiro', commission_rate: null, status: 'Ativo', used_hair: 1, used_beard: 0 }, ctx)
  assert.equal(p.diario[0].valores(9)[14], 'Venda de pacote')
  assert.equal(p.pacotes[0].valores(5)[6], '=MAX(0,C5-E5)')
})

test('Comissões e Dias do mês com IDs estáveis; Metas usa o Resumo do mês', () => {
  assert.equal(P.linhasComissoes([{ id: 'b1', name: 'W' }], 2026).length, 12)
  assert.equal(P.linhasComissoes([{ id: 'b1', name: 'W' }], 2026)[11].valores(16)[2], '=DATE(2027,1,1)')
  assert.equal(P.linhasDiasDoAno(2028).length, 366)
  assert.equal(P.linhasMetas({ 5: 350 })[4].valores(9)[2], '=Resumo!C9')
  assert.equal(P.linhasMetas({ 5: 350 })[4].valores(9)[1], 350)
})
