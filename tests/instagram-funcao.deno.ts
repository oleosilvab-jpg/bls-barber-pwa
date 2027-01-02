// A função "instagram" inteira, com Supabase e Instagram simulados (nada sai para a internet). Precisa do Deno:
//   deno run -A tests/instagram-funcao.deno.ts
import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'

const SEG = 'segredo-de-teste', BASE = 'https://banco.test', F = `${BASE}/functions/v1/instagram`
for (const [k, v] of Object.entries({ SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: 'servico', SUPABASE_ANON_KEY: 'anonima', INSTAGRAM_APP_ID: '123', INSTAGRAM_APP_SECRET: SEG, INSTAGRAM_ORIGENS: 'https://app.test' })) Deno.env.set(k, v)
// deno-lint-ignore no-explicit-any
const rpcs: [string, any][] = []
let arquivos: string[] = [], uid = 'u1', liberado = true, codigoGraph = 0, cheia = false
globalThis.fetch = (async (e: Request | URL | string, i?: RequestInit) => {
  const r = new Request(e as Request, i), u = new URL(r.url)
  const json = (b: unknown, status = 200) => Response.json(b, { status })
  if (u.hostname === 'banco.test') {
    if (u.pathname === '/auth/v1/user') return uid ? json({ id: uid, aud: 'authenticated' }) : json({ message: 'sem login' }, 401)
    if (u.pathname.startsWith('/storage/')) {
      if (r.method === 'DELETE') { const { prefixes } = await r.json(); arquivos = arquivos.filter((a) => !prefixes.includes(a)); return json([]) }
      arquivos.push(u.pathname.split('/showcase/')[1]); return json({ Key: 'x', Id: 'x' })
    }
    const nome = u.pathname.split('/').pop()!, p = await r.json().catch(() => ({}))
    rpcs.push([nome, p])
    if (nome === 'instagram_status_v1') { assert.equal(r.headers.get('authorization'), 'Bearer pessoa'); return json({ available: liberado }) }
    if (nome === 'instagram_get_connection_v1') return json([{ id: 'c1', token: 'chave', token_refreshed_at: '2026-01-01T00:00:00Z', imported: ['3'] }])
    if (nome === 'instagram_add_post_v1') return cheia ? json({ code: 'P0001', message: 'A vitrine tem até 100 fotos.' }, 400) : json('post')
    if (nome === 'instagram_photos_v1') return json(['o1/p1/a.jpg'])
    return json(null)
  }
  if (u.hostname === 'cdn.test') return new Response(new Uint8Array(9), { headers: { 'content-type': 'image/jpeg' } })
  if (codigoGraph) return json({ error: { code: codigoGraph, message: 'x' } }, 400)
  if (u.hostname === 'api.instagram.com') return json({ access_token: 'curta' })
  if (/access_token$/.test(u.pathname)) return json({ access_token: 'longa', expires_in: 5183944 })
  if (u.pathname.endsWith('/me')) return json({ id: '11', user_id: '9911', username: 'perfil' })
  if (u.pathname.endsWith('/me/media')) return json({ data: ['1', '3'].map((id) => ({ id, media_type: 'IMAGE', media_url: 'https://cdn.test/' + id })) })
  return json({ id: '1', media_type: 'IMAGE', media_url: 'https://cdn.test/1' })
}) as typeof fetch
let servir!: (r: Request) => Promise<Response>
// deno-lint-ignore no-explicit-any
;(Deno as any).serve = (h: typeof servir) => { servir = h }
await import('../supabase/functions/instagram/index.ts')

const post = async (acao: string, b = {}) => { const r = await servir(new Request(F, { method: 'POST', headers: { authorization: 'Bearer pessoa' }, body: JSON.stringify({ acao, org: 'o1', pro: 'p1', ...b }) })); return { status: r.status, ...await r.json() } }
const passo = async (nome: string, f: () => Promise<void>) => { rpcs.length = 0; try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, e); Deno.exitCode = 1 } }
const chamou = (n: string) => rpcs.find(([x]) => x === n)?.[1]
const volta = 'https://app.test/exclusive/#/painel/conta/trabalhos'

await passo('sem login ou sem liberação, nada acontece', async () => {
  uid = ''; assert.equal((await post('conectar', { volta })).status, 401); uid = 'u1'
  liberado = false; assert.equal((await post('listar')).status, 403); liberado = true
  assert.equal(chamou('instagram_get_connection_v1'), undefined)
})
let state = ''
await passo('conectar, voltar ao app e concluir', async () => {
  const { url } = await post('conectar', { volta })
  state = new URL(url).searchParams.get('state')!
  const r = await servir(new Request(`${F}?code=abc&state=${state}`))
  assert.equal(r.status, 302)
  const destino = r.headers.get('location')!
  assert.ok(destino.startsWith(volta + '?ig_code=abc&ig_state='))
  assert.equal((await post('concluir', { code: 'abc', state })).username, 'perfil')
  assert.deepEqual([chamou('instagram_save_connection_v1').p_token, chamou('instagram_save_connection_v1').p_user_id], ['longa', 'u1'])
})
await passo('outra pessoa não conclui a conexão de quem começou', async () => {
  uid = 'u2'; assert.equal((await post('concluir', { code: 'abc', state })).status, 400); uid = 'u1'
  assert.equal(chamou('instagram_save_connection_v1'), undefined)
})
await passo('recusar no Instagram volta ao app; pedido falso não redireciona', async () => {
  assert.equal((await servir(new Request(`${F}?error=access_denied&state=${state}`))).headers.get('location'), volta + '?ig_recusado=1')
  assert.equal((await servir(new Request(`${F}?code=a&state=falso.falso`))).status, 400)
  assert.equal((await post('conectar', { volta: 'https://mau.test/exclusive/#/trabalhos' })).status, 400)
})
await passo('lista, renova a chave e não a entrega ao app', async () => {
  const r = await post('listar')
  assert.deepEqual(r.fotos.map((f: { id: string; na_vitrine: boolean }) => [f.id, f.na_vitrine]), [['1', false], ['3', true]])
  assert.equal(chamou('instagram_refresh_token_v1').p_token, 'longa')
  assert.ok(!/longa|chave/.test(JSON.stringify(r)))
})
await passo('traz só o que ainda não está na vitrine', async () => {
  const r = await post('trazer', { fotos: [{ id: '1', caption: 'Corte' }, { id: '3' }] })
  assert.deepEqual([r.trazidas, r.falhas, arquivos.length], [1, [], 1])
  assert.match(arquivos[0], /^o1\/p1\/[\w-]+\.jpg$/)
  assert.equal(chamou('instagram_add_post_v1').p_caption, 'Corte')
})
await passo('vitrine cheia avisa e não deixa arquivo solto', async () => {
  cheia = true; arquivos = []
  const r = await post('trazer', { fotos: [{ id: '1' }] }); cheia = false
  assert.deepEqual([r.trazidas, r.aviso, arquivos.length], [0, 'A vitrine tem até 100 fotos.', 0])
})
await passo('acesso retirado no Instagram pede nova conexão', async () => {
  codigoGraph = 190; const r = await post('listar'); codigoGraph = 0
  assert.deepEqual([r.status, r.reconectar], [409, true])
  assert.deepEqual(chamou('instagram_disconnect_v1'), { p_professional_id: 'p1' })
})
await passo('desconectar mantendo ou apagando as fotos', async () => {
  arquivos = ['o1/p1/a.jpg', 'o1/p1/comum.jpg']
  await post('desconectar'); assert.equal(arquivos.length, 2)
  await post('desconectar', { apagar: true }); assert.deepEqual(arquivos, ['o1/p1/comum.jpg'])
})
await passo('avisos da Meta: só assinados; exclusão apaga as fotos', async () => {
  const corpo = btoa(JSON.stringify({ user_id: '11' })).replace(/=+$/, ''), sig = createHmac('sha256', SEG).update(corpo).digest('base64url')
  const meta = (fim: string, s: string) => servir(new Request(`${F}/${fim}`, { method: 'POST', body: new URLSearchParams({ signed_request: s }) }))
  assert.equal((await meta('excluir', `falsa.${corpo}`)).status, 400)
  assert.equal(chamou('instagram_disconnect_v1'), undefined)
  arquivos = ['o1/p1/a.jpg']
  assert.equal((await meta('desautorizar', `${sig}.${corpo}`)).status, 200); assert.equal(arquivos.length, 1)
  const r = await (await meta('excluir', `${sig}.${corpo}`)).json()
  assert.ok(r.url.includes(r.confirmation_code)); assert.equal(arquivos.length, 0)
  assert.deepEqual(rpcs.at(-1)![1], { p_ig_id: '11', p_delete_photos: true, p_forget: true })
})
