// Videoaulas: cadastro no ADM e biblioteca na aba Gestão. Supabase e YouTube simulados: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-videoaulas.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const shots = process.env.SHOTS
const ORG = '11111111-1111-4111-8111-111111111111'
const user = { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'teste@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const browser = await chromium.launch()
const falhas = []
const aulas = [{ id: 'v0', title: 'Como abrir uma comanda', description: 'Do agendamento ao pagamento.', category: 'app', youtube_id: 'aaaaaaaaaaa', position: 1, published: true }]
let vencida = false, papel = 'owner'

async function abrir(app, admin, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block' })
  await ctx.route(/ytimg\.com/, (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#2a2416"/><path d="M6.5 3v3l3-1.5z" fill="#d4af37"/></svg>' }))
  await ctx.route(/youtube-nocookie\.com/, (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<body style="background:#000;color:#d4af37;display:grid;place-items:center;height:90vh;font:20px sans-serif">vídeo fictício</body>' }))
  await ctx.route(/supabase\.co/, async (route) => {
    const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop(), m = r.method()
    const json = (b, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-range': '0-0/1' }, contentType: 'application/json', body: JSON.stringify(b) })
    if (m === 'OPTIONS') return json({})
    if (alvo === 'user') return json(user)
    if (alvo === 'am_i_bls_admin') return json(admin)
    if (alvo === 'organization_members') return json(admin ? [] : [{ organization_id: ORG, role: papel }])
    if (alvo === 'get_my_organizations_v2') return json(admin ? [] : [{ organization_id: ORG, name: 'Barbearia Teste', slug: 't', organization_type: 'barbershop', account_kind: app === 'exclusive' ? 'exclusive' : 'pro', role: papel, professional_id: 'p1', approval_status: 'approved', listed: true, status: 'active', barbers_manage_own_appointments: true }])
    if (alvo === 'list_video_lessons_v1') {
      assert.equal(r.postDataJSON().p_organization_id, ORG)
      return vencida ? json({ code: '42501', message: 'As videoaulas são só para assinantes. Renove a mensalidade para assistir.' }, 403) : json(aulas.filter((a) => a.published))
    }
    if (alvo === 'video_lessons') {
      const i = aulas.findIndex((a) => 'eq.' + a.id === u.searchParams.get('id'))
      if (m === 'GET') return json(aulas)
      if (m === 'DELETE') return json(aulas.splice(i, 1))
      const b = r.postDataJSON()
      if (aulas.some((a, k) => a.youtube_id === b.youtube_id && k !== i)) return json({ code: '23505', message: 'duplicate key' }, 409)
      if (m === 'POST') { aulas.push({ id: 'v' + Math.random(), ...b }); return json([aulas.at(-1)], 201) }
      Object.assign(aulas[i], b); return json([aulas[i]])
    }
    return json(r.headers().accept?.includes('vnd.pgrst.object') ? null : [])
  })
  await ctx.addInitScript((s) => localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', s), JSON.stringify({ access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 864000, expires_at: Math.floor(Date.now() / 1000) + 864000, user }))
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => falhas.push(e.message))
  page.on('dialog', (d) => d.accept())
  return { ctx, page }
}
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { falhas.push(nome); console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')) } }
const cel = { width: 390, height: 844 }

const adm = await abrir('adm', true, cel)
await adm.page.goto(`${BASE}/adm/#/bls/gestao/videoaulas`)
const dlg = adm.page.getByRole('dialog')
const nova = async (link, titulo, categoria, publicada = true) => {
  await adm.page.getByRole('button', { name: '+ Nova aula' }).click()
  await dlg.getByLabel('Link do YouTube').fill(link)
  await dlg.getByLabel('Título').fill(titulo)
  await dlg.getByLabel('Categoria').selectOption({ label: categoria })
  if (!publicada) await dlg.getByLabel('Publicada para os assinantes').uncheck()
  await dlg.getByRole('button', { name: 'Salvar' }).click()
}
await passo('ADM: recusa link que não é do YouTube', async () => {
  await nova('https://vimeo.com/123', 'Degradê', 'Técnicas de corte')
  await dlg.getByText('Cole o link de um vídeo do YouTube.').waitFor()
  assert.equal(aulas.length, 1)
})
await passo('ADM: avisa vídeo repetido', async () => {
  await dlg.getByLabel('Link do YouTube').fill('https://youtu.be/aaaaaaaaaaa')
  await dlg.getByRole('button', { name: 'Salvar' }).click()
  await dlg.getByText('já está cadastrado').waitFor()
})
await passo('ADM: cadastra com prévia do vídeo', async () => {
  await dlg.getByLabel('Link do YouTube').fill('https://www.youtube.com/watch?v=bbbbbbbbbbb&t=3')
  await adm.page.frameLocator('iframe').getByText('vídeo fictício').waitFor()
  if (shots) await adm.page.screenshot({ path: `${shots}/adm-nova-aula.png` })
  await dlg.getByRole('button', { name: 'Salvar' }).click()
  await dlg.waitFor({ state: 'detached' })
  assert.equal(aulas[1].youtube_id, 'bbbbbbbbbbb'); assert.equal(aulas[1].position, 2)
  await nova('https://youtu.be/ccccccccccc', 'Preço do pacote', 'Vendas e marketing', false)
  await dlg.waitFor({ state: 'detached' })
  await adm.page.getByText('Rascunho').waitFor()
  if (shots) await adm.page.screenshot({ path: `${shots}/adm-videoaulas.png` })
})
await passo('ADM: edita e exclui', async () => {
  await adm.page.getByRole('button', { name: /Degradê/ }).click()
  await dlg.getByLabel('Título').fill('Degradê passo a passo')
  await dlg.getByRole('button', { name: 'Salvar' }).click()
  await adm.page.getByText('Degradê passo a passo').waitFor()
  await nova('https://youtu.be/ddddddddddd', 'Aula errada', 'Gestão')
  await adm.page.getByRole('button', { name: /Aula errada/ }).click()
  await dlg.getByRole('button', { name: 'Excluir aula' }).click()
  await dlg.waitFor({ state: 'detached' })
  assert.equal(aulas.length, 3)
})
await adm.ctx.close()

for (const [app, viewport] of [['barbearia', { width: 1200, height: 800 }], ['exclusive', cel]]) {
  await passo(`${app}: assinante vê só as publicadas, filtra e assiste`, async () => {
    const { ctx, page } = await abrir(app, false, viewport)
    await page.goto(`${BASE}/${app}/#/gestao`)
    if (viewport === cel) await page.getByRole('button', { name: 'Abrir menu' }).click()
    await page.getByRole('navigation').getByRole('button', { name: 'Videoaulas' }).click()
    await page.locator('.g-aula').first().waitFor()
    await page.waitForTimeout(400)
    if (shots) await page.screenshot({ path: `${shots}/gestao-videoaulas-${app}.png` })
    assert.equal(await page.locator('.g-aula').count(), 2)
    await page.getByRole('button', { name: 'Técnicas de corte' }).click()
    assert.equal(await page.locator('.g-aula').count(), 1)
    await page.locator('.g-aula').click()
    await page.frameLocator('dialog iframe').getByText('vídeo fictício').waitFor()
    if (shots) await page.screenshot({ path: `${shots}/gestao-aula-aberta-${app}.png` })
    await page.getByRole('button', { name: 'Fechar janela' }).click()
    assert.equal(await page.locator('iframe').count(), 0, 'o vídeo para ao fechar')
    await ctx.close()
  })
}
await passo('mensalidade vencida: o banco recusa e a tela explica', async () => {
  vencida = true
  const { ctx, page } = await abrir('barbearia', false, { width: 1200, height: 800 })
  await page.goto(`${BASE}/barbearia/#/gestao`)
  await page.getByRole('navigation').getByRole('button', { name: 'Videoaulas' }).click()
  await page.getByText('só para assinantes').waitFor()
  assert.equal(await page.locator('.g-aula').count(), 0)
  await ctx.close()
})
await browser.close()
assert.deepEqual(falhas, [])
