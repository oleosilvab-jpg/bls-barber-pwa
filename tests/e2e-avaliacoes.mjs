// Avaliação do cliente depois da comanda, no navegador, com o Supabase simulado (dados fictícios). Rodar com o servidor no ar:
//   npx vite --port 5179 & node tests/e2e-avaliacoes.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const URL = process.env.APP_URL ?? 'http://localhost:5179/'
const shots = process.env.SHOTS
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' })
const page = await ctx.newPage()
page.setDefaultTimeout(8000)
const erros = []
page.on('pageerror', (e) => erros.push(e.message))

const ontem = new Date(Date.now() - 864e5).toISOString()
const visita = { appointment_ids: ['a1', 'a2'], organization_name: 'Barbearia Modelo', professional_name: 'Rafael Lima', service_name: 'Corte + Barba', starts_at: ontem, rating: null, comment: null }
let minhas = [], enviados = [], falhar = false
const publicas = Array.from({ length: 12 }, (_, i) => ({ id: 'r' + i, rating: i % 3 ? 5 : 4, comment: i % 2 ? null : 'Corte muito bem feito, atendimento pontual.', author: ['Carlos', 'João', 'Pedro'][i % 3], professional_name: 'Rafael Lima', service_name: 'Corte', created_at: ontem }))
const user = { id: '11111111-0000-4000-8000-000000000003', email: 'cliente@bls.local', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: ontem }
const hist = (id, s) => ({ appointment_id: id, organization_name: 'Barbearia Modelo', professional_name: 'Rafael Lima', service_name: s, starts_at: ontem, duration_minutes: 30, booking_status: 'completed', address: 'Rua Um, 10' })
const rpc = {
  get_my_product_v1: () => ({ product: null, is_bls_staff: false }),
  get_my_booking_history_v1: () => [hist('a1', 'Corte'), hist('a2', 'Barba')],
  get_my_reviews_v1: () => minhas,
  submit_review_v1: (b) => { enviados.push(b); minhas = minhas.map((m) => ({ ...m, rating: b.p_rating, comment: b.p_comment })); return null },
  get_public_reviews_v1: (b) => ({ count: 12, average: 4.7, reviews: publicas.slice(b.p_offset, b.p_offset + b.p_limit) }),
}
await ctx.route('**/*.supabase.co/**', async (route) => {
  const req = route.request(), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
  const nome = req.url().match(/\/rpc\/(\w+)/)?.[1]
  if (nome === 'submit_review_v1' && falhar) return route.fulfill({ status: 400, headers, json: { message: 'Este atendimento não está disponível para avaliação.' } })
  return route.fulfill({ status: 200, headers, json: nome ? rpc[nome]?.(req.postDataJSON() ?? {}) ?? [] : req.url().includes('/auth/v1/user') ? user : [] })
})
const ref = 'hpvpbjzennemulfusphg', exp = Math.floor(Date.now() / 1000) + 36000
const jwt = ['{"alg":"HS256"}', JSON.stringify({ sub: user.id, exp }), 'x'].map((x) => Buffer.from(x).toString('base64url')).join('.')
await ctx.addInitScript((uid) => localStorage.setItem('bls.regiao', JSON.stringify({ uid, city: null, neighborhood: null })), user.id)
await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), [`sb-${ref}-auth-token`, JSON.stringify({ access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: exp, user })])

const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1 } }
const shot = async (n) => shots && page.screenshot({ path: `${shots}/${n}.png` })
const janela = page.getByRole('dialog', { name: 'Como foi o atendimento?' })
const voltarAoApp = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

await passo('Antes de finalizar a comanda, nada é pedido', async () => {
  await page.goto(URL)
  await page.getByRole('heading', { name: 'Escolha onde cortar' }).waitFor()
  await page.waitForTimeout(500)
  assert.equal(await page.getByRole('dialog').count(), 0)
})
await passo('Comanda finalizada: ao voltar para o app, a janela abre', async () => {
  minhas = [visita]
  await voltarAoApp()
  await janela.waitFor()
  assert.ok(await janela.getByRole('button', { name: 'Enviar avaliação' }).isDisabled())
  await janela.getByRole('radio', { name: /^5 de 5/ }).click()
  await janela.getByLabel('Comentário (opcional)').fill('Ficou ótimo, volto sempre!')
  await shot('avaliar-janela')
})
await passo('Agora não: fecha, não insiste e continua em Meus horários', async () => {
  await janela.getByRole('button', { name: 'Agora não' }).click()
  await page.reload()
  await page.locator('.tabbar .count', { hasText: '1' }).waitFor()
  await page.waitForTimeout(400)
  assert.equal(await page.getByRole('dialog').count(), 0)
  await page.getByRole('link', { name: /Meus horários/ }).click()
  await page.getByRole('button', { name: 'Avaliar' }).waitFor()
  await shot('avaliar-meus-horarios')
})
await passo('Erro do banco aparece na janela e não perde o texto', async () => {
  await page.getByRole('button', { name: 'Avaliar' }).click()
  await janela.getByRole('radio', { name: /^4 de 5/ }).click()
  await janela.getByLabel('Comentário (opcional)').fill('Muito bom')
  falhar = true
  await janela.getByRole('button', { name: 'Enviar avaliação' }).click()
  await janela.getByText('não está disponível para avaliação').waitFor()
  assert.equal(await janela.getByLabel('Comentário (opcional)').inputValue(), 'Muito bom')
  falhar = false
})
await passo('Enviar grava nota e comentário e tira o pedido', async () => {
  await janela.getByRole('button', { name: 'Enviar avaliação' }).click()
  await page.getByRole('dialog', { name: 'Obrigado!' }).waitFor()
  assert.deepEqual(enviados, [{ p_appointment_id: 'a1', p_rating: 4, p_comment: 'Muito bom' }])
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar', exact: true }).last().click()
  await page.getByRole('button', { name: 'Alterar avaliação' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Avaliar', exact: true }).count(), 0)
  assert.equal(await page.locator('.tabbar .count').count(), 0)
  assert.equal(await page.getByRole('dialog').count(), 0)
})
await passo('Bloco da vitrine: média, comentários e ver mais', async () => {
  await page.evaluate(async () => {
    const [{ createRoot }, React, R] = await Promise.all(['/node_modules/.vite/deps/react-dom_client.js', '/node_modules/.vite/deps/react.js', '/src/pages/Reviews.tsx'].map((u) => import(u)))
      .then(([a, b, c]) => [a.default ?? a, b.default ?? b, c])
    const el = document.querySelector('main.content'); const novo = el.cloneNode(false); el.replaceWith(novo)
    createRoot(novo).render(React.createElement(R.default, { orgSlug: 'modelo', professionalId: 'p1' }))
  })
  await page.getByText('4,7').waitFor()
  assert.equal(await page.locator('main .card').count(), 10)
  await page.evaluate(() => scrollTo(0, 0))
  await shot('vitrine-avaliacoes')
  await page.getByRole('button', { name: 'Ver mais avaliações' }).click()
  await page.waitForFunction(() => document.querySelectorAll('main .card').length === 12)
})
await passo('Sem erros na página', async () => assert.deepEqual(erros, []))
await browser.close()
