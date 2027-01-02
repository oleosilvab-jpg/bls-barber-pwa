// Comanda aberta pela agenda do app: ao salvar, a agenda mostra os mesmos serviços e o mesmo total. Supabase simulado: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-agenda-comanda.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const shots = process.env.SHOTS
const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + 86400000))
const ts = (h) => `${dia}T${h}:00-03:00`
const servicos = [
  { id: 's1', name: 'Corte + barba', price: 200, duration_minutes: 60, active: true }, { id: 's2', name: 'Corte masculino', price: 100, duration_minutes: 60, active: true },
  { id: 's3', name: 'Sobrancelha', price: 50, duration_minutes: 15, active: true },
]
const ap = (id, h, client_id, service_id) => ({ id, starts_at: ts(h), duration_minutes: 60, status: 'approved', address: '', notes: null, professional_id: 'p1', client_id, service_id, items: null })
const clientes = [{ id: 'c1', name: 'Cliente Um', phone: '11999990001' }, { id: 'c2', name: 'Cliente Dois', phone: '', address: 'Rua A', city: 'Itajaí' }, { id: 'c3', name: 'Cliente Três', phone: '11999990003', city: 'Balneário Piçarras' }]
const regioes = [{ id: 'r1', city: 'Balneario Piçarras', region: null, adjustment_type: 'percent', adjustment_value: -40 }, { id: 'r2', city: 'Itajaí', region: null, adjustment_type: null, adjustment_value: 0 }]
const db = { appts: [ap('a1', '16:00', 'c1', 's1'), ap('a2', '18:00', 'c2', 's1')], mgmt: new Map() }
const comJuncao = (a) => ({ ...a, clients: clientes.find((c) => c.id === a.client_id), services: servicos.find((s) => s.id === a.service_id) })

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
  if (alvo === 'professionals') return json([{ id: 'p1', display_name: 'Profissional Teste', active: true }])
  if (alvo === 'availability') return json([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_time: '15:00:00', end_time: '20:00:00' })))
  if (alvo === 'clients') return json(r.headers().accept?.includes('vnd.pgrst.object') ? clientes.find((c) => c.id === u.searchParams.get('id').replace('eq.', '')) : clientes)
  if (alvo === 'update_client_v1') { const b = r.postDataJSON(); db.cadastro = b; clientes.find((c) => c.id === b.p_client_id).phone = b.p_phone; return json({ id: b.p_client_id }) }
  if (alvo === 'services') return json(servicos)
  if (alvo === 'mgmt_records') {
    if (m === 'POST') { for (const l of r.postDataJSON()) db.mgmt.set(l.entity + l.record_id, l); return json([]) }
    return json([...db.mgmt.values()])
  }
  if (alvo === 'appointments') {
    if (m === 'PATCH') { Object.assign(db.appts.find((a) => a.id === u.searchParams.get('id').replace('eq.', '')), r.postDataJSON()); return json([]) }
    const um = u.searchParams.get('id')?.replace('eq.', '')
    if (um) return json(db.appts.filter((a) => a.id === um).map(comJuncao))
    const de = u.searchParams.getAll('starts_at').find((x) => x.startsWith('gte.'))?.slice(4), ate = u.searchParams.getAll('starts_at').find((x) => x.startsWith('lt.'))?.slice(3)
    return json(db.appts.filter((a) => (!de || Date.parse(a.starts_at) >= Date.parse(de)) && (!ate || Date.parse(a.starts_at) < Date.parse(ate))).map(comJuncao))
  }
  if (alvo === 'organization_service_areas') return json(regioes)
  if (alvo === 'update_appointment_from_comanda_v1') {
    const b = r.postDataJSON(), a = db.appts.find((x) => x.id === b.p_appointment_ids[0]); db.correcao = b
    if (b.p_client_id) a.client_id = b.p_client_id
    if (b.p_starts_at) a.starts_at = b.p_starts_at
    if (b.p_set_area) a.area_adjustment = b.p_area_id ? { area_id: 'r1', name: 'Balneario Piçarras', type: 'percent', value: -40, price: 60, service_id: 's2' } : null
    return json(null)
  }
  if (alvo === 'sync_appointment_items_v1') {
    const b = r.postDataJSON()
    Object.assign(db.appts.find((a) => a.id === b.p_appointment_ids[0]), { items: b.p_items, duration_minutes: b.p_duration_minutes, service_id: b.p_items[0].service_id })
    return json(null)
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
const appt = (n) => page.locator('.slot-appt', { hasText: n })
const dlg = () => page.getByRole('dialog').last()
const abrir = async (n) => { await appt(n).click(); await dlg().getByRole('button', { name: /(Abrir|Reabrir) comanda/ }).click(); await dlg().getByRole('button', { name: 'Finalizar comanda' }).waitFor() }

await page.goto(BASE + '/exclusive/#/painel')
await page.getByRole('button', { name: 'Próximo dia' }).click()

await passo('Trocar o serviço na comanda e salvar na agenda troca o serviço e o total da agenda', async () => {
  await page.getByText('2 atendimento(s) · R$ 400,00').waitFor()
  await abrir('Cliente Um')
  await dlg().getByRole('combobox', { name: 'Serviço', exact: true }).selectOption({ label: 'Corte masculino' })
  await dlg().getByRole('button', { name: 'Salvar na agenda' }).click()
  await appt('Cliente Um').getByText('Corte masculino').waitFor()
  await page.getByText('2 atendimento(s) · R$ 300,00').waitFor()
})

await passo('Cliente sem telefone: a janela do horário avisa e completa o cadastro ali mesmo', async () => {
  await appt('Cliente Um').click()
  await dlg().getByRole('link', { name: /WhatsApp/ }).waitFor()
  assert.equal(await dlg().getByRole('button', { name: 'Atualizar telefone' }).count(), 0)
  await dlg().getByRole('button', { name: 'Fechar' }).click()
  await appt('Cliente Dois').click()
  await dlg().getByText('Cliente Dois está sem telefone no cadastro.').waitFor()
  if (shots) await page.screenshot({ path: `${shots}/aviso-agenda.png` })
  await dlg().getByRole('button', { name: 'Atualizar telefone' }).click()
  await page.getByRole('dialog', { name: 'Editar cliente' }).getByLabel('Telefone').fill('11999990002')
  await dlg().getByRole('button', { name: 'Salvar' }).click()
  await dlg().getByRole('link', { name: 'WhatsApp (11) 99999-0002' }).waitFor()
  assert.equal(await dlg().getByRole('button', { name: 'Atualizar telefone' }).count(), 0)
  assert.deepEqual([db.cadastro.p_address, db.cadastro.p_city], ['Rua A', 'Itajaí'])
  await dlg().getByRole('button', { name: 'Fechar' }).click()
  clientes[1].phone = '' // os próximos passos partem dele sem número
})

await passo('Novo agendamento avisa do cliente sem telefone e não impede de agendar', async () => {
  await page.getByRole('button', { name: 'Encaixe', exact: true }).click()
  await dlg().getByPlaceholder('Buscar cliente por nome ou telefone').fill('Dois')
  await dlg().getByRole('button', { name: 'Cliente Dois' }).click()
  await dlg().getByText('Cliente Dois está sem telefone no cadastro.').waitFor()
  assert.equal(await dlg().getByRole('button', { name: 'Confirmar encaixe' }).isEnabled(), true)
  await dlg().getByRole('button', { name: 'Fechar' }).click()
})

await passo('Adicionar serviço e finalizar: a agenda mostra os dois, o total e a duração', async () => {
  await abrir('Cliente Dois')
  await dlg().getByRole('button', { name: '+ serviço' }).click()
  await dlg().getByRole('combobox', { name: 'Serviço', exact: true }).nth(1).selectOption({ label: 'Sobrancelha' })
  await dlg().getByLabel('Forma de pagamento').selectOption({ label: 'Pix' })
  await dlg().getByRole('button', { name: 'Finalizar comanda' }).click()
  // Sem número: cadastra ali mesmo, sem perder o resto do cadastro, e só então aparece o botão. Nada é enviado sozinho.
  await dlg().getByText('Este cliente está sem WhatsApp.').waitFor()
  if (shots) await page.screenshot({ path: `${shots}/sem-numero.png` })
  await dlg().getByLabel('WhatsApp com DDD').fill('11999990001')
  await dlg().getByRole('button', { name: 'Salvar WhatsApp' }).click()
  await dlg().getByText('Este telefone já é de outro cliente: Cliente Um.').waitFor()
  await dlg().getByLabel('WhatsApp com DDD').fill('(11) 99999-0002')
  await dlg().getByRole('button', { name: 'Salvar WhatsApp' }).click()
  const zap = dlg().getByRole('link', { name: 'Enviar WhatsApp' })
  assert.match(decodeURIComponent(await zap.getAttribute('href')), /^https:\/\/wa\.me\/5511999990002\?text=Oi, Cliente! Como foi seu atendimento\? .*https:\/\//)
  assert.deepEqual([db.cadastro.p_phone, db.cadastro.p_address, db.cadastro.p_city], ['(11) 99999-0002', 'Rua A', 'Itajaí'])
  assert.equal(ctx.pages().length, 1)
  if (shots) await page.screenshot({ path: `${shots}/enviar-whatsapp.png` })
  await dlg().getByRole('button', { name: 'Voltar à agenda' }).click()
  await appt('Cliente Dois').getByText('Corte + barba, Sobrancelha · 75 min').waitFor()
  await page.getByText('2 atendimento(s) · R$ 350,00').waitFor()
  if (shots) { await page.setViewportSize({ width: 390, height: 1250 }); await page.waitForTimeout(200); await page.screenshot({ path: `${shots}/agenda-igual-comanda.png` }) }
})

await passo('Sem "Editar agendamento": dia e horário mudam pela comanda, sem pagamento e sem receita', async () => {
  await appt('Cliente Um').click()
  await dlg().getByRole('button', { name: 'Cancelar' }).waitFor()
  assert.equal(await dlg().getByRole('button', { name: 'Editar agendamento' }).count(), 0)
  await dlg().getByRole('button', { name: 'Abrir comanda' }).click()
  const depois = new Date(Date.parse(dia + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10)
  await dlg().locator('input[type=time]').fill('17:00')
  await dlg().locator('input[type=date]').first().fill(depois)
  if (shots) await page.screenshot({ path: `${shots}/mudar-dia.png` })
  await dlg().getByRole('button', { name: 'Salvar na agenda' }).click()
  await page.getByText('1 atendimento(s)').waitFor()
  await page.getByRole('button', { name: 'Próximo dia' }).click()
  await appt('17:00 · Cliente Um').getByText('Confirmado').waitFor()
  const c = [...db.mgmt.values()].find((l) => l.entity === 'comandas' && l.data.agendamentoId === 'a1').data
  assert.deepEqual([c.status, c.data, c.recebidoEm, db.appts[0].status], ['aberta', depois, null, 'approved'])
})

await passo('Trocar cliente e horário na comanda e finalizar: cidade e preço vêm do cadastro, e a agenda mostra o cliente novo', async () => {
  await abrir('Cliente Um')
  const cidade = dlg().getByLabel('Cidade do atendimento')
  assert.equal(await cidade.inputValue(), '')
  await dlg().getByRole('combobox', { name: 'Cliente', exact: true }).selectOption({ label: 'Cliente Três' })
  assert.equal(await cidade.inputValue(), 'r1')
  assert.equal(await dlg().getByRole('spinbutton', { name: 'Valor (R$)' }).inputValue(), '60')
  await dlg().locator('input[type=time]').fill('09:10')
  await dlg().getByLabel('Forma de pagamento').selectOption({ label: 'Pix' })
  if (shots) await page.screenshot({ path: `${shots}/comanda-cidade.png` })
  await dlg().getByRole('button', { name: 'Finalizar comanda' }).click()
  await dlg().getByRole('button', { name: 'Voltar à agenda' }).click()
  await appt('Cliente Três').getByText('Corte masculino').waitFor()
  await appt('09:10 · Cliente Três').waitFor()
  assert.equal(await appt('Cliente Um').count(), 0)
  assert.equal(db.correcao.p_area_id, 'r1')
  assert.equal(db.appts[0].status, 'completed')
  if (shots) await page.screenshot({ path: `${shots}/agenda-corrigida.png` })
})

await passo('Sem erros na página', async () => assert.deepEqual(erros, []))
await browser.close()
