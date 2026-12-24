// Equipe na página da barbearia: escolher o barbeiro, ver os trabalhos, agendar e voltar. Supabase simulado (dados fictícios). Rodar com o servidor no ar:
//   npx vite --port 5179 & node tests/e2e-equipe.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const URL = process.env.APP_URL ?? 'http://localhost:5179/'
const shots = process.env.SHOTS
const browser = await chromium.launch()
const user = { id: '11111111-0000-4000-8000-000000000003', email: 'cliente@bls.local', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const exp = Math.floor(Date.now() / 1000) + 36000
const jwt = ['{"alg":"HS256"}', JSON.stringify({ sub: user.id, exp }), 'x'].map((x) => Buffer.from(x).toString('base64url')).join('.')
const sessao = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: exp, user }
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const desenho = (cor, corpo) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${cor}"/>${corpo}</svg>`
const pessoa = (cor) => desenho(cor, '<circle cx="50" cy="40" r="18" fill="#f1d3b3"/><path d="M32 38a18 18 0 0 1 36 0q-18-12-36 0" fill="#2a1a10"/><path d="M18 100a32 32 0 0 1 64 0" fill="#1d1d1f"/>')

const equipe = [
  { id: 'p1', display_name: 'André Souza', professional_type: 'barber', photo_path: 'o1/p1/perfil.jpg', bio: 'Barbeiro há 12 anos. Especialista em degradê e barba na navalha.' },
  { id: 'p2', display_name: 'Bruno Lima', professional_type: 'barber', photo_path: 'o1/p2/perfil.jpg', bio: 'Cortes clássicos na tesoura e atendimento infantil.' },
  { id: 'p3', display_name: 'Caio Reis', professional_type: 'barber', photo_path: null, bio: null },
]
let barbeiros = equipe, agendamentos = [], buscas = []
const servicos = [
  { id: 's1', name: 'Corte', price: 50, duration_minutes: 30 },
  { id: 's2', name: 'Corte + Barba', price: 80, duration_minutes: 60 },
]
const horas = { p1: ['09:00', '10:00', '10:30', '15:00'], p2: ['11:00', '14:00'], p3: [] }
const livre = (data, h) => ({ starts_at: `${data}T${h}:00-03:00`, ends_at: `${data}T${h}:00-03:00`, local_time: h })
const dia = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const amanha = dia(Date.now() + 864e5)
const rpc = {
  get_my_product_v1: () => ({ product: null, is_bls_staff: false }),
  search_public_organizations_v2: () => [{ name: 'Barbearia Modelo', slug: 'modelo', organization_type: 'barbershop', city: 'Cidade', region: 'Centro' }],
  get_public_booking_catalog: () => ({
    organization: { name: 'Barbearia Modelo', slug: 'modelo', organization_type: 'barbershop', logo_path: 'o1/logo.png', bio: 'Barbearia de bairro desde 2015, com café e hora marcada.' },
    professionals: barbeiros, services: servicos, branding: null,
  }),
  get_public_reviews_v1: () => ({ count: 3, average: 4.7, reviews: [] }),
  get_public_showcase_v1: (b) => ['p1', 'p2'].filter((p) => !b.p_professional_id || p === b.p_professional_id)
    .flatMap((p) => [1, 2, 3].map((i) => ({ id: p + i, professional_id: p, professional_name: equipe.find((x) => x.id === p).display_name, image_path: `o1/${p}/t${i}.jpg`, caption: null, created_at: '2026-12-01T00:00:00Z' }))),
  get_booking_notice_v1: () => 0,
  // O serviço de 60 min não cabe às 10:00.
  get_public_available_slots: (b) => { buscas.push(b); return { slots: horas[b.p_professional_id].filter((h) => b.p_service_id === 's1' || h !== '10:00').map((h) => livre(b.p_date, h)) } },
  get_next_public_slot_v1: () => ({ date: amanha, slot: livre(amanha, '09:00') }),
  submit_authenticated_booking_request_v2: (b) => { agendamentos.push(b); return [{ booking_status: 'pending' }] },
}
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
await ctx.route('**/*.supabase.co/**', async (route) => {
  const req = route.request(), u = req.url(), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
  if (u.includes('/storage/v1/object/public/')) {
    const cor = u.includes('/p1/') ? '#3d5a80' : u.includes('/p2/') ? '#6b8f71' : '#8a6d1d'
    return route.fulfill({ status: 200, headers, contentType: 'image/svg+xml', body: /perfil|t\d/.test(u) ? pessoa(cor) : desenho(cor, '<text x="50" y="64" font-size="40" text-anchor="middle" fill="#fff" font-family="serif">BM</text>') })
  }
  const nome = u.match(/\/rpc\/(\w+)/)?.[1]
  return route.fulfill({ status: 200, headers, json: nome ? rpc[nome]?.(req.postDataJSON() ?? {}) ?? [] : u.includes('/auth/v1/user') ? user : [] })
})
await ctx.addInitScript((uid) => localStorage.setItem('bls.regiao', JSON.stringify({ uid, city: null, neighborhood: null })), user.id)
await ctx.addInitScript((v) => localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', v), JSON.stringify(sessao))
await ctx.clock.setFixedTime(new Date(`${dia(Date.now())}T07:00:00-03:00`)) // a qualquer hora que o teste rode, os horários de hoje ainda não passaram
const page = await ctx.newPage()
page.setDefaultTimeout(8000)
page.on('pageerror', (e) => { console.log('ERRO', e.message); process.exitCode = 1 })

const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1 } }
// Tela inteira numa imagem só: estica a janela até caber tudo, para as barras fixas ficarem nas pontas.
const shot = async (n) => {
  if (!shots) return
  await page.setViewportSize({ width: 390, height: Math.max(844, await page.evaluate(() => document.documentElement.scrollHeight)) })
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${shots}/${n}.png` })
  await page.setViewportSize({ width: 390, height: 844 })
}
const link = (name) => page.getByRole('link', { name })
const titulo = (name) => page.getByRole('heading', { name, exact: true })
const hash = () => new globalThis.URL(page.url()).hash

await passo('Barbearia mostra foto e texto, depois a equipe, depois os serviços', async () => {
  await page.goto(URL)
  await page.getByRole('button', { name: 'Barbearia Modelo' }).click()
  await titulo('Equipe').waitFor()
  await page.getByText('Barbearia de bairro desde 2015').waitFor()
  assert.deepEqual(await page.getByRole('heading').allTextContents(), ['Barbearia Modelo', 'Equipe', 'Serviços', 'Avaliações'])
  assert.equal(await link('Meus trabalhos').count(), 3)
  assert.equal(await page.locator('.feed-grid').count(), 0)
  await page.getByAltText('Foto de André Souza').waitFor()
  await shot('1-barbearia-equipe')
})
await passo('Meus trabalhos mostra só as fotos, a foto e o texto daquele barbeiro', async () => {
  await link('Meus trabalhos, de Bruno Lima').click()
  await titulo('Bruno Lima').waitFor()
  await page.getByText('Cortes clássicos').waitFor()
  assert.equal(await page.getByText('Barbearia de bairro').count(), 0)
  await page.waitForFunction(() => document.querySelectorAll('.feed-grid img').length === 3)
  await shot('2-meus-trabalhos')
  await link('Ver os outros barbeiros').click()
  await titulo('Equipe').waitFor()
  assert.ok(await page.evaluate(() => scrollY > 0), 'volta na altura da equipe')
})
await passo('Tocar no barbeiro abre a agenda dele com os horários de hoje', async () => {
  await link('Ver horários de André Souza').click()
  await titulo('André Souza').waitFor()
  await page.getByRole('button', { name: '09:00' }).waitFor()
  assert.equal(buscas.at(-1).p_professional_id, 'p1')
  assert.equal(await page.evaluate(() => scrollY), 0)
  await shot('3-agenda-do-barbeiro')
})
await passo('Voltar e abrir outro barbeiro troca os horários', async () => {
  await link('Ver os outros barbeiros').click()
  await link('Ver horários de Bruno Lima').click()
  await page.getByRole('button', { name: '14:00' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '09:00' }).count(), 0)
})
await passo('Voltar para a barbearia e para as outras barbearias', async () => {
  await link('Voltar para a barbearia').click(); await titulo('Equipe').waitFor()
  await link('Ver horários de Bruno Lima').click()
  await link('Outras barbearias').click(); await titulo('Escolha onde cortar').waitFor()
  await page.goBack(); await titulo('Bruno Lima').waitFor()
})
await passo('Serviço que não cabe no horário escolhido pede outro horário', async () => {
  await link('Ver os outros barbeiros').click()
  await link('Ver horários de André Souza').click()
  await page.getByRole('button', { name: '10:00' }).click()
  await page.getByRole('button', { name: /Corte \+ Barba/ }).click()
  await page.getByText('Corte + Barba (60 min) não cabe no horário das 10:00.').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Confirmar agendamento' }).count(), 0)
})
await passo('Agenda com o barbeiro, o serviço e o horário escolhidos', async () => {
  await page.getByRole('button', { name: '15:00' }).click()
  for (const [c, v] of [['Nome', 'Cliente Teste'], ['Telefone (WhatsApp)', '11999990000'], ['Endereço', 'Rua Um'], ['Bairro', 'Centro'], ['Cidade', 'Cidade']]) await page.getByLabel(c).fill(v)
  assert.match(await page.locator('.summary').innerText(), /Corte \+ Barba[\s\S]*André Souza[\s\S]*15:00/)
  await shot('4-confirmar')
  await page.getByRole('button', { name: 'Confirmar agendamento' }).click()
  await page.getByText(/com André Souza/).waitFor()
  const a = agendamentos.at(-1)
  assert.deepEqual([a.p_professional_id, a.p_service_id, a.p_starts_at.slice(11, 16)], ['p1', 's2', '15:00'])
})
await passo('Agendar no rodapé e tocar num serviço pedem primeiro o barbeiro', async () => {
  await link('Agendar').click(); await titulo('Escolha o barbeiro').waitFor()
  await link('Voltar para a barbearia').click()
  await page.getByRole('link', { name: /Corte \+ Barba/ }).click(); await titulo('Escolha o barbeiro').waitFor()
  await link('Ver horários de Bruno Lima').click()
  await page.getByRole('button', { name: '11:00' }).click()
  await page.locator('.selected', { hasText: 'Corte + Barba' }).waitFor()
  await page.getByRole('button', { name: 'Confirmar agendamento' }).waitFor()
})
await passo('Barbeiro sem horário hoje oferece o próximo', async () => {
  await link('Ver os outros barbeiros').click()
  await link('Ver horários de Caio Reis').click()
  await page.getByRole('button', { name: /Próximo horário/ }).waitFor()
})
await passo('Barbearia de um barbeiro só continua como antes', async () => {
  barbeiros = [{ ...equipe[0], photo_path: null, bio: null }]
  await page.goto(URL + '?um#/perfil'); await page.reload()
  await link('Agendar agora').waitFor()
  await titulo('Trabalhos').waitFor()
  assert.equal(await titulo('Equipe').count(), 0)
  await link('Agendar agora').click()
  await titulo('Agendar').waitFor()
  await page.getByRole('button', { name: /^Corte 30/ }).click()
  await page.locator('.day').first().click()
  await page.getByRole('button', { name: '09:00' }).click()
  await page.getByRole('button', { name: 'Confirmar agendamento' }).waitFor()
  assert.equal(hash(), '#/agendar')
})
await ctx.close()

// Barbeiro da equipe, no app Pro: põe a própria foto e o próprio texto.
const pro = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', locale: 'pt-BR' })
const gravado = []
await pro.route('**/*.supabase.co/**', async (route) => {
  const req = route.request(), u = new globalThis.URL(req.url()), alvo = u.pathname.split('/').pop()
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
  const json = (b) => route.fulfill({ status: 200, headers, json: b })
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
  if (u.pathname.includes('/object/public/')) return route.fulfill({ status: 200, headers, contentType: 'image/svg+xml', body: pessoa('#3d5a80') })
  if (u.pathname.includes('/storage/')) { gravado.push([req.method(), u.pathname.split('/object/')[1] ?? '']); return json(req.method() === 'DELETE' ? [] : { Key: 'x', Id: 'x' }) }
  if (alvo.startsWith('set_professional_')) { gravado.push([alvo, req.postDataJSON()]); return json(null) }
  if (alvo === 'user') return json(user)
  if (alvo === 'organization_members') return json([{ organization_id: 'o1', role: 'barber' }])
  if (alvo === 'get_my_product_v1') return json({ product: 'barber', is_bls_staff: false })
  if (alvo === 'get_my_organizations_v2') return json([{ organization_id: 'o1', name: 'Barbearia Modelo', slug: 'modelo', organization_type: 'barbershop', account_kind: 'owner_team', role: 'barber', professional_id: 'p1', approval_status: 'approved', listed: true, status: 'active', permissions: {} }])
  if (alvo === 'am_i_bls_admin') return json(false)
  if (alvo === 'professionals') return json(req.headers().accept?.includes('object') ? { display_name: 'André Souza', photo_path: null, bio: null } : [{ display_name: 'André Souza', photo_path: null, bio: null }])
  return json([])
})
await pro.addInitScript((v) => localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', v), JSON.stringify(sessao))
const p = await pro.newPage()
p.setDefaultTimeout(8000)
p.on('pageerror', (e) => { console.log('ERRO', e.message); process.exitCode = 1 })
await passo('Barbeiro da equipe salva a própria foto e o próprio texto', async () => {
  await p.goto(URL + 'barbearia/#/trabalhos')
  await p.getByText('Foto e apresentação').waitFor()
  await p.getByLabel('Enviar foto').setInputFiles({ name: 'eu.png', mimeType: 'image/png', buffer: PNG })
  await p.getByText('Foto salva.').waitFor()
  const caminho = gravado.find(([a]) => a === 'set_professional_photo_v1')[1]
  assert.equal(caminho.p_professional_id, 'p1'); assert.match(caminho.p_photo_path, /^o1\/p1\/perfil-.+\.jpg$/)
  await p.getByLabel('Sobre André Souza').fill('Barbeiro há 12 anos.')
  await p.getByRole('button', { name: 'Salvar texto' }).click()
  await p.getByText('Texto salvo.').waitFor()
  assert.equal(gravado.at(-1)[1].p_bio, 'Barbeiro há 12 anos.')
  if (shots) await p.screenshot({ path: `${shots}/5-barbeiro-edita.png` })
})
await browser.close()
