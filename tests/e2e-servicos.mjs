// Aba Serviços do app: tocar no serviço para editar nome, preço e duração, ou excluir. Supabase simulado: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-servicos.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const shots = process.env.SHOTS
const user = { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'teste@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const browser = await chromium.launch()
const falhas = []

for (const [app, kind] of [['exclusive', 'exclusive'], ['barbearia', 'pro']]) {
  const servicos = [
    { id: 's1', name: 'Barba', price: 40, duration_minutes: 30, active: true, deleted_at: null },
    { id: 's2', name: 'Corte masculino', price: 50, duration_minutes: 30, active: true, deleted_at: null },
    { id: 's3', name: 'Servico errado', price: 5, duration_minutes: 15, active: true, deleted_at: null },
  ]
  const pedidos = []
  let recusar = false
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' })
  await ctx.route(/supabase\.co/, async (route) => {
    const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop(), m = r.method()
    const json = (b) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-range': '0-0/1' }, contentType: 'application/json', body: JSON.stringify(b) })
    if (m === 'OPTIONS') return json({})
    if (alvo === 'user') return json(user)
    if (alvo === 'organization_members') return json([{ organization_id: 'o1', role: 'owner' }])
    if (alvo === 'get_my_organizations_v2') return json([{ organization_id: 'o1', name: 'Barbearia Teste', slug: 't', organization_type: 'barbershop', account_kind: kind, role: 'owner', professional_id: 'p1', approval_status: 'approved', listed: true, status: 'active', barbers_manage_own_appointments: true }])
    if (alvo === 'am_i_bls_admin') return json(false)
    if (alvo === 'services') {
      pedidos.push([m, m === 'PATCH' ? r.postDataJSON() : null])
      if (m === 'PATCH') {
        if (recusar) return json([])
        const s = servicos.find((x) => x.id === u.searchParams.get('id').replace('eq.', ''))
        Object.assign(s, r.postDataJSON()); return json([s])
      }
      return json(servicos.filter((s) => u.searchParams.get('deleted_at') !== 'is.null' || !s.deleted_at))
    }
    return json(r.headers().accept?.includes('vnd.pgrst.object') ? null : [])
  })
  await ctx.addInitScript((s) => localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', s), JSON.stringify({
    access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 864000, expires_at: Math.floor(Date.now() / 1000) + 864000, user }))
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => falhas.push(e.message))
  let aceitar = true, pergunta = ''
  page.on('dialog', (d) => { pergunta = d.message(); return aceitar ? d.accept() : d.dismiss() })
  const passo = async (nome, f) => { try { await f(); console.log('ok  ', app, nome) } catch (e) { falhas.push(nome); console.log('FALHOU', app, nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')) } }
  const item = (n) => page.locator('button.card', { hasText: n })
  const dlg = page.getByRole('dialog')
  const excluir = dlg.getByRole('button', { name: 'Excluir serviço' })

  await page.goto(`${BASE}/${app}/#/painel/servicos`)
  await passo('editar nome, preço e duração', async () => {
    await item('Corte masculino').click()
    await excluir.waitFor()
    if (shots) await page.screenshot({ path: `${shots}/servico-editar-excluir-${app}.png` })
    await dlg.getByLabel('Nome').fill('Corte')
    await dlg.getByLabel('Preço (R$)').fill('60')
    await dlg.getByLabel('Duração (min)').fill('45')
    await dlg.getByRole('button', { name: 'Salvar' }).click()
    await item('45 min').getByText('60,00').waitFor()
  })
  await passo('desistir da exclusão não muda nada', async () => {
    aceitar = false; pedidos.length = 0
    await item('Servico errado').click(); await excluir.click()
    assert.match(pergunta, /Servico errado/)
    assert.equal(pedidos.length, 0)
    aceitar = true
  })
  await passo('sem permissão, avisa e mantém o serviço', async () => {
    recusar = true
    await excluir.click()
    await dlg.getByText('Não foi possível excluir').waitFor()
    recusar = false
  })
  await passo('excluir tira da lista sem apagar o registro', async () => {
    await excluir.click()
    await dlg.waitFor({ state: 'detached' })
    await item('Servico errado').waitFor({ state: 'detached' })
    assert.equal(await page.locator('button.card').count(), 2)
    assert.ok(servicos[2].deleted_at); assert.equal(servicos[2].active, false)
  })
  await passo('serviço novo não mostra excluir', async () => {
    await page.getByRole('button', { name: '+ Novo serviço' }).click()
    await dlg.waitFor(); assert.equal(await excluir.count(), 0)
  })
  await ctx.close()
}
await browser.close()
if (falhas.length) { console.log(falhas); process.exitCode = 1 }
