// Ida e volta entre a lista de barbearias e a página da barbearia, com o Supabase simulado (dados fictícios). Rodar com o servidor no ar:
//   __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=barbearia-propria.test npx vite --port 5179 --host 127.0.0.1 & node tests/e2e-barbearias.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const URL = process.env.APP_URL ?? 'http://localhost:5179/'
const shots = process.env.SHOTS
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP barbearia-propria.test 127.0.0.1'] })
const user = { id: '11111111-0000-4000-8000-000000000003', email: 'cliente@bls.local', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const exp = Math.floor(Date.now() / 1000) + 36000
const jwt = ['{"alg":"HS256"}', JSON.stringify({ sub: user.id, exp }), 'x'].map((x) => Buffer.from(x).toString('base64url')).join('.')
const sessao = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: exp, user }
const BIO = 'Há 9 anos cuidando do seu estilo. Atendimento com técnica e visagismo, no conforto da sua casa.'
const foto = await readFile(new globalThis.URL('../public/icons/cliente/icon-512.png', import.meta.url))
const rpc = {
  get_my_product_v1: () => ({ product: null, is_bls_staff: false }),
  search_public_organizations_v2: () => [{ name: 'Barbearia Modelo', slug: 'modelo', organization_type: 'solo', city: 'Cidade', region: 'Centro', areas: ['Centro'] },
    { name: 'Navalha & Cia', slug: 'navalha', organization_type: 'barbershop', city: 'Cidade', region: 'Jardim' }],
  get_public_booking_catalog: ({ p_organization_slug } = {}) => p_organization_slug === 'navalha' ? { organization: { name: 'Navalha & Cia', slug: 'navalha', organization_type: 'barbershop', logo_path: null, bio: null }, professionals: [], services: [] } : ({
    organization: { name: 'Barbearia Modelo', slug: 'modelo', organization_type: 'solo', logo_path: 'modelo/foto.png', bio: BIO },
    professionals: [{ id: 'p1', display_name: 'Rafael Lima', professional_type: 'barber' }],
    services: [{ id: 's1', name: 'Corte', price: 50, duration_minutes: 30 }],
    branding: { display_name: null, logo_path: null, primary_color: '#3366ff', secondary_color: null, hide_bls_branding: false },
  }),
  get_public_reviews_v1: () => ({ count: 1, average: 5, reviews: [] }),
  get_booking_notice_v1: () => 0,
  resolve_organization_host_v1: () => 'modelo',
}

async function abrir(url, logado = true) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' })
  // O endereço de teste é http, onde o navegador não oferece randomUUID; no ar é sempre https.
  await ctx.addInitScript(() => { crypto.randomUUID ??= () => '00000000-0000-4000-8000-' + String(Math.random()).slice(2, 14).padEnd(12, '0') })
  await ctx.addInitScript((uid) => localStorage.setItem('bls.regiao', JSON.stringify({ uid, city: null, neighborhood: null })), user.id)
  await ctx.route('**/*.supabase.co/**', async (route) => {
    const req = route.request(), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
    if (req.url().includes('/auth/v1/token')) return route.fulfill({ status: 200, headers, json: sessao })
    if (req.url().includes('/org-logos/')) return route.fulfill({ status: 200, headers, contentType: 'image/png', body: foto })
    const nome = req.url().match(/\/rpc\/(\w+)/)?.[1]
    return route.fulfill({ status: 200, headers, json: nome ? rpc[nome]?.(req.postDataJSON() ?? {}) ?? [] : req.url().includes('/auth/v1/user') ? user : [] })
  })
  if (logado) await ctx.addInitScript((v) => localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', v), JSON.stringify(sessao))
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => { console.log('ERRO', e.message); process.exitCode = 1 })
  await page.goto(url)
  return page
}
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1 } }
const lista = (p) => p.getByRole('heading', { name: 'Escolha onde cortar' }).waitFor()
const perfil = (p) => p.getByRole('link', { name: 'Agendar agora' }).waitFor()
const agendar = (p) => p.getByRole('heading', { name: 'Agendar' }).waitFor()
const voltar = (p) => p.getByRole('link', { name: 'Voltar' })
const shot = async (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` })

const page = await abrir(URL)
await passo('Cada barbearia da lista tem a prévia: foto, nome, texto e Agendar', async () => {
  await lista(page)
  const cartao = page.getByRole('article').filter({ hasText: 'Barbearia Modelo' })
  await cartao.getByText(BIO).waitFor()
  await cartao.getByRole('img', { name: 'Foto de Barbearia Modelo' }).waitFor()
  await cartao.getByText('A domicílio · atende Centro').waitFor()
  const semFoto = page.getByRole('article').filter({ hasText: 'Navalha & Cia' })
  await semFoto.getByText('Barbearia · Jardim · Cidade').waitFor()
  assert.equal(await semFoto.getByRole('img').count(), 0)
  // Tocar no texto, fora do botão, também abre a página
  await page.mouse.click(...await cartao.getByText(BIO).boundingBox().then((b) => [b.x + 20, b.y + 10]))
  await perfil(page); await voltar(page).click()
})
await passo('Lista abre a barbearia, e Voltar retorna para a lista', async () => {
  await lista(page)
  await page.getByRole('button', { name: 'Barbearia Modelo' }).click()
  await perfil(page); await page.waitForTimeout(300); await shot(page, 'barbearia')
  await voltar(page).click()
  await lista(page); await page.waitForTimeout(300); await shot(page, 'lista')
})
await passo('A lista usa o dourado BLS, não a cor da última barbearia', async () => {
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--gold')), '')
})
await passo('Início abre a lista a partir da barbearia e do agendamento', async () => {
  await page.getByRole('button', { name: 'Barbearia Modelo' }).click(); await perfil(page)
  await page.getByRole('link', { name: 'Início' }).click(); await lista(page)
  await page.getByRole('button', { name: 'Barbearia Modelo' }).click(); await perfil(page)
  await page.getByRole('link', { name: 'Agendar agora' }).click(); await agendar(page)
  await page.getByText('Barbearia Modelo').first().waitFor(); await page.waitForTimeout(300); await shot(page, 'agendar')
  await page.getByRole('link', { name: 'Início' }).click(); await lista(page)
})
await passo('Voltar do agendamento e da vitrine cai na barbearia', async () => {
  await page.getByRole('button', { name: 'Barbearia Modelo' }).click()
  await page.getByRole('link', { name: 'Agendar agora' }).click(); await agendar(page)
  await voltar(page).click(); await perfil(page)
  await page.getByRole('link', { name: 'Ver todas' }).click()
  await voltar(page).click(); await perfil(page)
})
await passo('Botão voltar do celular também retorna para a lista', async () => {
  await page.getByRole('link', { name: 'Início' }).click(); await lista(page)
  await page.getByRole('button', { name: 'Barbearia Modelo' }).click(); await perfil(page)
  await page.goBack(); await lista(page)
})
await passo('Reabrir o app mostra a última barbearia; atualizar a lista continua na lista', async () => {
  await page.reload(); await lista(page)
  await page.goto(URL + '?reabrir'); await perfil(page)
})
await passo('Trocar barbearia continua abrindo a lista', async () => {
  await page.getByRole('button', { name: 'Trocar barbearia' }).click(); await lista(page)
  assert.equal(new globalThis.URL(page.url()).hash, '#/')
})
await passo('Link direto cai no agendamento da barbearia e permite sair para a lista', async () => {
  const p = await abrir(URL + '#/b/modelo'); await agendar(p)
  await voltar(p).click(); await perfil(p)
  await voltar(p).click(); await lista(p)
})
await passo('Link direto sem login: depois de entrar, continua no agendamento dela', async () => {
  const p = await abrir(URL + '#/b/modelo', false)
  await p.getByLabel('E-mail').fill('cliente@bls.local'); await p.getByLabel('Senha').fill('segredo1')
  await p.getByRole('button', { name: 'Entrar', exact: true }).click()
  await agendar(p)
})
await passo('Endereço próprio da barbearia: Início é a página dela, sem lista', async () => {
  const u = new globalThis.URL(URL); u.hostname = 'barbearia-propria.test'
  const p = await abrir(u.href); await perfil(p)
  assert.equal(await voltar(p).count(), 0)
  await p.getByRole('link', { name: 'Início' }).click(); await perfil(p)
})
await browser.close()
