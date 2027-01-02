// ADM > Apps: abre cada app com dados de exemplo, sem nenhuma chamada ao Supabase de verdade. Usa a pasta dist/:
//   npm run build && node tests/e2e-demo-apps.mjs   (SHOTS=pasta grava as telas)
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
const SITE = `http://localhost:${server.address().port}`

const user = { id: '11111111-0000-4000-8000-000000000009', email: 'adm@bls.local', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const exp = Math.floor(Date.now() / 1000) + 36000
const jwt = ['{"alg":"HS256"}', JSON.stringify({ sub: user.id, exp }), 'x'].map((x) => Buffer.from(x).toString('base64url')).join('.')
const sessao = JSON.stringify({ access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: exp, user })
const CHAVE = 'sb-hpvpbjzennemulfusphg-auth-token'

const browser = await chromium.launch()
const problemas = [], vazou = []
async function abrirAdm(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
  await ctx.route((u) => !u.href.startsWith(SITE) && u.protocol.startsWith('http'), async (route) => {
    const req = route.request(), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    // Do ADM podem sair chamadas; de dentro de um app em demonstração, nenhuma.
    if (req.frame().url().includes('demo=')) { vazou.push(req.url()); return route.abort() }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
    const nome = req.url().match(/\/rpc\/(\w+)/)?.[1]
    return route.fulfill({ status: 200, headers, json: nome === 'am_i_bls_admin' ? true : nome === 'get_my_product_v1' ? { product: null, is_bls_staff: true } : [] })
  })
  await ctx.addInitScript(([k, v]) => { if (!location.search.includes('demo=')) localStorage.setItem(k, v) }, [CHAVE, sessao])
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => problemas.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') problemas.push(m.text()) })
  await page.goto(SITE + '/adm/')
  await page.getByRole('link', { name: 'Apps', exact: true }).click()
  await page.getByRole('heading', { name: 'Ver os apps' }).waitFor()
  return { ctx, page }
}
const passo = async (nome, f) => {
  problemas.length = 0
  try { await f(); assert.deepEqual(problemas, []); assert.deepEqual(vazou, []); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 9).join(' | ')); process.exitCode = 1 }
}

const { page } = await abrirAdm({ width: 390, height: 844 })
const app = page.frameLocator('iframe')
const shot = async (n) => { if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: `${shots}/${n}.png` }) } }
const abrir = async (nome) => { await page.goto(SITE + '/adm/#/bls/apps'); await page.locator('.demo-card').filter({ has: page.getByText(nome, { exact: true }) }).click() }
const semErro = async () => { await page.waitForTimeout(500); assert.deepEqual(await app.locator('.alert, .g-erro').allInnerTexts(), []) }
/** Passa por todos os botões da barra de baixo e confere que nenhuma tela mostra erro. */
const abas = async (seletor) => {
  for (const n of await app.locator(seletor).allInnerTexts()) { await app.locator(seletor).filter({ hasText: n.split('\n').at(-1).trim() }).first().click(); await semErro() }
}
await shot('adm-apps')

await passo('BLS Barber: escolhe a cidade, a barbearia e o barbeiro e pede um horário', async () => {
  await abrir('BLS Barber')
  await app.getByRole('button', { name: /Campinas/ }).first().click()
  await app.getByRole('button', { name: 'Cambuí' }).click()
  await app.getByRole('button', { name: 'Agora não' }).click({ timeout: 1200 }).catch(() => {})
  await app.getByRole('button', { name: 'Agendar: Barbearia Modelo' }).waitFor()
  await shot('cliente-barbearias')
  await app.getByRole('button', { name: 'Agendar: Barbearia Modelo' }).click()
  await app.getByRole('button', { name: 'Agora não' }).click({ timeout: 1200 }).catch(() => {})
  await app.getByText('João Modelo').first().waitFor()
  await shot('cliente-barbearia')
  await app.locator('a[href*="profissional=o-pro-p2"]').first().click()
  await app.locator('.day').nth(2).click()
  await app.locator('.slot').first().click()
  await app.getByRole('button', { name: /^Corte\s*30 min/ }).click()
  await app.getByRole('button', { name: /Confirmar|Solicitar|Pedir/ }).last().click()
  await app.getByText('Solicitação enviada!').waitFor()
  await app.getByRole('link', { name: 'Ver meus horários' }).click()
  await app.getByText('Aguardando aprovação').first().waitFor()
  await abas('.tabbar a')
})
await passo('Barber Pro: o pedido do cliente aparece para o dono, que aprova', async () => {
  await abrir('BLS Barber Pro')
  await app.locator('.sino').click()
  await app.locator('.aviso.nova').filter({ hasText: 'Carlos Exemplo' }).first().waitFor()
  await shot('pro-avisos')
  await app.locator('.aviso.nova').filter({ hasText: 'Carlos Exemplo' }).first().click()
  await app.getByRole('button', { name: 'Confirmar', exact: true }).click()
  await app.getByRole('button', { name: 'Confirmar', exact: true }).waitFor({ state: 'detached' })
  await shot('pro-agenda')
  await abas('.subtabs a')
  await app.locator('.tabbar a', { hasText: 'Minha Conta' }).click()
  await semErro()
  await app.locator('.tabbar a', { hasText: 'Gestão' }).click()
  await app.locator('.g-topbar').waitFor()
  await page.waitForTimeout(1500)
  await shot('pro-gestao')
  await semErro()
})
await passo('A resposta do dono chega ao cliente, e a comanda fecha', async () => {
  await abrir('BLS Barber')
  await app.getByRole('button', { name: /Campinas/ }).first().click()
  await app.getByRole('button', { name: 'Cambuí' }).click()
  await app.getByText('Seu horário foi confirmado!').waitFor()
  await abrir('BLS Barber Pro')
  await app.getByRole('button', { name: 'Pedidos e lista' }).waitFor()
  await app.locator('.sino').click()
  await app.locator('.aviso').filter({ hasText: 'Carlos Exemplo' }).filter({ hasText: 'Confirmado' }).first().click()
  await app.getByRole('button', { name: 'Abrir comanda' }).click()
  await app.getByLabel('Forma de pagamento').selectOption('Pix')
  await app.getByRole('button', { name: 'Finalizar comanda' }).click()
  await app.getByRole('button', { name: 'Finalizar comanda' }).waitFor({ state: 'detached' })
  await semErro()
})
await passo('Exclusive: agenda, cidades com preço e gestão', async () => {
  await abrir('BLS Barber Exclusive')
  await app.locator('.tabbar a', { hasText: 'Minha Conta' }).waitFor()
  await shot('exclusive')
  await abas('.subtabs a')
  await app.locator('.tabbar a', { hasText: 'Minha Conta' }).click()
  await app.getByText('Cidades que você atende').click()
  await app.getByText('Valinhos').waitFor()
  await semErro()
})
await passo('White Label: a marca mudada no painel aparece no app do cliente', async () => {
  await abrir('White Label')
  await app.locator('.topbar').getByText('Dom Exemplo').waitFor()
  await app.getByRole('button', { name: 'Agora não' }).click({ timeout: 1200 }).catch(() => {})
  assert.equal(await app.getByText('Trocar barbearia').count(), 0) // é o app só dela
  assert.equal(await app.locator('html').evaluate((e) => e.style.getPropertyValue('--gold')), '#3fb8a9')
  const logoTopo = () => app.locator('.topbar .brand img').evaluate(async (i) => { await i.decode(); return i.getAttribute('src') })
  assert.equal(await logoTopo(), '/icons/white/icon-512.png')
  await shot('white-cliente')
  await page.getByRole('button', { name: 'Painel da barbearia' }).click()
  await app.locator('.tabbar a', { hasText: 'Minha Conta' }).click()
  await app.getByText('Meu plano').click()
  await app.getByLabel('Nome exibido para os clientes').fill('Barbearia do Zé')
  await app.getByLabel('Cor principal').fill('#ff6600')
  await shot('white-painel')
  await app.locator('input[type=file]').setInputFiles(new URL('../public/icons/pro/icon-192.png', import.meta.url).pathname)
  await app.locator('.logo-preview[src^="data:"]').waitFor()
  await app.getByRole('button', { name: 'Salvar marca' }).click()
  await app.getByText('Marca salva').waitFor()
  await page.getByRole('button', { name: 'App do cliente' }).click()
  await app.locator('.topbar').getByText('Barbearia do Zé').waitFor()
  assert.equal(await app.locator('html').evaluate((e) => e.style.getPropertyValue('--gold')), '#ff6600')
  assert.match(await logoTopo(), /^data:/) // a logo do cliente entra no lugar da inicial
})
await passo('Salon: a cliente pede dois serviços e o salão recebe', async () => {
  await abrir('BLS Salon')
  await app.getByText('Salão Modelo').first().click()
  await app.getByRole('button', { name: /Corte feminino/ }).click()
  await app.getByRole('button', { name: /Manicure/ }).click()
  await app.locator('.day').nth(1).click()
  await app.locator('.slot').first().click()
  await app.getByLabel('WhatsApp').fill('11900000000')
  await shot('salon-cliente')
  await app.getByRole('button', { name: 'Pedir este horário' }).click()
  await app.getByText('Pedido enviado').waitFor()
  await abas('.s-tabs a:not([href*="cadastrar"])')
  await abrir('BLS Salon PRO')
  await app.locator('.day').nth(1).click().catch(() => {})
  await shot('salon-pro')
  await abas('.s-tabs a')
  await page.getByRole('button', { name: 'Profissional', exact: true }).click()
  await app.getByText('Meus clientes').waitFor()
  await shot('salon-profissional')
  await abas('.s-tabs a')
})
await passo('Sair e WhatsApp não tiram a pessoa da demonstração nem do ADM', async () => {
  await abrir('BLS Barber Pro')
  await app.getByRole('link', { name: 'Clientes' }).first().click()
  await app.locator('a[href*="wa.me"]').first().click()
  await app.getByText('o WhatsApp não abre').waitFor()
  await app.getByRole('button', { name: 'Sair' }).click()
  await app.getByRole('button', { name: /Google/ }).click()
  await app.locator('.tabbar a', { hasText: 'Gestão' }).waitFor()
  await page.getByRole('link', { name: '← ADM' }).click()
  await page.getByRole('heading', { name: 'Ver os apps' }).waitFor()
  assert.equal(await page.evaluate((k) => localStorage.getItem(k), CHAVE), sessao)
  assert.deepEqual(await page.evaluate((k) => Object.keys(localStorage).filter((x) => x !== k), CHAVE), [])
})
await passo('Recomeçar volta aos dados do início', async () => {
  await page.getByRole('button', { name: /Recomeçar/ }).click()
  await abrir('White Label')
  await app.locator('.topbar').getByText('Dom Exemplo').waitFor()
})
await passo('No computador, abre no tamanho do celular e na tela toda', async () => {
  const pc = await abrirAdm({ width: 1280, height: 860 })
  if (shots) await pc.page.screenshot({ path: `${shots}/pc-adm-apps.png` })
  await pc.page.locator('.demo-card').filter({ hasText: 'Barber Pro' }).first().click()
  assert.equal(Math.round((await pc.page.locator('iframe').boundingBox()).width), 390)
  await pc.page.getByRole('button', { name: 'Ver no computador' }).click()
  assert.equal(Math.round((await pc.page.locator('iframe').boundingBox()).width), 1280)
  await pc.page.waitForTimeout(900)
  if (shots) await pc.page.screenshot({ path: `${shots}/pc-pro.png` })
})
await browser.close(); server.close()
