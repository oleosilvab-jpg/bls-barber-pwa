import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { enderecoNovo } from '../src/lib/mudancaEndereco.ts'
import { siteCliente, sitePro, SITE_CLIENTE, SITE_PRO } from '../src/lib/siteLinks.ts'
import { CLIENT_APP_URL } from '../src/lib/whatsapp.ts'

const previa = 'https://previa.vercel.app'

test('cada app no seu endereço; prévia fica na prévia', () => {
  assert.equal(siteCliente(SITE_PRO), SITE_CLIENTE)
  assert.equal(sitePro(SITE_CLIENTE), SITE_PRO)
  for (const f of [siteCliente, sitePro]) assert.equal(f(previa), previa)
  assert.equal(CLIENT_APP_URL, 'https://bls-barber.vercel.app/#/conta')
})

test('cópia guardada no navegador vai para o endereço novo, sem interromper quem já usa', () => {
  const l = { origin: SITE_PRO, pathname: '/', search: '', hash: '#/b/exemplo' }
  assert.equal(enderecoNovo(l, false, ['bls.org']), SITE_CLIENTE + '/#/b/exemplo')
  assert.equal(enderecoNovo(l, true, []), null)
  assert.equal(enderecoNovo(l, false, ['sb-x-auth-token']), null)
  assert.equal(enderecoNovo({ ...l, search: '?code=1' }, false, []), null)
  for (const pathname of ['/barbearia', '/barbearia/', '/exclusive/', '/adm/', '/salon/']) assert.equal(enderecoNovo({ ...l, pathname }, false, []), null)
  assert.equal(enderecoNovo({ ...l, origin: previa }, false, []), null)
  assert.equal(enderecoNovo({ ...l, origin: SITE_CLIENTE }, false, []), null)
})

test('vercel.json: nada que o service worker baixa é redirecionado', () => {
  const { redirects } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
  for (const r of redirects) assert.ok(!/index\.html|assets|sw\.js|\.\*/.test(r.source), r.source)
})
