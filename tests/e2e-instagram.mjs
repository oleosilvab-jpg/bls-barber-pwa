// "Trazer do Instagram" em Meus trabalhos, com Supabase e Instagram simulados (dados fictícios). Usa a pasta dist/:
//   npm run build && node tests/e2e-instagram.mjs   (SHOTS=pasta grava as telas)
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

const dist = new URL('../dist/', import.meta.url).pathname, shots = process.env.SHOTS
const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' }
const server = createServer(async (req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (p.endsWith('/')) p += 'index.html'
  try { const b = await readFile(join(dist, p)); res.writeHead(200, { 'content-type': tipos[extname(p)] ?? 'application/octet-stream' }).end(b) } catch { res.writeHead(404).end() }
}).listen(0)
await new Promise((ok) => server.once('listening', ok))
const SITE = `http://localhost:${server.address().port}`, TELA = SITE + '/exclusive/#/painel/conta/trabalhos'

const user = { id: 'u1', email: 'teste@exemplo.invalid', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const ORG = { organization_id: 'o1', name: 'Exclusive Teste', slug: 't', organization_type: 'solo', account_kind: 'exclusive', role: 'owner', professional_id: 'p1', approval_status: 'approved', listed: true, status: 'active', barbers_manage_own_appointments: true }
const pessoa = (n) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${['#33475b', '#5b4636', '#3f5a4b', '#5a3d52'][n % 4]}"/><circle cx="50" cy="42" r="19" fill="#f1d3b3"/><path d="M31 40a19 19 0 0 1 38 0q-19-12-38 0" fill="#2a1a10"/><path d="M18 100a32 32 0 0 1 64 0" fill="#1d1d1f"/></svg>`
const insta = (n) => ({ id: String(n), url: `https://cdn.exemplo.invalid/t${n}.jpg`, caption: 'Legenda ' + n, na_vitrine: n === 3 })
const comum = { id: 'f0', image_path: 'o1/p1/t0.jpg', caption: null, created_at: '2026-12-01T00:00:00Z' }
const db = { status: { available: true, username: null, photos: 0 }, vitrine: [comum], legendas: true, recusar: false, perdido: false }
const chamadas = [], erros = []

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', locale: 'pt-BR' })
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
const imagem = (route) => route.fulfill({ headers, contentType: 'image/svg+xml', body: pessoa(Number(route.request().url().match(/t(\d+)\.jpg/)?.[1] ?? 0)) })
await ctx.route('https://cdn.exemplo.invalid/**', imagem)
// O site do Instagram e a volta pela função, num passo só.
await ctx.route('https://www.instagram.com/**', (route) => route.fulfill({ status: 302, headers: { location: TELA + (db.recusar ? '?ig_recusado=1' : '?ig_code=abc&ig_state=s') } }))
await ctx.route(/supabase\.co/, (route) => {
  const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop()
  const json = (b, status = 200) => route.fulfill({ status, headers, json: b })
  if (r.method() === 'OPTIONS') return json({})
  if (u.pathname.includes('/storage/')) return imagem(route)
  if (u.pathname.endsWith('/functions/v1/instagram')) {
    const b = r.postDataJSON(); chamadas.push(b)
    if (b.acao === 'conectar') return json({ url: 'https://www.instagram.com/oauth/authorize' })
    if (b.acao === 'concluir') { db.status.username = 'perfil.exemplo'; return json({ username: 'perfil.exemplo' }) }
    if (b.acao === 'listar') {
      if (db.perdido) { db.status.username = null; return json({ erro: 'O Instagram pediu uma nova autorização. Conecte de novo.', reconectar: true }, 409) }
      return json(b.depois ? { fotos: [13, 14].map(insta), legendas: db.legendas, mais: null } : { fotos: Array.from({ length: 12 }, (_, i) => insta(i + 1)), legendas: db.legendas, mais: 'c2' })
    }
    if (b.acao === 'trazer') { db.vitrine = [...b.fotos.map((f) => ({ id: 'i' + f.id, image_path: `o1/p1/t${f.id}.jpg`, caption: f.caption, created_at: '2027-01-02T00:00:00Z' })), ...db.vitrine]; db.status.photos += b.fotos.length; return json({ trazidas: b.fotos.length, falhas: [], aviso: null }) }
    if (b.apagar) { db.vitrine = [comum]; db.status.photos = 0 }
    db.status.username = null
    return json({})
  }
  const rpc = { user, get_my_organizations_v2: [ORG], organization_members: [{ organization_id: 'o1', role: 'owner' }], am_i_bls_admin: false, professionals: [{ id: 'p1', display_name: 'Profissional Teste', user_id: 'u1', active: true }], instagram_status_v1: db.status, list_my_showcase_v1: db.vitrine }
  return json(alvo in rpc ? rpc[alvo] : [])
})
await ctx.addInitScript((s) => { if (location.protocol !== 'about:') localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', s) }, JSON.stringify({ access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: Math.floor(Date.now() / 1000) + 36000, user }))
const page = await ctx.newPage()
page.setDefaultTimeout(8000)
page.on('pageerror', (e) => erros.push(e.message))
const passo = async (nome, f) => { try { await f(); assert.deepEqual(erros, []); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1 } }
const shot = async (n) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: `${shots}/${n}.png` }) } }
const botao = (name) => page.getByRole('button', { name, exact: true })
const janela = (name) => page.getByRole('dialog', { name })
const abrir = async () => { await page.goto('about:blank'); await page.goto(TELA); await botao('Editar foto').first().waitFor() }

await passo('Sem liberação, a tela fica como era', async () => {
  db.status.available = false
  await abrir(); await page.waitForTimeout(300)
  assert.equal(await botao('Trazer do Instagram').count(), 0)
  await page.getByText('Publicar foto').waitFor()
  db.status.available = true
})
await passo('Explica, vai ao Instagram e volta direto na escolha das fotos', async () => {
  await abrir(); await shot('1-botao')
  await botao('Trazer do Instagram').click()
  await janela('Conectar Instagram').waitFor(); await shot('2-conectar')
  await botao('Continuar no Instagram').click()
  await page.getByRole('button', { name: 'Foto 1', exact: true }).waitFor()
  assert.equal(chamadas.filter((c) => c.acao === 'concluir').length, 1)
  assert.equal(chamadas[0].volta, TELA)
  assert.ok(!page.url().includes('ig_code'), page.url())
})
await passo('Marca, desmarca, vê mais e respeita o limite', async () => {
  assert.ok(await page.getByRole('button', { name: 'Foto 3, já na vitrine' }).isDisabled())
  assert.ok(await botao('Marque as fotos').isDisabled())
  await botao('Ver mais fotos').click(); await botao('Foto 14').waitFor()
  for (const n of [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12]) await botao('Foto ' + n).click()
  await botao('Publicar 10 fotos na vitrine').waitFor()
  for (const n of [2, 4, 7, 8, 9, 10, 11]) await botao('Foto ' + n).click()
  await shot('3-escolher')
  await botao('Publicar 3 fotos na vitrine').click()
  await page.getByText('3 fotos do Instagram entraram na vitrine.').waitFor()
  assert.deepEqual(chamadas.at(-1).fotos, ['1', '5', '6'].map((id) => ({ id, caption: null }))) // legendas só quando a pessoa marca
  await page.waitForFunction(() => document.querySelectorAll('.feed-grid img').length === 4)
  await shot('4-vitrine')
})
await passo('Com a conta conectada abre direto, e as legendas vêm se marcar', async () => {
  await botao('Trazer do Instagram').click(); await botao('Foto 2').click()
  await page.getByLabel('Trazer também as legendas').check()
  await botao('Publicar 1 foto na vitrine').click()
  await page.getByText('1 foto do Instagram entrou na vitrine.').waitFor()
  assert.deepEqual(chamadas.at(-1).fotos, [{ id: '2', caption: 'Legenda 2' }])
})
await passo('Se a Meta não liberar a legenda, a opção some', async () => {
  db.legendas = false
  await botao('Trazer do Instagram').click(); await botao('Foto 1').waitFor()
  assert.equal(await page.getByLabel('Trazer também as legendas').count(), 0)
  await botao('Fechar').click()
})
await passo('Desconectar apagando as fotos deixa as outras', async () => {
  await botao('Desconectar').click(); await shot('5-desconectar')
  await botao('Desconectar e apagar essas fotos').click()
  await page.getByText('Instagram desconectado.').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.feed-grid img').length === 1)
})
await passo('Acesso vencido pede para conectar; recusa no Instagram avisa', async () => {
  db.status.username = 'perfil.exemplo'; db.perdido = true
  await abrir(); await botao('Trazer do Instagram').click()
  await janela('Conectar Instagram').getByText('Conecte de novo.').waitFor()
  db.recusar = true; await botao('Continuar no Instagram').click()
  await page.getByText('O Instagram não foi conectado.').waitFor()
  assert.ok(!page.url().includes('ig_recusado'))
})
await browser.close(); server.close()
