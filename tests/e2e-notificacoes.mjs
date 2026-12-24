// Central de notificações no app do profissional, com o Supabase e o tempo real simulados: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-notificacoes.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const shots = process.env.SHOTS
const dia = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + n * 864e5))
const pros = { p1: 'André Souza', p2: 'Bruno Lima' }
const ap = (id, d, h, p, status, nome, servico) => ({ id, starts_at: `${dia(d)}T${h}:00-03:00`, duration_minutes: 30, status, address: '', notes: null, professional_id: p, items: null, created_at: new Date().toISOString(),
  clients: { name: nome, phone: '11999990000' }, services: { name: servico, price: 50 } })
const browser = await chromium.launch()
const erros = []

async function abrirApp({ papel, org = {}, viewport = { width: 390, height: 844 }, semTabela = false }) {
  const user = { id: '11111111-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'teste@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
  const db = {
    appts: [ap('a1', 3, '10:00', 'p2', 'pending', 'Carlos Pedido', 'Corte'), ap('a2', 1, '15:00', 'p1', 'rejected', 'Davi Recusado', 'Barba')],
    avisos: [
      { appointment_id: 'a1', professional_id: 'p2', read_by: [], resolved_at: null, created_at: new Date(Date.now() - 3e5).toISOString() },
      { appointment_id: 'a2', professional_id: 'p1', read_by: [], resolved_at: new Date().toISOString(), created_at: new Date(Date.now() - 9e5).toISOString() },
    ], leituras: [],
  }
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' })
  const canais = []
  await ctx.routeWebSocket(/realtime\/v1/, (ws) => ws.onMessage((m) => {
    const lido = JSON.parse(m), lista = Array.isArray(lido)
    const [join_ref, ref, topic, event, payload] = lista ? lido : [lido.join_ref, lido.ref, lido.topic, lido.event, lido.payload]
    const envia = (e, p, r = null) => ws.send(JSON.stringify(lista ? [join_ref, r, topic, e, p] : { join_ref, ref: r, topic, event: e, payload: p }))
    if (event === 'phx_join') {
      const pedidos = payload.config.postgres_changes.map((c, i) => ({ id: i + 1, ...c }))
      canais.push({ filtros: pedidos, mudou: () => envia('postgres_changes', { ids: pedidos.map((c) => c.id), data: { type: 'INSERT', schema: 'public', table: 'booking_notifications', commit_timestamp: new Date().toISOString(), columns: [], record: {}, errors: null } }) })
      envia('phx_reply', { status: 'ok', response: { postgres_changes: pedidos } }, ref)
      envia('system', { status: 'ok', extension: 'postgres_changes', message: 'Subscribed to PostgreSQL', channel: topic })
    } else envia('phx_reply', { status: 'ok', response: {} }, ref)
  }))
  await ctx.route(/supabase\.co/, async (route) => {
    const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop(), m = r.method(), id = u.searchParams.get('id')?.replace('eq.', '')
    const responde = (b, extra = {}, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*', ...extra }, contentType: 'application/json', body: JSON.stringify(b) })
    if (m === 'OPTIONS') return responde({})
    if (alvo === 'user') return responde(user)
    if (alvo === 'organization_members') return responde([{ organization_id: 'o1', role: papel }])
    if (alvo === 'get_my_organizations_v2') return responde([{ organization_id: 'o1', name: 'Barbearia Teste', slug: 't', organization_type: 'barbershop', account_kind: 'owner_team', role: papel, professional_id: 'p1', approval_status: 'approved', listed: true, status: 'active', barbers_manage_own_appointments: true, ...org }])
    if (alvo === 'am_i_bls_admin') return responde(false)
    if (alvo === 'professionals') return responde(Object.entries(pros).map(([pid, display_name]) => ({ id: pid, display_name })))
    if (alvo === 'availability') return responde([{ start_time: '09:00:00', end_time: '16:00:00' }])
    if (alvo === 'booking_notifications') {
      if (semTabela) return responde({ code: 'PGRST205', message: 'Could not find the table' }, {}, 404)
      const meus = db.avisos.filter((a) => papel !== 'barber' || a.professional_id === 'p1')
      if (m === 'HEAD') { const n = meus.filter((a) => !a.resolved_at && !a.read_by.includes(user.id)).length; return responde([], { 'content-range': `*/${n}` }) }
      return responde([...meus].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((a) => ({ ...a, professionals: { display_name: pros[a.professional_id] }, appointments: db.appts.find((x) => x.id === a.appointment_id) })))
    }
    if (alvo === 'mark_booking_notifications_read_v1') {
      const ids = r.postDataJSON().p_appointment_ids; db.leituras.push(ids)
      db.avisos.forEach((a) => { if ((!ids || ids.includes(a.appointment_id)) && !a.read_by.includes(user.id)) a.read_by.push(user.id) })
      canais.at(-1)?.mudou(); return responde(1)
    }
    if (alvo === 'appointments') {
      if (m === 'PATCH') {
        Object.assign(db.appts.find((a) => a.id === id), r.postDataJSON())
        const av = db.avisos.find((a) => a.appointment_id === id); if (av) av.resolved_at = new Date().toISOString()
        canais.at(-1)?.mudou(); return responde([])
      }
      const de = u.searchParams.getAll('starts_at').find((x) => x.startsWith('gte.'))?.slice(4), ate = u.searchParams.getAll('starts_at').find((x) => x.startsWith('lt.'))?.slice(3)
      const pro = u.searchParams.get('professional_id')?.replace('eq.', ''), st = u.searchParams.get('status')
      const l = db.appts.filter((a) => (!id || a.id === id) && (!pro || a.professional_id === pro) && (!st || st.includes(a.status))
        && (!de || new Date(a.starts_at) >= new Date(de)) && (!ate || new Date(a.starts_at) < new Date(ate)))
      return responde(l, { 'content-range': `0-0/${l.length}` })
    }
    return responde(r.headers().accept?.includes('vnd.pgrst.object') ? null : [])
  })
  await ctx.addInitScript((s) => localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', s), JSON.stringify({
    access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 864000, expires_at: Math.floor(Date.now() / 1000) + 864000, user }))
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => erros.push(e.message))
  /** Pedido novo gravado no banco: o Supabase avisa pelo canal. */
  const novoPedido = (a) => { db.appts.push(a); db.avisos.push({ appointment_id: a.id, professional_id: a.professional_id, read_by: [], resolved_at: null, created_at: new Date().toISOString() }); canais.at(-1).mudou() }
  const pronto = async () => { for (let i = 0; i < 80 && !canais.length; i++) await page.waitForTimeout(100); assert.ok(canais.length, 'não abriu o canal de tempo real') }
  return { ctx, page, db, canais, novoPedido, pronto, sino: (n) => page.getByRole('button', { name: n ? `Notificações: ${n} não lida` : 'Notificações', exact: !n }), dlg: page.getByRole('dialog') }
}
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1 } }
const foto = async (page, n) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/${n}.png` }) } }

const dono = await abrirApp({ papel: 'owner' })
await dono.page.goto(BASE + '/barbearia/#/painel')
await passo('Sino conta só o que ainda não foi lido nem resolvido', async () => {
  await dono.sino(1).waitFor(); await dono.pronto()
  assert.equal(dono.canais.at(-1).filtros[0].filter, 'organization_id=eq.o1')
})
await passo('Pedido novo aparece em tempo real, sem recarregar a página', async () => {
  await dono.page.evaluate(() => { window.mesmaPagina = true })
  const t = Date.now()
  dono.novoPedido(ap('a3', 2, '11:00', 'p1', 'pending', 'Edu Agora', 'Corte + barba'))
  await dono.sino(2).waitFor()
  console.log(`      (${Date.now() - t} ms até o contador mudar, com o servidor simulado)`)
  assert.equal(await dono.page.evaluate(() => window.mesmaPagina), true)
  await foto(dono.page, '1-sino')
})
await passo('Central mostra cliente, serviço, profissional, data, horário e situação', async () => {
  await dono.sino(2).click()
  const itens = dono.dlg.locator('.aviso')
  await itens.first().waitFor()
  assert.equal(await itens.count(), 3)
  const t = await itens.first().innerText()
  for (const x of ['Edu Agora', 'Corte + barba', 'com André Souza', '11:00', 'Aguardando aprovação', 'Nova']) assert.ok(t.includes(x), `${x} em ${t}`)
  assert.match(await itens.last().innerText(), /Davi Recusado[\s\S]*Recusado/)
  await foto(dono.page, '2-central')
})
await passo('Com a central aberta, a lista também atualiza sozinha', async () => {
  dono.novoPedido(ap('a4', 4, '12:00', 'p1', 'pending', 'Fábio Depois', 'Barba'))
  await dono.dlg.getByText('Fábio Depois').waitFor()
})
await passo('Tocar abre o agendamento no dia e no profissional certos, e marca só ele como lido', async () => {
  await dono.dlg.getByRole('button', { name: /Carlos Pedido/ }).click()
  await dono.dlg.getByRole('button', { name: 'Confirmar' }).waitFor()
  await dono.dlg.getByRole('button', { name: 'Recusar' }).waitFor()
  assert.deepEqual(dono.db.leituras, [['a1']])
  assert.equal(await dono.page.locator('.day-pick input').inputValue(), dia(3))
  await dono.page.locator('.chip.on', { hasText: 'Bruno Lima' }).waitFor()
  await dono.sino(2).waitFor()
  await foto(dono.page, '3-agendamento')
})
await passo('Aprovar pela janela confirma o agendamento e atualiza a central', async () => {
  await dono.dlg.getByRole('button', { name: 'Confirmar' }).click()
  await dono.page.locator('.slot-appt.approved', { hasText: 'Carlos Pedido' }).waitFor()
  assert.equal(dono.db.appts.find((a) => a.id === 'a1').status, 'approved')
  await dono.sino(2).click()
  assert.match(await dono.dlg.locator('.aviso', { hasText: 'Carlos Pedido' }).innerText(), /Confirmado/)
})
await passo('Outro aviso, já na agenda, troca de dia; recusar tira do contador', async () => {
  await dono.dlg.getByRole('button', { name: /Edu Agora/ }).click()
  await dono.page.waitForFunction((d) => document.querySelector('.day-pick input')?.value === d, dia(2))
  dono.page.once('dialog', (d) => d.accept())
  await dono.dlg.getByRole('button', { name: 'Recusar' }).click()
  await dono.dlg.waitFor({ state: 'detached' })
  assert.equal(dono.db.appts.find((a) => a.id === 'a3').status, 'rejected')
  await dono.sino(1).waitFor()
})
await passo('Voltar à Agenda pelo menu abre o dia de hoje, sem reabrir a janela', async () => {
  await dono.page.locator('.tabbar').getByRole('link', { name: 'Agenda' }).click()
  await dono.page.waitForFunction((d) => document.querySelector('.day-pick input')?.value === d, dia(0))
  assert.equal(await dono.dlg.count(), 0)
})
await passo('Marcar todas como lidas zera o contador e mantém o histórico', async () => {
  await dono.sino(1).click()
  await dono.dlg.getByRole('button', { name: 'Marcar todas como lidas' }).click()
  await dono.sino(0).waitFor({ state: 'attached' })
  assert.equal(await dono.dlg.locator('.aviso').count(), 4)
  assert.equal(await dono.dlg.locator('.aviso.nova').count(), 0)
  await dono.dlg.getByRole('button', { name: 'Fechar' }).click()
})
await passo('O sino também fica na Gestão e leva de volta à agenda', async () => {
  await dono.page.locator('.tabbar').getByRole('link', { name: 'Gestão' }).click()
  await dono.page.locator('.g-topbar .sino').click()
  await dono.dlg.locator('.aviso').first().waitFor()
  await dono.page.waitForTimeout(1500) // a Gestão envia as mudanças a cada segundo: recusado não pode virar cancelado
  assert.equal(dono.db.appts.find((a) => a.id === 'a3').status, 'rejected')
  assert.ok(await dono.page.evaluate(() => { const b = document.querySelector('.g-topbar .sino').getBoundingClientRect(); return b.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth }), 'sino cabe na barra do celular')
  await foto(dono.page, '4-gestao')
  await dono.dlg.getByRole('button', { name: /Fábio Depois/ }).click()
  await dono.dlg.getByRole('button', { name: 'Confirmar' }).waitFor()
})
await dono.ctx.close()

const barb = await abrirApp({ papel: 'barber', org: { permissions: { manage_own_appointments: true } } })
await barb.page.goto(BASE + '/barbearia/')
await passo('Barbeiro recebe os próprios pedidos e aprova pelo aviso', async () => {
  await barb.sino(0).waitFor(); await barb.pronto()
  barb.novoPedido(ap('b1', 2, '13:00', 'p1', 'pending', 'Gil do Barbeiro', 'Corte'))
  await barb.sino(1).click()
  await barb.dlg.getByText('Gil do Barbeiro').waitFor()
  assert.equal(await barb.dlg.getByText('Carlos Pedido').count(), 0)
  await barb.dlg.getByRole('button', { name: /Gil do Barbeiro/ }).click()
  await barb.page.locator('.appt', { hasText: 'Gil do Barbeiro' }).getByRole('button', { name: 'Aprovar' }).click()
  await barb.page.locator('.appt.approved', { hasText: 'Gil do Barbeiro' }).waitFor()
})
await barb.ctx.close()

const semPermissao = await abrirApp({ papel: 'barber', org: { permissions: { manage_own_appointments: false } } })
await semPermissao.page.goto(BASE + '/barbearia/')
await passo('Barbeiro sem permissão vê o pedido, mas não aprova nem recusa', async () => {
  await semPermissao.sino(0).waitFor(); await semPermissao.pronto()
  semPermissao.novoPedido(ap('b1', 2, '13:00', 'p1', 'pending', 'Gil do Barbeiro', 'Corte'))
  await semPermissao.sino(1).click()
  await semPermissao.dlg.getByRole('button', { name: /Gil do Barbeiro/ }).click()
  await semPermissao.page.locator('.appt', { hasText: 'Gil do Barbeiro' }).waitFor()
  assert.equal(await semPermissao.page.getByRole('button', { name: /Aprovar|Recusar/ }).count(), 0)
})
await semPermissao.ctx.close()

const antigo = await abrirApp({ papel: 'owner', semTabela: true, viewport: { width: 1280, height: 800 } })
await antigo.page.goto(BASE + '/barbearia/#/painel')
await passo('Sem a tabela no banco, o app segue igual e o sino não aparece', async () => {
  await antigo.page.locator('.slot-row').first().waitFor()
  assert.equal(await antigo.page.locator('.sino').count(), 0)
})
await antigo.ctx.close()

assert.deepEqual(erros, [])
await browser.close()
