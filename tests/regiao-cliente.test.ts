// Região escolhida pelo cliente: que cidades aparecem e quais barbearias entram em cada uma.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { atendeRegiao, cidadesAtendidas, naRegiao } from '../src/lib/regiaoCliente.ts'
import type { Shop } from '../src/lib/shops.ts'

const shop = (slug: string, organization_type: string, city: string | null, areas: string[] | null = null): Shop => ({ name: slug, slug, organization_type, city, region: null, areas })
const casa = shop('casa', 'solo', 'Itajaí', ['Penha', 'Balneário Camboriu', 'Navegantes · Gravatá', 'Navegantes · Centro'])
const fixa = shop('fixa', 'barbershop', 'balneario camboriu - SC'), semCidade = shop('x', 'barbershop', null)

test('junta a mesma cidade escrita de dois jeitos e lista os bairros cadastrados', () => {
  assert.deepEqual(cidadesAtendidas([casa, fixa, semCidade]), [
    { city: 'Balneário Camboriu', bairros: [], barbearias: 2 },
    { city: 'Navegantes', bairros: ['Centro', 'Gravatá'], barbearias: 1 },
    { city: 'Penha', bairros: [], barbearias: 1 },
  ])
})
test('quem atende a domicílio entra pelas regiões cadastradas; ponto fixo, pela cidade', () => {
  assert.equal(atendeRegiao(casa, { city: 'PENHA', neighborhood: null }), true)
  assert.equal(atendeRegiao(fixa, { city: 'Penha', neighborhood: null }), false)
  assert.equal(atendeRegiao(fixa, { city: 'Balneário Camboriu', neighborhood: null }), true)
  assert.equal(atendeRegiao(casa, { city: 'Itajaí', neighborhood: null }), false)
  assert.equal(atendeRegiao(casa, { city: 'Navegantes', neighborhood: 'gravata' }), true)
  assert.equal(atendeRegiao(casa, { city: 'Navegantes', neighborhood: null }), false)
  assert.equal(atendeRegiao(semCidade, { city: null, neighborhood: null }), true)
})
test('endereço da conta só vale se for da região escolhida', () => {
  assert.equal(naRegiao({ city: 'Penha', neighborhood: null }, { city: 'penha', neighborhood: 'Centro' }), true)
  assert.equal(naRegiao({ city: 'Penha', neighborhood: 'Armação' }, { city: 'Penha', neighborhood: 'Centro' }), false)
  assert.equal(naRegiao({ city: 'Penha', neighborhood: null }, { city: 'Itajaí' }), false)
  assert.equal(naRegiao(null, { city: 'Itajaí' }), true)
})
