import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { AcessoPerdido, assinarPedido, baixarFoto, conectar, lerAvisoMeta, lerPedido, listarFotos, precisaRenovar, soFotos, urlAutorizacao, voltaSegura } from '../supabase/functions/_shared/instagram.ts'

const conta = { id: '123', segredo: 'segredo-de-teste', retorno: 'https://banco.test/functions/v1/instagram' }
const pedido = { org: 'o', pro: 'p', uid: 'u', volta: 'https://app.test/exclusive/#/painel/conta/trabalhos', exp: Date.now() + 1000 }

/** Troca o fetch por respostas prontas e devolve os endereços chamados. */
function simular(t: { after: (f: () => void) => void }, responder: (u: URL, init?: RequestInit) => unknown, status = 200) {
  const original = globalThis.fetch, chamadas: URL[] = []
  globalThis.fetch = (async (u: string, init?: RequestInit) => {
    const url = new URL(u); chamadas.push(url)
    const r = responder(url, init)
    return r instanceof Response ? r : Response.json(r, { status })
  }) as typeof fetch
  t.after(() => { globalThis.fetch = original })
  return chamadas
}

test('o pedido assinado volta igual; mexido, vencido ou com outra chave é recusado', async () => {
  const s = await assinarPedido(pedido, conta.segredo)
  assert.deepEqual(await lerPedido(s, conta.segredo), pedido)
  assert.equal(await lerPedido(s, 'outro'), null)
  assert.equal(await lerPedido(s, conta.segredo, pedido.exp + 1), null)
  assert.equal(await lerPedido('x' + s, conta.segredo), null)
  for (const lixo of ['', '.', 'a.b', '%%%.%%%']) assert.equal(await lerPedido(lixo, conta.segredo), null)
})

test('aviso da Meta só vale com a assinatura do app, e um pedido nosso não passa por aviso', async () => {
  const corpo = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: '17841400000000001' })).toString('base64url')
  const sig = createHmac('sha256', conta.segredo).update(corpo).digest('base64url')
  assert.equal(await lerAvisoMeta(`${sig}.${corpo}`, conta.segredo), '17841400000000001')
  assert.equal(await lerAvisoMeta(`${sig}.${corpo}`, 'outro'), null)
  const [c, a] = (await assinarPedido(pedido, conta.segredo)).split('.')
  assert.equal(await lerAvisoMeta(`${a}.${c}`, conta.segredo), null)
})

test('só volta para as telas de trabalhos do BLS', () => {
  const o = ['https://app.test']
  assert.ok(voltaSegura(pedido.volta, o))
  assert.ok(voltaSegura('https://app.test/barbearia/#/trabalhos', o))
  for (const v of ['https://mau.test/exclusive/#/trabalhos', 'https://app.test/outra/#/trabalhos', 'https://app.test/exclusive/#/gestao', 'https://app.test/exclusive/?x=1#/trabalhos', 'javascript:alert(1)', null]) assert.equal(voltaSegura(v, o), null)
})

test('pede ao Instagram só a permissão de leitura', () => {
  const u = new URL(urlAutorizacao(conta, 'abc'))
  assert.equal(u.origin + u.pathname, 'https://www.instagram.com/oauth/authorize')
  assert.equal(u.searchParams.get('scope'), 'instagram_business_basic')
  assert.equal(u.searchParams.get('redirect_uri'), conta.retorno)
})

test('conecta com os dois formatos de resposta da Meta', async (t) => {
  let formato: unknown
  simular(t, (u) => u.hostname === 'api.instagram.com' ? formato : u.pathname === '/access_token' ? { access_token: 'longa', expires_in: 5183944 } : { id: '11', user_id: '9911', username: 'perfil' })
  for (formato of [{ access_token: 'curta' }, { data: [{ access_token: 'curta' }] }]) {
    const c = await conectar(conta, 'codigo')
    assert.deepEqual([c.token, c.id, c.userId, c.username], ['longa', '11', '9911', 'perfil'])
  }
})

test('mostra fotos e fotos de carrossel, sem vídeos', () => {
  const r = soFotos([
    { id: '1', media_type: 'IMAGE', media_url: 'u1', caption: 'Corte' }, { id: '2', media_type: 'VIDEO', media_url: 'u2' },
    { id: '3', media_type: 'CAROUSEL_ALBUM', caption: 'Antes e depois', children: { data: [{ id: '31', media_type: 'IMAGE', media_url: 'u31' }, { id: '32', media_type: 'VIDEO', media_url: 'u32' }, { id: '33', media_type: 'IMAGE' }] } },
  ])
  assert.deepEqual(r, [{ id: '1', url: 'u1', caption: 'Corte' }, { id: '31', url: 'u31', caption: 'Antes e depois' }])
})

test('sem permissão para a legenda, lista as fotos mesmo assim', async (t) => {
  simular(t, (u) => u.searchParams.get('fields')!.includes('caption') ? Response.json({ error: { code: 100, message: 'campo' } }, { status: 400 })
    : { data: [{ id: '1', media_type: 'IMAGE', media_url: 'u1' }], paging: { next: 'x', cursors: { after: 'c2' } } })
  assert.deepEqual(await listarFotos('t'), { fotos: [{ id: '1', url: 'u1', caption: null }], legendas: false, mais: 'c2' })
})

test('acesso retirado pede nova conexão, e o erro não leva a chave', async (t) => {
  let codigo = 190
  simular(t, () => Response.json({ error: { code: codigo, message: 'falhou' } }, { status: 400 }))
  await assert.rejects(listarFotos('chave-secreta'), AcessoPerdido)
  codigo = 4
  await assert.rejects(listarFotos('chave-secreta'), (e: Error) => !(e instanceof AcessoPerdido) && !e.message.includes('chave-secreta'))
})

test('só baixa foto de verdade, do tamanho aceito', async (t) => {
  let arquivo = new Response(new Uint8Array(10), { headers: { 'content-type': 'image/jpeg' } })
  const chamadas = simular(t, (u) => u.hostname === 'graph.instagram.com' ? { id: '1', media_type: 'IMAGE', media_url: 'https://cdn.test/f' } : arquivo)
  assert.equal((await baixarFoto('t', '1')).ext, 'jpg')
  arquivo = new Response('<html>', { headers: { 'content-type': 'text/html' } })
  await assert.rejects(baixarFoto('t', '1'))
  arquivo = new Response(new Uint8Array(3145729), { headers: { 'content-type': 'image/jpeg' } })
  await assert.rejects(baixarFoto('t', '1'), /grande/)
  const antes = chamadas.length
  await assert.rejects(baixarFoto('t', 'me/../outro'))
  assert.equal(chamadas.length, antes)
})

test('a chave é renovada depois de um dia', () => {
  const agora = Date.parse('2027-01-10T12:00:00Z')
  assert.equal(precisaRenovar('2027-01-10T00:00:00Z', agora), false)
  assert.equal(precisaRenovar('2027-01-08T00:00:00Z', agora), true)
})
