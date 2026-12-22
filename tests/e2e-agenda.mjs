// Agenda do dia no app (duração, bloqueio e encaixe), com o Supabase simulado: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-agenda.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const shots = process.env.SHOTS
const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + 86400000))
const ts = (h, d = dia) => `${d}T${h}:00-03:00`
const ap = (id, h, min, status, nome, servico, notes = null) => ({ id, starts_at: ts(h), duration_minutes: min, status, address: '', notes, professional_id: 'p1',
  clients: { name: nome, phone: '11999990000' }, services: { name: servico, price: 50 } })
const db = {
  appts: [
    ap('a0', '09:00', 30, 'completed', 'Cliente Finalizado', 'Corte'),
    ap('a1', '09:45', 15, 'approved', 'Cliente Curto', 'Sobrancelha'),
    ap('a2', '10:00', 60, 'approved', 'Cliente Agendado', 'Corte + barba'),
    ap('a3', '11:00', 60, 'approved', 'Outro Cliente', 'Barba'),
    ap('a4', '11:15', 30, 'approved', 'Cliente Encaixe', 'Corte', 'Encaixe'),
  ],
  blocks: [{ id: 'b1', starts_at: ts('12:00'), ends_at: ts('14:00'), professional_id: null, reason: 'Almoço' }],
}

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' })
const user = { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'teste@example.com', app_metadata: {}, user_metadata: {}, created_at: ts('00:00') }
await ctx.route(/supabase\.co/, async (route) => {
  const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop(), m = r.method()
  const json = (b) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-range': '0-0/1' }, contentType: 'application/json', body: JSON.stringify(b) })
  if (m === 'OPTIONS') return json({})
  if (alvo === 'user') return json(user)
  if (alvo === 'organization_members') return json([{ organization_id: 'o1', role: 'owner' }])
  if (alvo === 'get_my_organizations_v2') return json([{ organization_id: 'o1', name: 'Barbearia Teste', slug: 't', organization_type: 'solo', account_kind: 'exclusive', role: 'owner', professional_id: 'p1', approval_status: 'approved', listed: true, status: 'active', barbers_manage_own_appointments: true }])
  if (alvo === 'am_i_bls_admin') return json(false)
  if (alvo === 'professionals') return json([{ id: 'p1', display_name: 'Profissional Teste' }])
  if (alvo === 'availability') return json([{ start_time: '09:00:00', end_time: '16:00:00' }])
  if (alvo === 'appointments') return json(db.appts)
  if (alvo === 'clients') return json([{ id: 'c1', name: 'Cliente no Bloqueio', phone: '11988880000' }])
  if (alvo === 'services') return json([{ id: 's1', name: 'Corte', price: 50, duration_minutes: 30 }])
  if (alvo === 'blocked_dates') {
    const id = u.searchParams.get('id')?.replace('eq.', '')
    if (m === 'DELETE') { db.blocks = db.blocks.filter((b) => b.id !== id); return json([{ id }]) }
    if (m === 'PATCH') { Object.assign(db.blocks.find((b) => b.id === id), r.postDataJSON()); return json([{ id }]) }
    return json(db.blocks)
  }
  if (alvo === 'create_manual_appointment_v2') {
    const b = r.postDataJSON(); assert.equal(b.p_fit_in, true)
    db.appts.push({ ...ap('novo', '00:00', 30, 'approved', 'Cliente no Bloqueio', 'Corte', 'Encaixe'), starts_at: b.p_starts_at }); return json({ ids: ['novo'] })
  }
  return json(r.headers().accept?.includes('vnd.pgrst.object') ? null : [])
})
await ctx.addInitScript((s) => localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', s), JSON.stringify({
  access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 864000, expires_at: Math.floor(Date.now() / 1000) + 864000, user }))
const page = await ctx.newPage()
page.setDefaultTimeout(8000)
const erros = []
page.on('pageerror', (e) => erros.push(e.message))
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1 } }
const shot = async (n) => {
  if (!shots) return
  await page.setViewportSize({ width: 390, height: 1420 }); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(150)
  await page.screenshot({ path: `${shots}/${n}.png` }); await page.setViewportSize({ width: 390, height: 844 })
}
const caixa = (l) => l.boundingBox()
const linha = (h) => page.locator('.slot-row', { has: page.locator('.slot-time', { hasText: h }) })
const appt = (n) => page.locator('.slot-appt', { hasText: n })
const dlg = () => page.getByRole('dialog')
const perto = (a, b, tol = 3) => assert.ok(Math.abs(a - b) <= tol, `${a} deveria ser perto de ${b}`)

await page.goto(BASE + '/exclusive/#/painel')
await page.getByRole('button', { name: 'Próximo dia' }).click()

await passo('Agendamento preenche do início ao horário final', async () => {
  const a = await caixa(appt('Cliente Agendado')), i = await caixa(linha('10:00')), f = await caixa(linha('11:00'))
  perto(a.y, i.y); perto(a.y + a.height, f.y)
  const c = await caixa(appt('Cliente Curto'))
  perto(c.y + c.height, i.y)
  assert.equal(await page.getByText('em atendimento').count(), 0)
})

await passo('Encaixe dentro de outro atendimento fica ao lado, sem cobrir', async () => {
  const a = await caixa(appt('Outro Cliente')), e = await caixa(appt('Cliente Encaixe'))
  assert.ok(a.x + a.width <= e.x + 1)
})

await passo('Bloqueio é um campo só, do início ao fim', async () => {
  assert.equal(await page.locator('.slot-block').count(), 1)
  const b = await caixa(page.locator('.slot-block')), i = await caixa(linha('12:00')), f = await caixa(linha('14:00'))
  perto(b.y, i.y); perto(b.y + b.height, f.y)
  await shot('agenda-1-bloqueio')
})

await passo('Toque no meio do bloqueio: encaixe no horário tocado, e o bloqueio continua', async () => {
  await page.locator('.slot-block').click({ position: { x: 150, y: 64 + 20 } })
  await dlg().getByRole('button', { name: 'Desbloquear' }).waitFor()
  await dlg().getByRole('button', { name: 'Editar bloqueio' }).waitFor()
  await page.waitForTimeout(200)
  if (shots) await page.screenshot({ path: `${shots}/agenda-2-opcoes.png` })
  await dlg().getByRole('button', { name: 'Encaixe às 12:30' }).click()
  await dlg().getByPlaceholder('Buscar cliente').fill('bloq')
  await dlg().getByRole('button', { name: /Cliente no Bloqueio/ }).click()
  await dlg().getByRole('button', { name: 'Confirmar encaixe' }).click()
  await appt('Cliente no Bloqueio').waitFor()
  assert.equal(await page.locator('.slot-block').count(), 1)
  const e = await caixa(appt('Cliente no Bloqueio')), i = await caixa(linha('12:30'))
  perto(e.y, i.y)
  await shot('agenda-3-encaixe-no-bloqueio')
})

await passo('Toque na hora ao lado do bloqueio também abre o bloqueio', async () => {
  await linha('13:30').locator('.slot-time').click()
  await dlg().getByRole('button', { name: 'Encaixe às 13:30' }).waitFor()
})

await passo('Editar o bloqueio muda início e fim; fim antes do início é recusado', async () => {
  await dlg().getByRole('button', { name: 'Editar bloqueio' }).click()
  await dlg().getByLabel('Hora de início').fill('12:30')
  await dlg().getByLabel('Hora do fim').fill('12:00')
  await dlg().getByRole('button', { name: 'Salvar' }).click()
  await dlg().getByText('O fim precisa ser depois do início.').waitFor()
  await dlg().getByLabel('Hora do fim').fill('15:00')
  await page.waitForTimeout(200)
  if (shots) await page.screenshot({ path: `${shots}/agenda-4-editar.png` })
  await dlg().getByRole('button', { name: 'Salvar' }).click()
  await dlg().waitFor({ state: 'detached' })
  await page.getByText('12:30 às 15:00').waitFor()
  assert.equal(new Date(db.blocks[0].ends_at).getTime(), new Date(ts('15:00')).getTime())
  const b = await caixa(page.locator('.slot-block')), f = await caixa(linha('15:00'))
  perto(b.y + b.height, f.y)
})

await passo('Desbloquear tira o bloqueio e mantém o encaixe', async () => {
  await page.locator('.slot-block').click({ position: { x: 20, y: 150 } })
  await dlg().getByRole('button', { name: 'Desbloquear' }).click()
  await page.locator('.slot-block').waitFor({ state: 'detached' })
  await appt('Cliente no Bloqueio').waitFor()
})

await passo('Linha livre continua abrindo o agendamento', async () => {
  await linha('14:00').click()
  await dlg().getByText('Novo agendamento').waitFor()
  await dlg().getByRole('button', { name: 'Fechar' }).click()
})

assert.deepEqual(erros, [])
await browser.close()
