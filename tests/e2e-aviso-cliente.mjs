// Aviso no app do cliente quando a barbearia confirma, recusa ou cancela. Supabase e tempo real simulados: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-aviso-cliente.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const URL_APP = process.env.APP_URL ?? 'http://localhost:5179/'
const shots = process.env.SHOTS
const user = { id: '11111111-0000-4000-8000-000000000003', email: 'cliente@bls.local', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const exp = Math.floor(Date.now() / 1000) + 36000
const sessao = { access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: exp, user }
const reserva = (id, h, servico) => ({ appointment_id: id, organization_name: 'Barbearia Modelo', professional_name: 'André Souza', service_name: servico, starts_at: new Date(Date.now() + h * 36e5).toISOString(), duration_minutes: 30, booking_status: 'pending', address: 'Rua Um, 10' })
const banco = { reservas: [reserva('a1', 48, 'Corte'), reserva('a2', 72, 'Barba')], avisos: [], semTabela: false }
const canais = []
const responder = (id, status) => {
  banco.reservas = banco.reservas.map((r) => (r.appointment_id === id ? { ...r, booking_status: status } : r))
  banco.avisos = [{ appointment_id: id, status, read_at: null }, ...banco.avisos.filter((a) => a.appointment_id !== id)]
  canais.at(-1)?.mudou()
}
const browser = await chromium.launch(), erros = []
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
await ctx.routeWebSocket(/realtime\/v1/, (ws) => ws.onMessage((m) => {
  const lido = JSON.parse(m), lista = Array.isArray(lido)
  const [join_ref, ref, topic, event, payload] = lista ? lido : [lido.join_ref, lido.ref, lido.topic, lido.event, lido.payload]
  const envia = (e, p, r = null) => ws.send(JSON.stringify(lista ? [join_ref, r, topic, e, p] : { join_ref, ref: r, topic, event: e, payload: p }))
  if (event !== 'phx_join') return envia('phx_reply', { status: 'ok', response: {} }, ref)
  const pedidos = payload.config.postgres_changes.map((c, i) => ({ id: i + 1, ...c }))
  canais.push({ pedidos, mudou: () => envia('postgres_changes', { ids: [1], data: { type: 'UPDATE', schema: 'public', table: pedidos[0].table, commit_timestamp: new Date().toISOString(), columns: [], record: {}, errors: null } }) })
  envia('phx_reply', { status: 'ok', response: { postgres_changes: pedidos } }, ref)
  envia('system', { status: 'ok', extension: 'postgres_changes', message: 'ok', channel: topic })
}))
await ctx.route(/supabase\.co/, (route) => {
  const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop()
  const responde = (json, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, json })
  if (r.method() === 'OPTIONS') return responde({})
  if (alvo === 'user') return responde(user)
  if (alvo === 'get_my_product_v1') return responde({ product: null, is_bls_staff: false })
  if (alvo === 'get_my_booking_history_v1') return responde(banco.reservas)
  if (alvo === 'client_booking_notices') {
    if (banco.semTabela) return responde({ code: 'PGRST205', message: 'Could not find the table' }, 404)
    if (r.method() === 'PATCH') { const id = u.searchParams.get('appointment_id').slice(3); banco.avisos.find((a) => a.appointment_id === id).read_at = r.postDataJSON().read_at; return responde([]) }
    return responde(banco.avisos.filter((a) => !a.read_at))
  }
  return responde([])
})
await ctx.addInitScript((v) => location.protocol.startsWith('http') && localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', v), JSON.stringify(sessao))
const page = await ctx.newPage()
page.setDefaultTimeout(8000)
page.on('pageerror', (e) => erros.push(e.message))
const aviso = page.locator('.aviso-cliente')
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 5).join(' | ')); process.exitCode = 1 } }
const foto = async (n) => { if (shots) { await page.waitForTimeout(200); await page.screenshot({ path: `${shots}/${n}.png` }) } }

await passo('Sem resposta da barbearia, nada aparece; o canal é só da própria conta', async () => {
  await page.goto(URL_APP + '#/conta')
  await page.getByText('Corte', { exact: true }).waitFor()
  for (let i = 0; i < 80 && !canais.length; i++) await page.waitForTimeout(100)
  assert.equal(canais.at(-1).pedidos[0].filter, 'user_id=eq.' + user.id)
  assert.equal(await aviso.count(), 0)
})
await passo('Confirmado: aviso aparece ao vivo e Meus horários muda junto', async () => {
  responder('a1', 'approved')
  await aviso.getByText('Seu horário foi confirmado!').waitFor()
  assert.match(await aviso.innerText(), /Corte[\s\S]*André Souza · Barbearia Modelo/)
  await page.locator('.badge.approved').waitFor()
  await foto('c1-confirmado')
})
await passo('Fechar marca como lido e não volta ao reabrir o app', async () => {
  await aviso.getByRole('button', { name: 'Fechar aviso' }).click()
  await aviso.waitFor({ state: 'detached' })
  await page.reload(); await page.getByText('Corte', { exact: true }).waitFor(); await page.waitForTimeout(600)
  assert.equal(await aviso.count(), 0)
})
await passo('Respondido com o app fechado: aparece quando o cliente abre', async () => {
  await page.goto('about:blank'); canais.length = 0
  responder('a2', 'rejected')
  await page.goto(URL_APP)
  await aviso.getByText('Seu pedido de horário não foi aceito').waitFor()
  await foto('c2-recusado')
  await aviso.getByRole('link', { name: 'Escolher outro horário' }).click()
  await aviso.waitFor({ state: 'detached' })
  assert.ok(page.url().includes('#/agendar'))
})
await passo('Cancelado depois de confirmado: avisa de novo', async () => {
  for (let i = 0; i < 80 && !canais.length; i++) await page.waitForTimeout(100)
  responder('a1', 'cancelled')
  await aviso.getByText('Seu horário foi cancelado').waitFor()
})
await passo('Sem a tabela no banco, o app segue igual', async () => {
  banco.semTabela = true
  await page.goto('about:blank'); await page.goto(URL_APP + '#/conta')
  await page.getByText('Corte', { exact: true }).waitFor(); await page.waitForTimeout(500)
  assert.equal(await aviso.count(), 0)
})
assert.deepEqual(erros, [])
await browser.close()
