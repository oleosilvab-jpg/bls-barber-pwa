// Dois turnos em Horários de atendimento, com o Supabase simulado: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-horarios.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const shots = process.env.SHOTS
const agora = new Date().toISOString()
let n = 0, falharInsert = false
let linhas = [1, 2, 3, 4, 5, 6].map((weekday) => ({ id: `h${weekday}`, weekday, start_time: '09:00:00', end_time: '18:00:00', active: true, professional_id: 'p1' }))
const doDia = (w) => linhas.filter((l) => l.weekday === w).map((l) => `${l.start_time.slice(0, 5)}-${l.end_time.slice(0, 5)}${l.active ? '' : ' off'}`).sort()

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', locale: 'pt-BR' })
const user = { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'teste@example.com', app_metadata: {}, user_metadata: {}, created_at: agora }
await ctx.route(/supabase\.co/, async (route) => {
  const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop(), m = r.method()
  const json = (b, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-range': '0-0/1' }, contentType: 'application/json', body: JSON.stringify(b) })
  if (m === 'OPTIONS') return json({})
  if (alvo === 'user') return json(user)
  if (alvo === 'organization_members') return json([{ organization_id: 'o1', role: 'owner' }])
  if (alvo === 'get_my_organizations_v2') return json([{ organization_id: 'o1', name: 'Barbearia Teste', slug: 't', organization_type: 'solo', account_kind: 'exclusive', role: 'owner', professional_id: 'p1', approval_status: 'approved', listed: true, status: 'active', barbers_manage_own_appointments: true }])
  if (alvo === 'am_i_bls_admin') return json(false)
  if (alvo === 'professionals') return json([{ id: 'p1', display_name: 'Profissional Teste' }])
  if (alvo === 'availability') {
    const id = u.searchParams.get('id'), w = u.searchParams.get('weekday')
    if (m === 'PATCH') { Object.assign(linhas.find((l) => 'eq.' + l.id === id), r.postDataJSON()); return json([]) }
    if (m === 'DELETE') { linhas = linhas.filter((l) => !id.includes(l.id)); return json([]) }
    if (m === 'POST') {
      if (falharInsert) { falharInsert = false; return json({ message: 'falha de teste' }, 400) }
      const l = { ...r.postDataJSON(), id: `novo${++n}` }; linhas.push(l); return json({ id: l.id }, 201)
    }
    return json(linhas.filter((l) => !w || (`eq.${l.weekday}` === w && l.active)))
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
const shot = async (nome) => {
  if (!shots) return
  await page.setViewportSize({ width: 390, height: 1500 }); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(200)
  await page.screenshot({ path: `${shots}/${nome}.png` }); await page.setViewportSize({ width: 390, height: 844 })
}
const campo = (nome) => page.getByLabel(nome, { exact: true })
const salvar = () => page.getByRole('button', { name: 'Salvar horários' }).click()
const abrir = async () => { await page.goto(BASE + '/exclusive/#/painel/conta/horarios'); await page.reload(); await campo('Terça: início').or(campo('Terça, 1º turno: início')).waitFor() }

await passo('Adicionar o 2º turno sugere almoço e grava duas linhas; os outros dias não mudam', async () => {
  await abrir()
  await campo('Adicionar 2º turno em Segunda').click()
  await page.getByText('Intervalo das 12:00 às 13:00').waitFor()
  await campo('Segunda, 2º turno: início').fill('13:30')
  assert.ok(await page.locator('.hours').evaluateAll((cs) => cs.every((c) => c.scrollWidth <= c.clientWidth)), 'os campos cabem no cartão')
  await shot('horarios-dois-turnos')
  await salvar()
  await page.getByText('Horários salvos.').waitFor()
  assert.deepEqual(doDia(1), ['09:00-12:00', '13:30-18:00'])
  assert.deepEqual(doDia(2), ['09:00-18:00'])
  assert.deepEqual(doDia(0), [])
})
await passo('Salvar de novo não duplica, e ao reabrir os dois turnos aparecem', async () => {
  await salvar()
  await page.getByText('Horários salvos.').waitFor()
  assert.equal(linhas.length, 7)
  await abrir()
  assert.equal(await campo('Segunda, 1º turno: fim').inputValue(), '12:00')
  assert.equal(await campo('Segunda, 2º turno: início').inputValue(), '13:30')
})
await passo('Turnos que se sobrepõem são recusados sem gravar', async () => {
  await campo('Segunda, 2º turno: início').fill('11:00')
  await salvar()
  await page.getByText('Segunda: o 2º turno precisa começar depois do fim do 1º.').waitFor()
  assert.deepEqual(doDia(1), ['09:00-12:00', '13:30-18:00'])
  await campo('Segunda, 2º turno: início').fill('13:30')
})
await passo('Falha no meio do salvamento avisa, e tentar de novo não duplica', async () => {
  await campo('Adicionar 2º turno em Terça').click()
  await campo('Adicionar 2º turno em Quarta').click()
  falharInsert = true
  await salvar()
  await page.locator('.alert').waitFor()
  await salvar()
  await page.getByText('Horários salvos.').waitFor()
  assert.deepEqual([doDia(2), doDia(3)], [['09:00-12:00', '13:00-18:00'], ['09:00-12:00', '13:00-18:00']])
})
await passo('Fechar e reabrir o dia mantém os dois turnos', async () => {
  const seg = page.getByRole('checkbox', { name: 'Segunda' })
  await seg.uncheck(); await salvar(); await page.getByText('Horários salvos.').waitFor()
  assert.deepEqual(doDia(1), ['09:00-12:00 off', '13:30-18:00 off'])
  await abrir()
  await seg.check()
  assert.equal(await campo('Segunda, 2º turno: início').inputValue(), '13:30')
  await salvar(); await page.getByText('Horários salvos.').waitFor()
})
await passo('Remover o 2º turno volta ao turno único', async () => {
  await campo('Remover 2º turno de Terça').click()
  await campo('Terça: fim').fill('18:00')
  await salvar(); await page.getByText('Horários salvos.').waitFor()
  assert.deepEqual(doDia(2), ['09:00-18:00'])
})
await passo('Agenda do dia marca o intervalo entre os turnos', async () => {
  linhas = [0, 1, 2, 3, 4, 5, 6].flatMap((weekday) => [['09:00:00', '12:00:00'], ['13:30:00', '18:00:00']].map(([start_time, end_time]) => ({ id: `z${++n}`, weekday, start_time, end_time, active: true, professional_id: 'p1' })))
  await page.goto(BASE + '/exclusive/#/painel'); await page.reload()
  await page.getByRole('button', { name: 'Próximo dia' }).click()
  await page.locator('.slot-row.out').first().waitFor()
  const marcadas = await page.locator('.slot-row').evaluateAll((ls) => ls.filter((l) => getComputedStyle(l, '::after').content === '"Intervalo"').map((l) => l.innerText.trim().slice(0, 5)))
  assert.deepEqual(marcadas, ['12:00', '12:30', '13:00'])
  await shot('agenda-intervalo')
})

assert.deepEqual(erros, [])
await browser.close()
