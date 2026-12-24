// Preço por região no Exclusive, com o Supabase simulado: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-regioes.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const shots = process.env.SHOTS
const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + 86400000))
const ts = (h) => `${dia}T${h}:00-03:00`
const area = (id, city, region, adjustment_type = null, adjustment_value = 0) => ({ id, city, region, adjustment_type, adjustment_value })
const servico = { id: 's1', name: 'Corte', price: 100, duration_minutes: 30, active: true, deleted_at: null }
const db = { areas: [area('r1', 'Itajaí', null), area('r2', 'Penha', null)], appts: [], total: 120 }
const cadastro = { id: 'c1', name: 'Cliente da Penha', phone: '47988880000', email: null, address: 'Rua A', number: '1', neighborhood: 'Centro', city: 'penha', notes: null, deleted_at: null, created_at: ts('00:00'), appointments: [] }
const pedidos = [], regioesMudadas = []
let aplicar = () => {}
let cliente = false // a mesma conta simulada: primeiro o profissional, depois o cliente

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' })
const user = { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'teste@example.com', app_metadata: {}, user_metadata: { full_name: 'Cliente Teste' }, created_at: ts('00:00') }
const ORG = { organization_id: 'o1', name: 'Exclusive Teste', slug: 't', organization_type: 'solo', account_kind: 'exclusive', role: 'owner', professional_id: 'p1', approval_status: 'approved', listed: true, status: 'active', barbers_manage_own_appointments: true }
await ctx.route(/supabase\.co/, async (route) => {
  const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop(), m = r.method()
  const json = (b) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-range': '0-0/1' }, contentType: 'application/json', body: JSON.stringify(b) })
  if (m === 'OPTIONS') return json({})
  if (alvo === 'user') return json(user)
  if (alvo === 'organization_members') return json(cliente ? [] : [{ organization_id: 'o1', role: 'owner' }])
  if (alvo === 'get_my_organizations_v2') return json(cliente ? [] : [ORG])
  if (alvo === 'am_i_bls_admin') return json(false)
  if (alvo === 'professionals') return json([{ id: 'p1', display_name: 'Profissional Teste', active: true }])
  if (alvo === 'availability') return json([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_time: '09:00:00', end_time: '18:00:00' })))
  if (alvo === 'services') return json([servico])
  if (alvo === 'clients') return json(r.headers().accept?.includes('vnd.pgrst.object') ? cadastro : [cadastro])
  if (alvo === 'update_client_v1') { const b = r.postDataJSON(); cadastro.city = b.p_city; cadastro.neighborhood = b.p_neighborhood; return json({ id: 'c1', repriced: 1 }) }
  if (alvo === 'appointments') return json(r.headers().accept?.includes('vnd.pgrst.object') || u.searchParams.has('id') ? (r.headers().accept?.includes('vnd.pgrst.object') ? db.appts[0] : db.appts.slice(0, 1)) : db.appts)
  if (alvo === 'set_appointment_area_v1') { regioesMudadas.push(r.postDataJSON()); aplicar(); return json(null) }
  if (alvo === 'organization_service_areas') {
    if (m === 'PATCH') { const id = u.searchParams.get('id').replace('eq.', ''); Object.assign(db.areas.find((a) => a.id === id), r.postDataJSON()); return json([{ id }]) }
    return json(db.areas)
  }
  if (alvo === 'create_manual_appointment_v3' || alvo === 'create_manual_appointment_v2') {
    const b = r.postDataJSON(); pedidos.push([alvo, b])
    db.appts.push({ id: 'n1', starts_at: b.p_starts_at, duration_minutes: 30, status: 'approved', address: 'Rua A, 1', notes: null, client_id: 'c1', service_id: 's1', professional_id: 'p1',
      items: [{ service_id: 's1', name: 'Corte', type: 'Serviço', price: 120 }], area_adjustment: { area_id: 'r2', name: 'Penha', type: 'fixed', value: 20, amount: 20, price: 120, service_id: 's1' },
      clients: { name: 'Cliente da Penha', phone: '47988880000' }, services: { name: 'Corte', price: 100 } })
    return json({ ids: ['n1'] })
  }
  if (alvo === 'search_public_organizations_v2') return json([{ name: 'Exclusive Teste', slug: 't', organization_type: 'solo', account_kind: 'exclusive', city: 'Penha', region: null }])
  if (alvo === 'get_public_booking_catalog') return json({ organization: { name: 'Exclusive Teste', slug: 't', organization_type: 'solo' }, professionals: [{ id: 'p1', display_name: 'Profissional Teste', professional_type: 'barber' }], services: [servico] })
  if (alvo === 'get_booking_notice_v1') return json(0)
  if (alvo === 'get_public_available_slots') return json({ slots: [{ starts_at: ts('10:00'), ends_at: ts('10:30'), local_time: '10:00' }] })
  if (alvo === 'get_area_price_v1') {
    const b = r.postDataJSON(), ok = /penha/i.test(b.p_city)
    return json(ok ? { outside: false, area: 'Penha', base: 100, amount: db.total - 100, total: db.total } : { outside: true, area: null, base: 100, amount: 0, total: 100 })
  }
  if (alvo === 'submit_authenticated_booking_request_v2') { pedidos.push([alvo, r.postDataJSON()]); return json([{ appointment_id: 'x', booking_status: 'pending' }]) }
  return json(r.headers().accept?.includes('vnd.pgrst.object') ? null : [])
})
await ctx.addInitScript((s) => localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', s), JSON.stringify({
  access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 864000, expires_at: Math.floor(Date.now() / 1000) + 864000, user }))
const page = await ctx.newPage()
page.setDefaultTimeout(8000)
const erros = []
page.on('pageerror', (e) => erros.push(e.message))
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1; if (shots) await page.screenshot({ path: `${shots}/falha.png` }) } }
const shot = async (n) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/${n}.png` }) } }
const dlg = () => page.getByRole('dialog')

await passo('O profissional põe um acréscimo em R$ numa região', async () => {
  await page.goto(BASE + '/exclusive/#/painel/conta/regioes')
  await page.getByRole('button', { name: 'Ajustar preço de Penha' }).click()
  await dlg().getByLabel('Ajuste').selectOption('acrescimo')
  await dlg().getByLabel('Valor').fill('20')
  await dlg().getByText(/fica R\$\s120,00/).waitFor()
  await shot('1-ajuste')
  await dlg().getByRole('button', { name: 'Salvar' }).click()
  await page.getByText(/Acréscimo: \+ R\$\s20,00/).waitFor()
  assert.deepEqual([db.areas[1].adjustment_type, db.areas[1].adjustment_value], ['fixed', 20])
})
await passo('E um desconto em % em outra', async () => {
  await page.getByRole('button', { name: 'Ajustar preço de Itajaí' }).click()
  await dlg().getByLabel('Ajuste').selectOption('desconto')
  await dlg().getByLabel('Em').selectOption('percent')
  await dlg().getByLabel('Valor').fill('10')
  await dlg().getByRole('button', { name: 'Salvar' }).click()
  await page.getByText('Desconto: − 10%').waitFor()
  assert.equal(db.areas[0].adjustment_value, -10)
  await shot('2-regioes')
})
await passo('No meio do agendamento: preencher a cidade do cliente atualiza o preço na hora', async () => {
  cadastro.city = null; cadastro.neighborhood = null
  await page.goto(BASE + '/exclusive/#/painel')
  await page.getByRole('button', { name: 'Próximo dia' }).click()
  await page.locator('.slot-row', { has: page.locator('.slot-time', { hasText: '14:00' }) }).click()
  await dlg().getByPlaceholder('Buscar cliente').fill('penha')
  await dlg().getByRole('button', { name: /Cliente da Penha/ }).click()
  await dlg().locator('p.note', { hasText: /30 min · R\$\s100,00/ }).waitFor()
  await dlg().getByText(/está sem cidade no cadastro/).waitFor()
  await shot('8-sem-cidade')
  await dlg().getByRole('button', { name: 'Preencher cidade' }).click()
  await page.getByLabel('Cidade', { exact: true }).fill('Penha')
  await page.getByRole('button', { name: 'Salvar', exact: true }).click()
  await dlg().locator('p.note', { hasText: /30 min · R\$\s120,00/ }).waitFor()
  assert.equal(await dlg().getByLabel('Cidade do atendimento').inputValue(), 'r2')
  assert.equal(await dlg().getByText(/está sem cidade/).count(), 0)
  assert.equal(cadastro.city, 'Penha')
  await shot('9-com-cidade')
})
await passo('Em Clientes, a mensagem diz que o horário em aberto foi atualizado', async () => {
  await page.goto(BASE + '/exclusive/#/painel/clientes')
  await page.getByRole('button', { name: 'Editar Cliente da Penha' }).click()
  await page.getByRole('button', { name: 'Salvar', exact: true }).click()
  await page.getByText('1 horário em aberto foi atualizado para o preço da cidade.').waitFor()
  await shot('10-clientes')
  cadastro.city = 'penha'; cadastro.neighborhood = 'Centro'
})
await passo('Na agenda, a região vem do cadastro do cliente e o valor muda', async () => {
  await page.goto(BASE + '/exclusive/#/painel')
  await page.getByRole('button', { name: 'Próximo dia' }).click()
  await page.locator('.slot-row', { has: page.locator('.slot-time', { hasText: '14:00' }) }).click()
  await dlg().getByPlaceholder('Buscar cliente').fill('penha')
  await dlg().getByRole('button', { name: /Cliente da Penha/ }).click()
  await dlg().getByText(/R\$\s120,00/).waitFor()
  assert.equal(await dlg().getByLabel('Cidade do atendimento').inputValue(), 'r2')
  await dlg().getByText(/R\$\s120,00/).scrollIntoViewIfNeeded()
  await shot('3-agendar')
  await dlg().getByRole('button', { name: 'Confirmar agendamento' }).click()
  await page.locator('.slot-appt', { hasText: 'Cliente da Penha' }).click()
  assert.equal(pedidos[0][0], 'create_manual_appointment_v3'); assert.equal(pedidos[0][1].p_area_id, 'r2')
  await dlg().getByText(/Cidade Penha: \+ R\$\s20,00 já no valor/).waitFor()
})
await passo('Cidade preenchida depois de marcar: o botão aplica o ajuste, o valor muda e o botão some', async () => {
  const comAjuste = { items: db.appts[0].items, area_adjustment: db.appts[0].area_adjustment }
  Object.assign(db.appts[0], { items: null, area_adjustment: null, clients: { name: 'Cliente da Penha', phone: '47988880000', neighborhood: null, city: 'penha' } })
  aplicar = () => Object.assign(db.appts[0], comAjuste)
  await page.reload()
  await page.getByRole('button', { name: 'Próximo dia' }).click()
  await page.locator('.slot-appt', { hasText: 'Cliente da Penha' }).click()
  await dlg().getByText(/R\$\s100,00/).first().waitFor()
  const aplicarAjuste = dlg().getByRole('button', { name: /^Aplicar/ })
  await aplicarAjuste.waitFor()
  assert.equal(await dlg().getByLabel('Cidade do atendimento').count(), 0)
  await shot('6-aplicar')
  await dlg().getByRole('button', { name: /Aplicar \+ R\$\s20,00/ }).click()
  await dlg().getByText(/Cidade Penha: \+ R\$\s20,00 já no valor/).waitFor()
  assert.deepEqual(regioesMudadas, [{ p_appointment_id: 'n1', p_area_id: 'r2' }])
  assert.equal(await aplicarAjuste.count(), 0)
  await shot('7-aplicado')
})
await passo('A comanda abre com o valor da região', async () => {
  await dlg().getByRole('button', { name: 'Abrir comanda' }).click()
  await dlg().getByLabel('Valor (R$)').waitFor()
  assert.equal(await dlg().getByLabel('Valor (R$)').inputValue(), '120')
  await dlg().getByText(/Cidade Penha/).waitFor()
  await shot('4-comanda')
})
await passo('O cliente vê o valor final, e uma mudança no meio do caminho é mostrada antes de enviar', async () => {
  pedidos.length = 0
  cliente = true
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.goto(BASE + '/#/b/t')
  await page.getByRole('button', { name: /Corte/ }).click()
  await page.locator('.day').nth(1).click()
  await page.getByRole('button', { name: '10:00' }).click()
  await page.getByLabel('Telefone (WhatsApp)').fill('47999990000')
  await page.getByLabel('Endereço').fill('Rua B')
  await page.getByLabel('Bairro').fill('Centro')
  await page.getByLabel('Cidade').fill('Curitiba')
  await page.getByText(/fora das cidades e bairros cadastrados/).waitFor()
  await page.getByLabel('Cidade', { exact: true }).fill('Penha')
  await page.locator('.summary').getByText(/^R\$\s120,00$/).waitFor()
  await page.locator('.summary').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await shot('5-cliente')
  db.total = 130
  await page.getByRole('button', { name: 'Confirmar agendamento' }).click()
  await page.getByText(/Na sua cidade o valor é R\$\s130,00/).waitFor()
  assert.equal(pedidos.length, 0)
  await page.getByRole('button', { name: 'Confirmar agendamento' }).click()
  await page.getByText('Solicitação enviada!').waitFor()
  assert.equal(pedidos.length, 1)
})
await passo('Sem erro de tela', async () => assert.deepEqual(erros, []))
await browser.close()
