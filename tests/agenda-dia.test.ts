import { test } from 'node:test'
import assert from 'node:assert/strict'
import { colunas, trechoNoDia } from '../src/pages/admin/dayLayout.ts'

const dia = new Date('2026-12-22T00:00:00-03:00').getTime()

test('atendimentos em sequência ocupam a largura toda', () => {
  assert.deepEqual(colunas([{ start: 885, end: 900 }, { start: 900, end: 960 }, { start: 960, end: 1020 }]).map((c) => c.cols), [1, 1, 1])
})

test('encaixe dentro de outro atendimento divide o espaço só com ele', () => {
  const [a, b, c] = colunas([{ start: 900, end: 960 }, { start: 915, end: 945 }, { start: 960, end: 1020 }])
  assert.deepEqual([a.col, a.cols, b.col, b.cols, c.cols], [0, 2, 1, 2, 1])
})

test('coluna que ficou livre é reaproveitada', () => {
  const r = colunas([{ start: 0, end: 120 }, { start: 0, end: 30 }, { start: 30, end: 60 }])
  assert.deepEqual(r.map((x) => [x.col, x.cols]), [[0, 2], [1, 2], [1, 2]])
})

test('serviço muito curto não fica escondido pelo seguinte', () => {
  assert.deepEqual(colunas([{ start: 600, end: 605 }, { start: 605, end: 635 }]).map((c) => c.cols), [2, 2])
})

test('bloqueio: trecho do dia, dia inteiro e vários dias', () => {
  assert.deepEqual(trechoNoDia({ starts_at: '2026-12-22T15:00:00+00:00', ends_at: '2026-12-22T17:30:00+00:00' }, dia), { start: 720, end: 870, inteiro: false })
  assert.equal(trechoNoDia({ starts_at: '2026-12-22T00:00:00-03:00', ends_at: '2026-12-22T23:59:59-03:00' }, dia).inteiro, true)
  assert.deepEqual(trechoNoDia({ starts_at: '2026-12-20T09:00:00-03:00', ends_at: '2026-12-22T12:00:00-03:00' }, dia), { start: 0, end: 720, inteiro: false })
})
