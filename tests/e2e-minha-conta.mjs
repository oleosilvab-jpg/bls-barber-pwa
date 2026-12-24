// Minha conta no app do cliente e o agendamento preenchido com ela. Supabase simulado: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-minha-conta.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const user = { id: '11111111-0000-4000-8000-000000000003', email: 'entrada@exemplo.com', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: { full_name: 'Pedro' }, created_at: '2026-01-01T00:00:00Z' }
const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + 86400000))
const servico = { id: 's1', name: 'Corte', price: 100, duration_minutes: 30 }
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
let conta = { name: 'Pedro Almeida', phone: '11988887777', contact_email: user.email, address: 'Rua das Flores', number: '120', neighborhood: 'Centro', city: 'Osasco', photo_path: null }
// Dossiê de visagismo: só aparece com o código da barbearia
const vis = { pending: false, dossiers: [] }
const dossie = { id: 'v1', shop: 'Barbearia Teste', client_name: 'Pedro Almeida', attended_on: '2026-12-20', professional_name: 'Profissional', diagnosis: { servico: 'Cabelo', rosto: 'Oval' }, project: { corte_tipo: ['Social'], retorno: '15 dias' }, photos: { antes1: 'o/a.jpg', resultado: 'o/r.jpg' } }
let falhar = false, enviado = null
const removidos = [], erros = []

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
await ctx.route(/supabase\.co/, (route) => {
  const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop()
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
  const json = (b, status = 200) => route.fulfill({ status, headers, json: b })
  if (r.method() === 'OPTIONS') return json({})
  if (u.pathname.includes('/storage/')) {
    if (r.method() === 'POST') return json({ Key: 'x', path: 'x' })
    if (r.method() === 'DELETE') { removidos.push(...r.postDataJSON().prefixes); return json([]) }
    return route.fulfill({ headers, contentType: 'image/png', body: png })
  }
  const b = r.method() === 'POST' ? r.postDataJSON() : null
  if (alvo === 'user') return json(user)
  if (alvo === 'get_my_product_v1') return json({ product: null, is_bls_staff: false })
  if (alvo === 'get_my_account_v1') return json(conta)
  if (alvo === 'save_my_account_v1') {
    if (falhar) return json({ code: 'P0001', message: 'Confira o e-mail.' }, 400)
    conta = { ...conta, name: b.p_name, phone: b.p_phone, contact_email: b.p_contact_email, address: b.p_address, number: b.p_number, neighborhood: b.p_neighborhood, city: b.p_city }
    return json(conta)
  }
  if (alvo === 'list_my_visagismos_v1') return json(vis)
  if (alvo === 'redeem_visagismo_code_v1') { const ok = b.p_code.replace(/\D/g, '') === '482913'; if (ok) { vis.pending = false; vis.dossiers = [dossie] } return json(ok) }
  if (alvo === 'set_my_photo_v1') { conta = { ...conta, photo_path: b.p_photo_path }; return json(null) }
  if (alvo === 'get_public_booking_catalog') return json({ organization: { name: 'Teste', slug: 't', organization_type: 'solo' }, professionals: [{ id: 'p1', display_name: 'Profissional', professional_type: 'barber' }], services: [servico] })
  if (alvo === 'get_booking_notice_v1') return json(0)
  if (alvo === 'get_public_available_slots') return json({ slots: [{ starts_at: `${dia}T10:00:00-03:00`, ends_at: `${dia}T10:30:00-03:00`, local_time: '10:00' }] })
  if (alvo === 'get_area_price_v1') return json(null)
  if (alvo === 'submit_authenticated_booking_request_v2') { enviado = b; return json([{ appointment_id: 'x', booking_status: 'pending' }]) }
  return json([])
})
await ctx.addInitScript(([s, id]) => {
  localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', s)
  // Último envio salvo no aparelho, mais antigo que a conta.
  localStorage.setItem('bls.form.' + id, JSON.stringify({ name: 'Pedro', phone: '(11) 90000-0000', email: 'velho@exemplo.com', address: 'Rua Velha', number: '9', neighborhood: 'Velho', city: 'Antiga', notes: '' }))
}, [JSON.stringify({ access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: Math.floor(Date.now() / 1000) + 36000, user }), user.id])
const page = await ctx.newPage()
page.setDefaultTimeout(8000)
page.on('pageerror', (e) => erros.push(e.message))
page.on('dialog', (d) => d.accept())
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1 } }
const campo = (n) => page.getByLabel(n, { exact: true })

await passo('Minha conta e Meus horários abrem telas diferentes', async () => {
  await page.goto(BASE + '/#/conta')
  await page.getByRole('heading', { name: 'Meus horários' }).waitFor()
  await page.getByRole('link', { name: 'Minha conta' }).click()
  await page.getByRole('heading', { name: 'Minha conta' }).waitFor()
  assert.equal(await campo('Telefone (WhatsApp)').inputValue(), '(11) 98888-7777')
  await page.getByText('Você entra no app com entrada@exemplo.com').waitFor()
})
await passo('Visagismo: quem não fez não vê nada; quem fez abre o dossiê com o código', async () => {
  assert.equal(await page.getByText('Meu projeto de visagismo').count(), 0)
  vis.pending = true
  await page.reload()
  await page.getByRole('heading', { name: 'Meu projeto de visagismo' }).waitFor()
  await campo('Código do dossiê').fill('111111')
  await page.getByRole('button', { name: 'Abrir meu dossiê' }).click()
  await page.getByText(/Código não confere/).waitFor()
  await campo('Código do dossiê').fill('482 913')
  await page.getByRole('button', { name: 'Abrir meu dossiê' }).click()
  await page.getByText('20/12/2026. Voltar em 15 dias.').waitFor()
  assert.equal(await campo('Código do dossiê').count(), 0)
  await page.getByRole('button', { name: 'Ver dossiê' }).click()
  await page.getByText('Social', { exact: true }).waitFor()
  if (process.env.SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: process.env.SHOTS + '/conta-dossie.png', fullPage: true }) }
  await page.getByRole('button', { name: 'Fechar dossiê' }).click()
})
await passo('Edita e salva; telefone sem DDD e erro do servidor aparecem', async () => {
  await campo('Telefone (WhatsApp)').fill('9999')
  await page.getByRole('button', { name: 'Salvar' }).click()
  await page.getByText('Informe um telefone com DDD.').waitFor()
  await campo('Telefone (WhatsApp)').fill('11977776666')
  await campo('E-mail').fill('novo@exemplo.com')
  await campo('Rua').fill('Rua Nova')
  await campo('Número').fill('')
  await campo('Bairro ou região').fill('Bela Vista')
  falhar = true
  await page.getByRole('button', { name: 'Salvar' }).click()
  await page.getByText('Confira o e-mail.').waitFor()
  assert.equal(await campo('Rua').inputValue(), 'Rua Nova')
  falhar = false
  await page.getByRole('button', { name: 'Salvar' }).click()
  await page.getByText('Seus dados foram salvos.').waitFor()
  assert.equal(conta.phone, '11977776666')
})
await passo('Coloca, troca e tira a foto sem deixar arquivo antigo', async () => {
  const foto = { name: 'eu.png', mimeType: 'image/png', buffer: png }
  await page.locator('input[type=file]').setInputFiles(foto)
  await page.locator('.avatar img').waitFor()
  const primeira = conta.photo_path
  assert.match(primeira, new RegExp(`^${user.id}/[0-9a-f-]{36}\\.jpg$`))
  await page.locator('input[type=file]').setInputFiles(foto)
  for (let i = 0; i < 40 && !removidos.length; i++) await page.waitForTimeout(100)
  assert.deepEqual(removidos, [primeira])
  await page.getByRole('button', { name: 'Tirar' }).click()
  await page.getByText('Foto retirada.').waitFor()
  assert.equal(conta.photo_path, null)
  assert.equal(await page.locator('.avatar img').count(), 0)
})
await passo('O agendamento abre com os dados da conta, não com os antigos do aparelho', async () => {
  await page.goto(BASE + '/?x#/b/t')
  await page.getByRole('button', { name: /Corte/ }).click()
  await page.locator('.day').nth(1).click()
  await page.getByRole('button', { name: '10:00' }).click()
  await campo('Endereço').waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'Rua Nova'))
  assert.equal(await campo('Número').inputValue(), '')
  await campo('Bairro').fill('Outro Bairro')
  await page.getByRole('button', { name: 'Confirmar agendamento' }).click()
  await page.getByText('Solicitação enviada!').waitFor()
  assert.deepEqual([enviado.p_name, enviado.p_phone, enviado.p_email, enviado.p_address, enviado.p_number, enviado.p_neighborhood, enviado.p_city],
    ['Pedro Almeida', '11977776666', 'novo@exemplo.com', 'Rua Nova', null, 'Outro Bairro', 'Osasco'])
})
await passo('Sem erro de tela', async () => assert.deepEqual(erros, []))
await browser.close()
