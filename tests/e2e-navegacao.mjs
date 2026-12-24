// Velocidade da troca entre Início, Agendar e Meus horários no app do cliente, com o Supabase simulado (dados fictícios).
// Cada consulta demora o tempo típico visto nos registros do Supabase. Usa a pasta dist/ (outra pasta: DIST=caminho; só medir, sem conferir: MEDIR=1):
//   npm run build && node tests/e2e-navegacao.mjs
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, resolve } from 'node:path'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

const dist = process.env.DIST ? resolve(process.env.DIST) : new URL('../dist/', import.meta.url).pathname
const soMedir = !!process.env.MEDIR
const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' }
const server = createServer(async (req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (p.endsWith('/')) p += 'index.html'
  try { const b = await readFile(join(dist, p)); res.writeHead(200, { 'content-type': tipos[extname(p)] ?? 'application/octet-stream' }).end(b) } catch { res.writeHead(404).end() }
}).listen(0)
await new Promise((ok) => server.once('listening', ok))
const URL_APP = `http://localhost:${server.address().port}/`

const user = { id: '11111111-0000-4000-8000-000000000003', email: 'cliente@bls.local', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const exp = Math.floor(Date.now() / 1000) + 36000
const jwt = ['{"alg":"HS256"}', JSON.stringify({ sub: user.id, exp }), 'x'].map((x) => Buffer.from(x).toString('base64url')).join('.')
const sessao = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: exp, user }

const DEMORA = { get_my_product_v1: 789, get_public_booking_catalog: 270, get_my_organizations_v2: 307, search_public_organizations_v2: 762, get_my_reviews_v1: 292, get_public_reviews_v1: 245,
  get_public_showcase_v1: 803, get_public_available_slots: 216, get_booking_notice_v1: 542, get_my_booking_history_v1: 508, submit_authenticated_booking_request_v2: 1008 }
const em = (h) => new Date(Date.now() + h * 36e5).toISOString()
const reserva = (id, h, booking_status = 'approved') => ({ appointment_id: id, organization_name: 'Barbearia 1', professional_name: 'Rafael Lima', service_name: 'Corte ' + id, starts_at: em(h), duration_minutes: 30, booking_status, address: 'Rua Um, 10' })

async function abrir({ viewport, cpu }) {
  const banco = { reservas: [reserva('A', 48), ...Array.from({ length: 20 }, (_, i) => reserva('V' + i, -24 * (i + 1), 'completed'))], falhar: null, aviso: 0 }
  const rpc = {
    get_my_product_v1: () => ({ product: null, is_bls_staff: false }),
    search_public_organizations_v2: () => Array.from({ length: 8 }, (_, i) => ({ name: `Barbearia ${i + 1}`, slug: `barbearia-${i + 1}`, organization_type: 'barbershop', city: 'Cidade', region: 'Centro' })),
    get_public_booking_catalog: ({ p_organization_slug: slug }) => ({ organization: { name: 'Barbearia ' + slug.split('-')[1], slug, organization_type: 'barbershop', logo_path: null, bio: 'Texto da barbearia.' },
      professionals: [{ id: 'p1', display_name: 'Rafael Lima', professional_type: 'barber' }], services: [{ id: 's1', name: 'Corte', price: 50, duration_minutes: 30 }], branding: null }),
    get_public_reviews_v1: () => ({ count: 1, average: 5, reviews: [] }),
    get_booking_notice_v1: () => banco.aviso,
    get_public_available_slots: () => ({ slots: [{ starts_at: em(1), ends_at: em(1.5), local_time: '10:00' }, { starts_at: em(50), ends_at: em(50.5), local_time: '11:00' }] }),
    get_my_booking_history_v1: () => banco.reservas,
    submit_authenticated_booking_request_v2: () => { banco.reservas = [reserva('NOVO', 50, 'pending'), ...banco.reservas]; return [{ booking_status: 'pending' }] },
  }
  const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' })
  const chamadas = []
  await ctx.route('**/*.supabase.co/**', async (route) => {
    const req = route.request(), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers })
    const nome = req.url().match(/\/rpc\/(\w+)/)?.[1]
    if (nome) chamadas.push(nome)
    const corpo = nome ? rpc[nome]?.(req.postDataJSON() ?? {}) ?? [] : req.url().includes('/auth/v1/user') ? user : []
    const falha = nome && nome === banco.falhar
    await new Promise((ok) => setTimeout(ok, DEMORA[nome] ?? 250))
    return route.fulfill(falha ? { status: 500, headers, json: { message: 'Falha simulada' } } : { status: 200, headers, json: corpo }).catch(() => {})
  })
  await ctx.addInitScript((v) => {
    localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', v)
    localStorage.setItem('bls.regiao', JSON.stringify({ uid: '11111111-0000-4000-8000-000000000003', city: null, neighborhood: null }))
    localStorage.setItem('bls.org', JSON.stringify({ slug: 'barbearia-1', name: 'Barbearia 1' }))
    // Do toque até o quadro em que o botão acende e até o quadro em que os dados estão na tela.
    window.medir = (seletor, pronto) => new Promise((ok) => {
      const a = document.querySelector(seletor), r = {}
      a.addEventListener('click', (e) => {
        const t0 = e.timeStamp
        const olhar = () => requestAnimationFrame(() => {
          const agora = performance.now() - t0
          if (r.botao === undefined && a.classList.contains('active')) r.botao = Math.round(agora)
          if (r.botao !== undefined && !document.querySelector('.content .skeleton') && document.querySelector('.content').innerText.includes(pronto)) { r.dados = Math.round(agora); return ok(r) }
          if (agora > 8000) return ok(r)
          olhar()
        })
        olhar()
      }, { once: true })
      window.armado = true
    })
  }, JSON.stringify(sessao))
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => { console.log('ERRO', e.message); process.exitCode = 1 })
  if (cpu > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: cpu })
  await page.goto(URL_APP)
  await page.getByRole('link', { name: 'Agendar agora' }).waitFor()
  await page.waitForTimeout(2500)
  return { ctx, page, chamadas, banco }
}

const ABAS = { inicio: ['.tabbar a[href="#/"]', 'BARBEARIA 8'], agendar: ['.tabbar a[href="#/agendar"]', 'Corte'], horarios: ['.tabbar a[href="#/conta"]', 'Corte A'] }
const aba = async (s, nome) => {
  const [sel, pronto] = ABAS[nome], n = s.chamadas.length
  const medida = s.page.evaluate(([a, b]) => window.medir(a, b), [sel, pronto])
  await s.page.click(sel)
  const r = await medida
  await s.page.waitForTimeout(900)
  return { ...r, consultas: s.chamadas.length - n }
}
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1 } }
const mediana = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)]

const browser = await chromium.launch()
for (const [aparelho, op] of [['celular', { viewport: { width: 390, height: 844 }, cpu: 4 }], ['computador', { viewport: { width: 1280, height: 800 }, cpu: 1 }]]) {
  const s = await abrir(op)
  const tabela = {}
  for (const nome of ['horarios', 'inicio', 'agendar']) tabela[nome + ' (1ª vez)'] = await aba(s, nome)
  const voltas = { horarios: [], inicio: [], agendar: [] }
  for (let i = 0; i < 3; i++) for (const nome of Object.keys(voltas)) voltas[nome].push(await aba(s, nome))
  for (const [nome, v] of Object.entries(voltas)) tabela[nome + ' (de novo)'] = Object.fromEntries(['botao', 'dados', 'consultas'].map((k) => [k, mediana(v.map((x) => x[k]))]))
  console.log(`\n${aparelho}: ms do toque até o botão acender, ms até os dados aparecerem, consultas feitas`)
  console.table(tabela)
  if (!soMedir) await passo(`${aparelho}: as três abas abrem na hora, sem esperar consulta`, async () => {
    for (const [nome, v] of Object.entries(tabela)) assert.ok(v.dados < 250, `${nome}: ${v.dados} ms`)
  })
  await s.ctx.close()
}
if (!soMedir) {
  const s = await abrir({ viewport: { width: 390, height: 844 }, cpu: 1 }), { page, banco } = s
  const ir = (nome) => page.click(ABAS[nome][0])
  const quantas = (nome) => s.chamadas.filter((c) => c === nome).length
  await passo('Mostra o que já tinha, avisa que está atualizando e traz a mudança feita pelo profissional', async () => {
    banco.reservas = banco.reservas.map((r) => r.appointment_id === 'A' ? { ...r, booking_status: 'cancelled' } : r)
    await ir('horarios')
    await page.getByText('Atualizando…').waitFor()
    await page.getByText('Nenhum horário marcado.').waitFor()
    assert.equal(await page.getByText('Atualizando…').count(), 0)
  })
  await passo('Ao voltar para o app, Meus horários confere de novo', async () => {
    banco.reservas = banco.reservas.map((r) => r.appointment_id === 'A' ? { ...r, booking_status: 'approved' } : r)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.getByText('Nenhum horário marcado.').waitFor({ state: 'detached' })
  })
  await passo('Falha na consulta: avisa e mantém a lista que já estava na tela', async () => {
    await ir('inicio'); banco.falhar = 'get_my_booking_history_v1'; await ir('horarios')
    await page.getByText('Falha simulada').waitFor()
    await page.getByText('Corte A').waitFor()
    banco.falhar = null
  })
  await passo('Horários: uma consulta por dia, já respeitando a antecedência', async () => {
    banco.aviso = 120
    const antes = quantas('get_public_available_slots')
    await ir('agendar')
    await page.getByRole('button', { name: 'Corte' }).click()
    await page.locator('.day').nth(2).click()
    await page.getByRole('button', { name: '11:00' }).waitFor()
    await page.waitForTimeout(600)
    assert.equal(await page.getByRole('button', { name: '10:00' }).count(), 0)
    assert.equal(quantas('get_public_available_slots') - antes, 1)
  })
  await passo('Reserva feita: aparece em Meus horários, sem mostrar a lista antiga', async () => {
    await page.getByRole('button', { name: '11:00' }).click()
    for (const [campo, v] of [['Nome', 'Cliente Teste'], ['Telefone (WhatsApp)', '11999990000'], ['Endereço', 'Rua Um'], ['Bairro', 'Centro'], ['Cidade', 'Cidade']]) await page.getByLabel(campo, { exact: true }).fill(v)
    await page.getByRole('button', { name: 'Confirmar agendamento' }).click()
    await page.getByRole('link', { name: 'Ver meus horários' }).click()
    await page.getByText(/^Corte (A|NOVO)$/).first().waitFor()
    assert.equal(await page.getByText('Corte NOVO').count(), 1)
  })
  await passo('Sair da conta não deixa reserva na tela', async () => {
    await page.getByRole('button', { name: 'Sair' }).click()
    await page.getByText('Corte NOVO').waitFor({ state: 'detached' })
  })
}
await browser.close(); server.close()
