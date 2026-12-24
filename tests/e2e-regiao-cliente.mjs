// O cliente entra, escolhe a região, vê quem atende nela e os preços de lá. Supabase simulado, com dados fictícios.
//   npx vite --port 5179 & node tests/e2e-regiao-cliente.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const shots = process.env.SHOTS
const user = { id: '11111111-0000-4000-8000-000000000003', email: 'cliente@exemplo.com', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: { full_name: 'Pedro Almeida' }, created_at: '2026-01-01T00:00:00Z' }
const sessao = { access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: Math.floor(Date.now() / 1000) + 36000, user }
const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + 86400000))
const servicos = [{ id: 's1', name: 'Corte', price: 100, duration_minutes: 45 }, { id: 's2', name: 'Barba', price: 80, duration_minutes: 30 }, { id: 's3', name: 'Corte e barba', price: 160, duration_minutes: 75 }]
const lojas = [
  { name: 'Rafael Lima', slug: 'rafael', organization_type: 'solo', city: 'Itajaí', region: null, areas: ['Itajaí', 'Navegantes · Gravatá', 'Penha'] },
  { name: 'Navalha & Cia', slug: 'navalha', organization_type: 'barbershop', city: 'Itajaí', region: 'Centro', areas: null },
]
const ajuste = { penha: -40, itajai: 0, navegantes: 10 }
const conta = { name: 'Pedro Almeida', phone: '47999990000', contact_email: user.email, address: '', number: '', neighborhood: '', city: 'Penha', photo_path: null }
let falharPreco = false, enviado = null
const erros = [], browser = await chromium.launch()

async function abrir(url, { logado = true, dados = conta } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
  await ctx.route(/supabase\.co/, (route) => {
    const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop()
    const json = (b, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, json: b })
    if (r.method() === 'OPTIONS') return json({})
    const b = r.method() === 'POST' ? r.postDataJSON() : null
    if (alvo === 'token') return json(sessao)
    if (alvo === 'user') return json(user)
    if (alvo === 'get_my_product_v1') return json({ product: null, is_bls_staff: false })
    if (alvo === 'get_my_account_v1') return json(dados)
    if (alvo === 'search_public_organizations_v2') return json(lojas.filter((l) => l.name.toLowerCase().includes(b.p_query.toLowerCase()) && (b.p_kind === 'all' || (b.p_kind === 'home') === (l.organization_type === 'solo'))))
    if (alvo === 'get_public_booking_catalog') { const l = lojas.find((x) => x.slug === b.p_organization_slug); return json({ organization: { ...l, bio: 'Atendimento com hora marcada.' }, professionals: [{ id: 'p1', display_name: l.name, professional_type: 'barber' }], services: servicos }) }
    if (alvo === 'get_booking_notice_v1') return json(0)
    if (alvo === 'get_public_available_slots') return json({ slots: [{ starts_at: `${dia}T10:00:00-03:00`, ends_at: `${dia}T10:45:00-03:00`, local_time: '10:00' }] })
    if (alvo === 'get_area_price_v1') {
      if (falharPreco) return json({ message: 'falha' }, 500)
      const k = b.p_city.normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase(), base = servicos.find((s) => s.id === b.p_service_id).price
      if (!(k in ajuste) || (k === 'navegantes' && b.p_neighborhood !== 'Gravatá')) return json({ outside: true, area: null, base, amount: 0, total: base })
      return json({ outside: false, area: b.p_city, base, amount: base * ajuste[k] / 100, total: base * (1 + ajuste[k] / 100) })
    }
    if (alvo === 'submit_authenticated_booking_request_v2') { enviado = b; return json([{ appointment_id: 'x', booking_status: 'pending' }]) }
    return json([])
  })
  if (logado) await ctx.addInitScript((s) => { if (!sessionStorage.getItem('t')) { sessionStorage.setItem('t', '1'); localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', s) } }, JSON.stringify(sessao))
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => erros.push(e.message))
  await page.goto(url)
  return page
}
let atual
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1; if (shots && atual) await atual.screenshot({ path: `${shots}/falha.png` }) } }
const shot = async (p, n) => { if (shots) { await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/${n}.png` }) } }
const pergunta = (p) => p.getByRole('heading', { name: 'Qual é a sua região?' }).waitFor()
const lista = (p) => p.getByRole('heading', { name: 'Escolha onde cortar' }).waitFor()
const entrar = async (p) => {
  await p.getByLabel('E-mail').fill(user.email); await p.getByLabel('Senha').fill('segredo1')
  await p.getByRole('button', { name: 'Entrar', exact: true }).click()
}
const preco = (p, nome) => p.locator('.card.row', { has: p.getByText(nome, { exact: true }) }).locator('.price').innerText().then((t) => t.replace(/\s+/g, ' ').trim())
const espera = async (f, v) => { for (let i = 0; i < 40; i++) { if (await f() === v) return; await new Promise((r) => setTimeout(r, 100)) } assert.equal(await f(), v) }

const p = atual = await abrir(BASE + '/', { logado: false })
await passo('Depois de entrar, o app pergunta a região, com a cidade da conta em primeiro', async () => {
  await shot(p, '1-entrar'); await entrar(p); await pergunta(p)
  await p.getByText('Cidade da sua conta').waitFor()
  assert.match(await p.locator('.content .list button').first().innerText(), /Penha/)
  await shot(p, '2-regiao')
})
await passo('A lista mostra só quem atende na região', async () => {
  await p.getByRole('button', { name: /Penha/ }).click(); await lista(p)
  await p.getByRole('button', { name: 'Agendar: Rafael Lima' }).waitFor()
  assert.equal(await p.getByRole('article').count(), 1)
  await shot(p, '3-barbearias')
  await p.getByRole('button', { name: 'Barbearias', exact: true }).click()
  await p.getByText('Nenhuma opção com ponto fixo em Penha').waitFor()
  await p.getByRole('button', { name: 'Todos' }).click()
  await p.getByPlaceholder('Nome da barbearia, cidade ou bairro').fill('navalha')
  await p.getByRole('button', { name: 'Agendar: Navalha & Cia' }).waitFor()
  await p.getByPlaceholder('Nome da barbearia, cidade ou bairro').fill('')
})
await passo('A página da barbearia mostra os preços da região', async () => {
  await p.getByRole('button', { name: 'Agendar: Rafael Lima' }).click()
  await p.getByText('Preços para Penha.').waitFor()
  await espera(() => preco(p, 'Corte'), 'R$ 60,00')
  await p.getByRole('heading', { name: 'Serviços' }).evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 90))
  await shot(p, '4-precos')
})
await passo('Trocar a região muda os preços sem sair da barbearia', async () => {
  await p.getByRole('link', { name: 'Trocar região' }).click(); await pergunta(p)
  await p.getByRole('button', { name: /Navegantes/ }).click()
  await p.getByRole('heading', { name: 'Qual bairro de Navegantes?' }).waitFor()
  await p.getByRole('button', { name: 'Gravatá' }).click()
  await p.getByText('Preços para Gravatá, Navegantes.').waitFor()
  await espera(() => preco(p, 'Corte'), 'R$ 110,00')
  await p.getByRole('link', { name: 'Trocar região' }).click()
  await p.getByRole('button', { name: /Penha/ }).click()
  await p.getByText('Preços para Penha.').waitFor()
})
await passo('No agendamento: mesmos preços, cidade preenchida e o valor enviado é o mostrado', async () => {
  await p.getByRole('link', { name: 'Agendar agora' }).click()
  await espera(() => preco(p, 'Corte'), 'R$ 60,00')
  await p.getByRole('button', { name: /^Corte\s*45/ }).click()
  await p.locator('.day').nth(1).click()
  await p.getByRole('button', { name: '10:00' }).click()
  assert.equal(await p.getByLabel('Cidade').inputValue(), 'Penha')
  await p.locator('.summary').getByText(/^R\$\s60,00$/).waitFor()
  await p.getByLabel('Endereço').fill('Rua A'); await p.getByLabel('Bairro').fill('Centro')
  await p.getByText('Valor para Penha.').waitFor()
  assert.equal(await p.getByText(/desconto|100,00/).count(), 0)
  await p.locator('.summary').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await shot(p, '5-resumo')
  await p.getByLabel('Cidade').fill('Curitiba')
  await p.getByText(/segue o endereço do atendimento/).waitFor()
  await p.locator('.summary').getByText(/^R\$\s100,00$/).waitFor()
  await p.getByLabel('Cidade').fill('Penha')
  await p.locator('.summary').getByText(/^R\$\s60,00$/).waitFor()
  await p.getByRole('button', { name: 'Confirmar agendamento' }).click()
  await p.getByText('Solicitação enviada!').waitFor()
  assert.equal(enviado.p_city, 'Penha')
})
await passo('Reabrir o app não pergunta de novo; sair e entrar pergunta', async () => {
  await p.goto(BASE + '/?reabrir'); await p.getByText('Preços para Penha.').waitFor()
  await p.getByRole('link', { name: 'Minha conta' }).click()
  await p.getByRole('button', { name: 'Sair' }).click()
  await p.getByRole('heading', { name: 'Entrar', exact: true }).waitFor()
  await entrar(p); await pergunta(p)
})
await passo('Cidade sem barbearia: avisa e deixa ver todas com o preço normal', async () => {
  await p.getByLabel('Buscar cidade').fill('Curitiba')
  await p.getByText(/Ainda não temos barbearia em “Curitiba”/).waitFor()
  await shot(p, '6-sem-barbearia')
  await p.getByRole('button', { name: 'Ver todas as barbearias' }).click(); await lista(p)
  await p.getByText('Todas as regiões').waitFor()
  assert.equal(await p.getByRole('article').count(), 2)
  await p.getByRole('button', { name: 'Agendar: Rafael Lima' }).click()
  await espera(() => preco(p, 'Corte'), 'R$ 100,00')
})
await passo('Link direto da barbearia não é interrompido e oferece a escolha', async () => {
  const d = atual = await abrir(BASE + '/#/b/rafael', { logado: false })
  await entrar(d); await d.getByRole('heading', { name: 'Agendar' }).waitFor()
  await espera(() => preco(d, 'Corte'), 'R$ 100,00')
  await shot(d, '7-link-direto')
  await d.getByRole('link', { name: 'Escolher região' }).click()
  await d.getByRole('button', { name: /Penha/ }).click()
  await d.getByRole('heading', { name: 'Agendar' }).waitFor()
  await espera(() => preco(d, 'Corte'), 'R$ 60,00')
})
await passo('Endereço da conta em outra região não vai para o pedido', async () => {
  const d = atual = await abrir(BASE + '/', { dados: { ...conta, address: 'Rua de Itajaí', number: '5', neighborhood: 'Centro', city: 'Itajaí' } })
  await pergunta(d); await d.getByRole('button', { name: /Penha/ }).click()
  await d.getByRole('button', { name: 'Agendar: Rafael Lima' }).click()
  await d.getByRole('link', { name: 'Agendar agora' }).click()
  await d.getByRole('button', { name: /^Corte\s*45/ }).click()
  await d.locator('.day').nth(1).click(); await d.getByRole('button', { name: '10:00' }).click()
  await d.waitForTimeout(500)
  assert.deepEqual([await d.getByLabel('Endereço').inputValue(), await d.getByLabel('Cidade').inputValue()], ['', 'Penha'])
})
await passo('Sem conseguir calcular, avisa e mostra o preço normal', async () => {
  falharPreco = true
  const d = atual = await abrir(BASE + '/'); await pergunta(d)
  await d.getByRole('button', { name: /Penha/ }).click()
  await d.getByRole('button', { name: 'Agendar: Rafael Lima' }).click()
  await d.getByText(/Não deu para conferir os preços de Penha/).waitFor()
  await espera(() => preco(d, 'Corte'), 'R$ 100,00')
})
await passo('Sem erro de tela', async () => assert.deepEqual(erros, []))
await browser.close()
