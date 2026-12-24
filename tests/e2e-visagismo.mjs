// Visagismo ligado em Minha Conta, na tela inicial, na comanda, na ficha da Gestão e no resumo do app. Supabase simulado e desenhos no lugar de fotos: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-visagismo.mjs
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const shots = process.env.SHOTS
const ORG = '0a000000-0000-4000-8000-000000000001'
const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + 86400000))
const ts = (h) => `${dia}T${h}:00-03:00`
const servicos = [
  { id: 's1', name: 'Visagismo', price: 200, duration_minutes: 60, active: true }, { id: 's2', name: 'Corte masculino', price: 100, duration_minutes: 60, active: true },
]
const ap = (id, h, client_id, service_id) => ({ id, starts_at: ts(h), duration_minutes: 60, status: 'approved', address: '', notes: null, professional_id: 'p1', client_id, service_id, items: null })
const clientes = [{ id: 'c1', name: 'Cliente Um', phone: '11999990001', created_at: ts('00:00') }, { id: 'c2', name: 'Cliente Dois', phone: '11999990002', created_at: ts('00:00') }]
const db = { appts: [ap('a1', '16:00', 'c1', 's1'), ap('a2', '18:00', 'c2', 's2')], mgmt: new Map(), vis: [], arquivos: new Map(), falharFotos: false, ativo: false, conta: null, papel: 'owner', permissoes: null }
const conta = () => ({ in_app: true, account: db.conta })
const comJuncao = (a) => ({ ...a, clients: clientes.find((c) => c.id === a.client_id), services: servicos.find((s) => s.id === a.service_id) })

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', acceptDownloads: true })
const user = { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'teste@example.com', app_metadata: {}, user_metadata: {}, created_at: ts('00:00') }
const cab = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-range': '0-0/1' }
await ctx.route(/supabase\.co/, async (route) => {
  const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop(), m = r.method()
  const json = (b, status = 200) => route.fulfill({ status, headers: cab, contentType: 'application/json', body: JSON.stringify(b) })
  if (m === 'OPTIONS') return json({})
  if (u.pathname.includes('/storage/v1/object/')) {
    assert.ok(!/\/(public|sign)\//.test(u.pathname), 'não pode criar link para a foto: ' + u.pathname)
    const nome = u.pathname.split('/visagismo/')[1]
    if (m === 'POST') { if (db.falharFotos) return json({ message: 'falha simulada', statusCode: '500' }, 500); db.arquivos.set(nome, r.postDataBuffer()); return json({ Key: nome, Id: '1' }) }
    if (m === 'DELETE') { const p = r.postDataJSON().prefixes; p.forEach((x) => db.arquivos.delete(x)); return json(p.map((name) => ({ name }))) }
    // o envio vem em multipart: devolve só o JPEG
    const corpo = db.arquivos.get(nome)
    if (!corpo) return json({ message: 'Object not found' }, 404)
    const ini = corpo.indexOf(Buffer.from([0xff, 0xd8, 0xff])), fim = corpo.lastIndexOf(Buffer.from([0xff, 0xd9])) + 2
    return route.fulfill({ status: 200, headers: cab, contentType: 'image/jpeg', body: corpo.subarray(ini, fim) })
  }
  if (alvo === 'user') return json(user)
  if (alvo === 'organization_members') return json([{ organization_id: ORG, role: db.papel }])
  if (alvo === 'get_my_organizations_v2') return json([{ organization_id: ORG, name: 'Barbearia Teste', slug: 't', organization_type: 'barbershop', account_kind: 'owner_team', role: db.papel, professional_id: 'p1', permissions: db.permissoes, approval_status: 'approved', listed: true, status: 'active', barbers_manage_own_appointments: true }])
  if (alvo === 'am_i_bls_admin') return json(false)
  if (alvo === 'professionals') return json([{ id: 'p1', display_name: 'Profissional Teste', active: true }])
  if (alvo === 'availability') return json([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_time: '15:00:00', end_time: '20:00:00' })))
  if (alvo === 'clients') return json(clientes.map((c) => ({ ...c, appointments: [] })))
  if (alvo === 'services') return json(servicos)
  if (alvo === 'mgmt_records') {
    if (m === 'POST') { for (const l of r.postDataJSON()) db.mgmt.set(l.entity + l.record_id, l); return json([]) }
    return json([...db.mgmt.values()])
  }
  if (alvo === 'app_settings') {
    if (m === 'PATCH') { const b = r.postDataJSON(); if ('visagismo_enabled' in b) db.ativo = b.visagismo_enabled; return json([{ id: 'cfg' }]) }
    return json([{ id: 'cfg', travel_minutes: 30, visagismo_enabled: db.ativo }])
  }
  if (alvo === 'create_client_v1') { const b = r.postDataJSON(), id = 'c' + (clientes.length + 1); clientes.push({ id, name: b.p_name, phone: b.p_phone, created_at: ts('00:00') }); return json({ id, existing: false }) }
  if (alvo === 'visagismo') {
    const f = (k) => u.searchParams.get(k)?.replace('eq.', '')
    return json(db.vis.filter((v) => ['comanda_id', 'mgmt_client_id', 'client_id'].every((k) => !f(k) || v[k] === f(k))))
  }
  if (alvo === 'save_visagismo_v2') {
    const b = r.postDataJSON()
    let v = db.vis.find((x) => x.comanda_id === b.p_comanda_id)
    if (!v) db.vis.push(v = { id: 'v' + (db.vis.length + 1), comanda_id: b.p_comanda_id, photos: {}, photo_consent_at: null, project: {}, dossier_at: null })
    Object.assign(v, { mgmt_client_id: b.p_mgmt_client_id, client_id: b.p_client_id, attended_on: b.p_attended_on, professional_name: b.p_professional_name, diagnosis: b.p_diagnosis, photos: { ...v.photos, ...b.p_photos } })
    for (const k of Object.keys(v.photos)) if (!v.photos[k]) delete v.photos[k]
    Object.assign(v, { allow_archive: b.p_allow_archive, allow_promo: b.p_allow_promo, photo_consent_at: b.p_allow_archive ? ts('16:00') : null })
    if (b.p_health_consent && b.p_diagnosis.saude) v.health_consent_at = ts('16:00')
    return json(v.id)
  }
  if (alvo === 'save_visagismo_project_v1') { if (db.falharProjeto) return json({ message: 'falha simulada' }, 400); const b = r.postDataJSON(); db.vis.find((v) => v.id === b.p_id).project = b.p_project; return json(null) }
  if (alvo === 'finish_visagismo_v1') { const b = r.postDataJSON(); db.vis.find((v) => v.id === b.p_id).dossier_at = ts('17:00'); return json(null) }
  if (alvo === 'get_visagismo_account_v1') return json(conta())
  if (alvo === 'release_visagismo_v1') { const b = r.postDataJSON(); if (b.p_user_id !== db.conta.user_id) return json({ message: 'A conta ligada a este cliente mudou.' }, 400); db.conta.released = b.p_release; return json(conta()) }
  if (alvo === 'get_visagismo_dossier_v1') { const v = db.vis.find((x) => x.id === r.postDataJSON().p_id); return json({ ...v, shop: 'Barbearia Teste', client_name: clientes.find((c) => c.id === v.client_id).name }) }
  if (alvo === 'remove_visagismo_photo_v1') { const b = r.postDataJSON(); delete db.vis.find((v) => v.id === b.p_id).photos[b.p_slot]; return json(null) }
  if (alvo === 'delete_visagismo_v1') { db.vis = db.vis.filter((v) => v.id !== r.postDataJSON().p_id); return json(null) }
  if (alvo === 'list_visagismo_summary_v1') return json(db.vis.map((v) => ({ id: v.id, client_id: v.client_id, client_name: clientes.find((c) => c.id === v.client_id).name, attended_on: v.attended_on, professional_name: v.professional_name, face_shape: v.diagnosis.rosto ?? null, recommendation: v.diagnosis.recomendacao ?? null, result_path: v.photos.resultado ?? null, has_dossier: !!v.dossier_at, allow_archive: !!v.allow_archive, allow_promo: !!v.allow_promo })))
  if (alvo === 'appointments') {
    if (m === 'PATCH') { Object.assign(db.appts.find((a) => a.id === u.searchParams.get('id').replace('eq.', '')), r.postDataJSON()); return json([]) }
    return json(db.appts.map(comJuncao))
  }
  return json(r.headers().accept?.includes('vnd.pgrst.object') ? null : [])
})
await ctx.addInitScript((s) => localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', s), JSON.stringify({
  access_token: 'x.y.z', refresh_token: 'r', token_type: 'bearer', expires_in: 864000, expires_at: Math.floor(Date.now() / 1000) + 864000, user }))

// Desenhos fictícios no lugar das fotos
const desenho = await ctx.newPage()
await desenho.setViewportSize({ width: 300, height: 400 })
const foto = async (fundo, tipo) => {
  const olhos = tipo === 'frente' ? '<circle cx="120" cy="190" r="7"/><circle cx="180" cy="190" r="7"/><path d="M125 245q25 18 50 0" fill="none" stroke="#222" stroke-width="5"/>' : tipo === 'lado' ? '<circle cx="195" cy="190" r="7"/><path d="M230 205l18 18-18 6z" fill="#c99b77"/>' : ''
  const cabelo = tipo === 'costas' ? '<ellipse cx="150" cy="180" rx="82" ry="95" fill="#3a2a1c"/>' : '<path d="M68 175q0-110 82-110t82 110q-20-50-82-50t-82 50z" fill="#3a2a1c"/>'
  await desenho.setContent(`<body style="margin:0"><svg width="300" height="400" style="background:${fundo}"><rect x="95" y="290" width="110" height="110" fill="#c99b77"/><ellipse cx="150" cy="200" rx="80" ry="105" fill="#d9ab87"/>${cabelo}${olhos}</svg>`)
  return { name: tipo + '.png', mimeType: 'image/png', buffer: await desenho.screenshot() }
}
const imgs = { 'Antes: frente': await foto('#5b6b7a', 'frente'), 'Antes: lado': await foto('#5b6b7a', 'lado'), 'Antes: costas': await foto('#5b6b7a', 'costas'), 'Depois: frente': await foto('#7a6a3b', 'frente'), 'Depois: lado': await foto('#7a6a3b', 'lado'), 'Depois: costas': await foto('#7a6a3b', 'costas') }
await desenho.close()

const page = await ctx.newPage()
page.setDefaultTimeout(8000)
const erros = []
page.on('pageerror', (e) => erros.push(e.message))
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1 } }
const shot = async (n, alvo = page) => { if (shots) await alvo.screenshot({ path: `${shots}/${n}.png` }) }
const appt = (n) => page.locator('.slot-appt', { hasText: n })
const dlg = () => page.getByRole('dialog').last()
const abrir = async (n) => { await appt(n).click(); await dlg().getByRole('button', { name: /(Abrir|Reabrir) comanda/ }).click(); await dlg().getByRole('button', { name: 'Finalizar comanda' }).waitFor() }
const finalizar = () => dlg().getByRole('button', { name: 'Finalizar comanda' })
const bloco = () => dlg().getByRole('group', { name: 'Visagismo' })
const comanda = () => [...db.mgmt.values()].find((l) => l.entity === 'comandas' && l.data.clienteId === 'c1')?.data

await page.goto(BASE + '/barbearia/#/painel')
await page.getByRole('button', { name: 'Próximo dia' }).click()

const incluir = () => dlg().getByRole('button', { name: '+ visagismo' })
const aba = () => page.locator('.subtabs').getByRole('link', { name: 'Visagismo' })
await passo('Desligado: sem aba e sem visagismo na comanda, mesmo com um serviço chamado Visagismo', async () => {
  assert.equal(await aba().count(), 0)
  await abrir('Cliente Um')
  assert.equal(await bloco().count(), 0)
  assert.equal(await incluir().count(), 0)
  await dlg().getByRole('button', { name: 'Fechar' }).first().click()
})

await passo('Minha Conta: ligar "Usar visagismo" mostra a aba na tela inicial', async () => {
  await page.goto(BASE + '/barbearia/#/painel/conta')
  await page.getByRole('link', { name: /^🪞.*Visagismo/ }).or(page.locator('a.card', { hasText: 'Ligue para registrar' })).first().click()
  await page.getByLabel('Usar visagismo').click()
  await aba().waitFor()
  assert.equal(db.ativo, true)
  await page.waitForTimeout(200); await shot('minha-conta')
  await page.goto(BASE + '/barbearia/#/painel'); await page.reload()
  await aba().waitFor()
  await page.locator('.day-grid, .slot-appt').first().waitFor()
  await page.waitForTimeout(300); await shot('tela-inicial')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'a tela não pode rolar para o lado')
})

const aceite = (qual, onde = page) => onde.getByRole('button', { name: new RegExp('Cliente aceita ' + qual) })
const salvar = () => page.getByRole('button', { name: /^Salvar (diagnóstico|projeto)$/ })
await passo('Tela Visagismo: preenche sem comanda; o rascunho resiste a trocar de aba', async () => {
  await aba().click()
  await page.getByRole('button', { name: 'Novo visagismo' }).click()
  assert.ok(await salvar().isDisabled())
  await page.getByLabel('Cliente', { exact: true }).fill('dois')
  await page.getByRole('button', { name: /Cliente Dois/ }).click()
  const op = (n) => page.getByRole('button', { name: n, exact: true })
  await page.getByText(/Informe ao cliente:.*inclusive as de saúde/).waitFor()
  await page.getByText(/escolha o serviço/).waitFor()
  assert.equal(await op('Redondo').count(), 0)
  // cada serviço mostra as suas perguntas
  await op('Barba').click()
  assert.equal(await op('3 Cacheado').count(), 0)
  assert.equal(await op('Calvície').count(), 0)
  await page.getByLabel('Como é a barba').fill('Cheia')
  const daBarba = page.getByRole('region', { name: 'Barba', exact: true })
  await daBarba.getByRole('button', { name: /^3.0/ }).click()
  await daBarba.getByRole('button', { name: '50%', exact: true }).click()
  assert.equal(await page.getByRole('region', { name: 'Cor do cabelo' }).count(), 0)
  await op('Óleo de barba').click()
  await op('Cabelo').click()
  assert.equal(await page.getByLabel('Como é a barba').count(), 0)
  assert.equal(await op('Óleo de barba').count(), 0)
  await page.getByLabel('O que gosta no cabelo', { exact: true }).waitFor()
  if (shots) { await page.waitForTimeout(200); await page.screenshot({ path: shots + '/visagismo-so-cabelo.png', fullPage: true }) }
  await op('Cabelo e barba').click()
  assert.equal(await page.getByLabel('Como é a barba').inputValue(), 'Cheia', 'trocar o serviço não perde o que foi escrito')
  const doCabelo = page.getByRole('region', { name: 'Cor do cabelo' })
  await doCabelo.getByRole('button', { name: /^5.0/ }).click()
  await doCabelo.getByRole('button', { name: '25%', exact: true }).click()
  await op('Redondo').click()
  await op('3 Cacheado').click()
  await op('3B Cachos médios').click()
  await page.getByLabel('O que gosta no cabelo ou na barba').fill('Volume em cima')
  const regua = page.getByLabel('Imagem, de disponível a austero')
  await regua.click() // o meio, sem arrastar, já escolhe Médio
  await op('Confiança').click()
  await regua.press('ArrowRight')
  await page.locator('.g-imagem', { hasText: 'Austero' }).waitFor()
  assert.equal(await op('Confiança').count(), 0)
  for (const c of ['Seriedade', 'Autoridade', 'Força', 'Disciplina', 'Liderança']) await op(c).click()
  assert.equal(await op('Liderança').getAttribute('aria-pressed'), 'false', 'só até 4 características')
  for (const c of ['Social', 'Camiseta', 'Sedentário', 'Os dois', 'Secador', '5 a 10 minutos', 'A cada 15 dias']) await op(c).click()
  await op('Nada a relatar').click()
  await op('Ressecamento').click()
  assert.equal(await op('Nada a relatar').getAttribute('aria-pressed'), 'false')
  await page.getByText(/marque a autorização das respostas/).waitFor()
  await page.getByLabel('Recomendação').fill('Topo com altura')
  assert.equal(await page.getByLabel('Antes: frente', { exact: true }).count(), 0, 'sem o arquivamento não há fotos')
  await aceite('arquivamento').click()
  for (const r of ['Antes: frente', 'Antes: lado', 'Antes: costas']) await page.getByLabel(r, { exact: true }).setInputFiles(imgs[r])
  await page.locator('.g-foto img').nth(2).waitFor()
  await page.getByText(/marque a autorização das respostas/).waitFor()
  assert.ok(await salvar().isDisabled())
  await page.locator('.subtabs').getByRole('link', { name: 'Clientes' }).click()
  await aba().click()
  assert.equal(await page.getByLabel('Recomendação').inputValue(), 'Topo com altura')
  assert.equal(await page.locator('.g-foto img').count(), 3)
  await page.getByLabel(/autorizou guardar as respostas de saúde/).check()
  if (shots) { await page.waitForTimeout(200); await page.screenshot({ path: shots + '/visagismo-preencher.png', fullPage: true }) }
})

await passo('Falha no envio mantém tudo; salvar de novo grava um registro só, marcado como incompleto', async () => {
  db.falharFotos = true
  await salvar().click()
  await page.getByRole('alert').waitFor()
  assert.equal(db.vis.length, 0)
  db.falharFotos = false
  await salvar().click()
  await page.getByText(/Diagnóstico salvo/).waitFor()
  assert.equal(db.vis.length, 1)
  assert.match(db.vis[0].comanda_id, /^avulso-/)
  assert.equal(db.vis[0].client_id, 'c2')
  assert.equal(db.vis[0].professional_name, 'Profissional Teste')
  assert.equal(db.arquivos.size, 3)
  const g = db.vis[0].diagnosis
  assert.deepEqual([db.vis[0].allow_archive, db.vis[0].allow_promo], [true, false])
  assert.deepEqual([g.servico, g.barba, g.usa], ['Cabelo e barba', 'Cheia', ['Óleo de barba', 'Secador']])
  assert.deepEqual([g.cabelo_cor, g.cabelo_brancos, g.barba_cor, g.barba_brancos], ['5.0 Castanho claro', '25%', '3.0 Castanho escuro', '50%'])
  assert.deepEqual([g.rosto, g.cabelo_tipo, g.imagem, g.caracteristicas, g.saude, g.vestimenta], ['Redondo', '3B', 'Austero', ['Seriedade', 'Autoridade', 'Força', 'Disciplina'], ['Ressecamento'], ['Social', 'Camiseta']])
  assert.equal([...db.mgmt.values()].filter((l) => l.entity === 'comandas').length, 0)
  await page.getByRole('button', { name: '← Visagismo' }).click()
  await page.getByText('Falta: depois: frente, depois: lado, depois: costas, ficha do projeto').waitFor()
  await page.getByText('Incompleto').waitFor()
})

await passo('Projeto: fotos do depois e ficha; Gerar PDF baixa o dossiê, e um toque libera para o cliente', async () => {
  await page.locator('button.card', { hasText: 'Cliente Dois' }).click()
  // termo opcional: anexado no diagnóstico, não conta entre as fotos que faltam
  await page.getByRole('button', { name: 'Diagnóstico', exact: true }).click()
  await page.getByLabel('Termo assinado', { exact: true }).last().setInputFiles(imgs['Antes: costas'])
  await page.getByAltText('Termo assinado').waitFor()
  if (shots) { await page.waitForTimeout(200); await page.getByRole('region', { name: 'Termo assinado' }).screenshot({ path: shots + '/termo.png' }) }
  await page.getByRole('button', { name: 'Projeto', exact: true }).click()
  const gerar = page.getByRole('button', { name: 'Gerar PDF' })
  await gerar.waitFor()
  assert.ok(await gerar.isDisabled())
  assert.ok(await page.getByRole('button', { name: 'Dossiê', exact: true }).isDisabled())
  for (const r of ['Depois: frente', 'Depois: lado', 'Depois: costas']) await page.getByLabel(r, { exact: true }).setInputFiles(imgs[r])
  await page.getByText('Para gerar o PDF, falta: ficha do projeto.').waitFor()
  const cab = page.getByRole('region', { name: 'Projeto: Cabelo' }), bar = page.getByRole('region', { name: 'Projeto: Barba' })
  await cab.getByRole('button', { name: 'Degradê baixo' }).click()
  await cab.getByRole('button', { name: 'Tesoura', exact: true }).click()
  await cab.getByRole('button', { name: 'Não fez', exact: true }).click()
  await cab.getByRole('button', { name: 'Platinado' }).click()
  assert.equal(await cab.getByRole('button', { name: 'Não fez', exact: true }).getAttribute('aria-pressed'), 'false')
  await cab.getByLabel('Descrição da execução').fill('Laterais em degradê baixo, topo na tesoura e franja para o lado, com atenção à transição atrás.')
  await bar.getByRole('button', { name: 'Navalha', exact: true }).click()
  await page.getByLabel('Manutenção em casa').fill('Secar o topo para trás.')
  await page.getByRole('button', { name: '15 dias', exact: true }).click()
  if (shots) { await page.waitForTimeout(200); await page.screenshot({ path: shots + '/visagismo-projeto.png', fullPage: true }) }
  db.falharProjeto = true
  await gerar.click()
  await page.getByRole('alert').waitFor()
  assert.equal(await cab.getByLabel('Descrição da execução').inputValue() !== '', true)
  db.falharProjeto = false
  await gerar.click()
  await page.getByText(/ainda não tem conta no app/).waitFor()
  assert.equal(db.vis.length, 1)
  assert.ok(db.vis[0].photos.termo)
  assert.equal(db.arquivos.size, 7, 'tentar de novo não deixa foto solta')
  assert.deepEqual(db.vis[0].project, { corte_tipo: ['Degradê baixo'], corte_ferramentas: ['Tesoura'], corte_cor: ['Platinado'], corte_descricao: 'Laterais em degradê baixo, topo na tesoura e franja para o lado, com atenção à transição atrás.', barba_ferramentas: ['Navalha'], manutencao: 'Secar o topo para trás.', retorno: '15 dias' })
  await page.locator('.dossie-fotos img').nth(5).waitFor()
  await page.getByRole('img', { name: 'Termo assinado' }).waitFor()
  assert.equal(await page.getByText('Observações').count(), 0)
  if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: shots + '/visagismo-dossie.png', fullPage: true }) }
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar PDF' }).click()])
  assert.match(pdf.suggestedFilename(), /^visagismo-cliente-dois-.*\.pdf$/)
  if (shots) await pdf.saveAs(shots + '/dossie.pdf')
  assert.equal(readFileSync(await pdf.path()).subarray(0, 5).toString(), '%PDF-')
  await page.getByRole('button', { name: '← Visagismo' }).click()
  // com conta ligada: mostra o e-mail, e só libera com o toque
  db.conta = { user_id: 'u7', name: 'Cliente Dois', email: 'dois@example.com', confirmed: true, released: false }
  await page.locator('button.card', { hasText: 'Dossiê pronto' }).click()
  await page.getByText('dois@example.com').waitFor()
  await page.waitForTimeout(300); await shot('liberar')
  await page.getByRole('button', { name: 'Liberar para o cliente' }).click()
  await page.getByText(/O cliente já vê o dossiê/).waitFor()
  assert.equal(db.conta.released, true)
  page.once('dialog', (d) => d.accept())
  await page.getByRole('button', { name: 'Tirar da conta do cliente' }).click()
  await page.getByRole('button', { name: 'Liberar para o cliente' }).waitFor()
  assert.equal(db.conta.released, false)
  await page.getByRole('button', { name: '← Visagismo' }).click()
  await page.waitForTimeout(200); await shot('visagismo-lista')
  await page.locator('.subtabs').getByRole('link', { name: 'Clientes' }).click()
  await aba().click()
  await page.getByRole('button', { name: 'Novo visagismo' }).waitFor()
})

await passo('No próximo atendimento, o lembrete abre um registro novo com as respostas de antes e sem fotos', async () => {
  db.vis[0].attended_on = '2020-01-10'
  await page.goto(BASE + '/barbearia/#/painel'); await page.reload()
  await page.getByRole('button', { name: 'Próximo dia' }).click()
  await appt('Cliente Um').click()
  assert.equal(await dlg().getByText('Cliente com visagismo').count(), 0)
  await dlg().getByRole('button', { name: 'Fechar' }).click()
  await appt('Cliente Dois').click()
  await dlg().getByText(/Tire fotos atualizadas neste atendimento. Último registro: 10\/01\/2020/).waitFor()
  await page.waitForTimeout(200); await shot('lembrete')
  await dlg().getByRole('button', { name: 'Ver histórico de visagismo' }).click()
  await dlg().getByRole('button', { name: 'Ver dossiê', exact: true }).click()
  await dlg().locator('.dossie-fotos img').nth(5).waitFor()
  await dlg().getByText('Degradê baixo', { exact: true }).waitFor()
  await dlg().getByRole('link', { name: 'Atualizar visagismo' }).click()
  await page.getByRole('heading', { name: 'Novo visagismo' }).waitFor()
  await page.getByText('Cliente Dois').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Redondo', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.g-foto img').count(), 0)
  await page.getByLabel(/autorizou guardar as respostas de saúde/).check()
  await salvar().click()
  await page.getByText(/Diagnóstico salvo/).waitFor()
  await page.getByRole('button', { name: '← Visagismo' }).click()
  assert.deepEqual([db.vis[1].allow_archive, db.vis[1].allow_promo], [true, false], 'a escolha vale para o próximo atendimento')
  assert.deepEqual(db.vis[1].project, {}, 'o projeto do atendimento novo começa vazio')
  assert.deepEqual(db.vis.map((v) => v.attended_on), ['2020-01-10', dia])
  db.vis.pop()
})

await passo('Cliente que não autoriza fotos: diagnóstico, projeto e PDF seguem sem elas; mudar de ideia apaga as salvas', async () => {
  // o registro com 6 fotos e termo passa a "não autoriza"
  await page.locator('button.card', { hasText: 'Dossiê pronto' }).click()
  await page.getByRole('button', { name: 'Diagnóstico', exact: true }).click()
  page.once('dialog', (d) => d.accept())
  await aceite('arquivamento').click()
  await aceite('divulgação').click()
  await page.getByText(/o diagnóstico é salvo sem fotos/).waitFor()
  await page.waitForTimeout(200); if (shots) await page.getByRole('region', { name: 'Autorização de imagens' }).screenshot({ path: shots + '/escolha.png' })
  await salvar().click()
  await page.getByText(/Diagnóstico salvo/).waitFor()
  assert.deepEqual(Object.keys(db.vis[0].photos), ['termo'])
  assert.equal(db.vis[0].allow_promo, true)
  assert.equal(db.arquivos.size, 1)
  await page.getByRole('button', { name: '← Visagismo' }).click()
  // registro novo, nenhuma das duas
  await page.getByRole('button', { name: 'Novo visagismo' }).click()
  await page.getByLabel('Cliente', { exact: true }).fill('um')
  await page.getByRole('button', { name: /Cliente Um/ }).click()
  await page.getByRole('button', { name: 'Barba', exact: true }).click()
  await salvar().click()
  await page.getByText(/Diagnóstico salvo/).waitFor()
  await page.getByRole('button', { name: 'Cheia', exact: true }).click()
  await page.getByRole('button', { name: 'Gerar PDF' }).click()
  await page.getByRole('heading', { name: 'Autorização de imagens' }).waitFor()
  assert.equal(await page.locator('.dossie-fotos').count(), 0)
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar PDF' }).click()])
  if (shots) await pdf.saveAs(shots + '/dossie-sem-fotos.pdf')
  await page.getByRole('button', { name: '← Visagismo' }).click()
  db.vis.pop()
})

await passo('Cliente novo pode ser cadastrado ali mesmo; sair sem salvar pede confirmação', async () => {
  await page.getByRole('button', { name: 'Novo visagismo' }).click()
  await page.getByRole('button', { name: '+ Novo cliente' }).click()
  await dlg().getByLabel('Nome *').fill('Cliente Três')
  await dlg().getByLabel('Telefone *').fill('11999990003')
  await dlg().getByRole('button', { name: 'Cadastrar cliente' }).click()
  await page.getByText('Cliente Três').waitFor()
  page.once('dialog', (d) => d.accept())
  await page.getByRole('button', { name: '← Visagismo' }).click()
  await page.getByRole('button', { name: 'Novo visagismo' }).waitFor()
  assert.equal(db.vis.length, 1)
  // o resto do teste confere a comanda do Cliente Um sozinha
  db.vis = []; db.arquivos.clear()
  await page.goto(BASE + '/barbearia/#/painel')
  await page.getByRole('button', { name: 'Próximo dia' }).click()
})

await passo('Comanda: o visagismo só entra quando incluído, e pode ser tirado', async () => {
  await abrir('Cliente Dois')
  await dlg().getByLabel('Forma de pagamento').selectOption({ label: 'Pix' })
  assert.equal(await bloco().count(), 0)
  assert.ok(await finalizar().isEnabled())
  await incluir().click()
  await bloco().waitFor()
  assert.ok(await finalizar().isDisabled())
  await bloco().getByRole('button', { name: 'Tirar da comanda' }).click()
  await incluir().waitFor()
  assert.ok(await finalizar().isEnabled())
  await dlg().getByRole('button', { name: 'Fechar' }).first().click()
})

await passo('Visagismo: só finaliza com as 6 fotos e a autorização', async () => {
  await abrir('Cliente Um')
  await dlg().getByLabel('Forma de pagamento').selectOption({ label: 'Pix' })
  await incluir().click()
  await dlg().getByText(/falta: escolher o serviço do visagismo\./).waitFor()
  assert.ok(await finalizar().isDisabled())
  await bloco().getByRole('button', { name: 'Barba', exact: true }).click()
  await bloco().getByLabel('Como é a barba').fill('Não deve ser salva')
  await bloco().getByRole('button', { name: 'Cabelo', exact: true }).click()
  await bloco().getByRole('button', { name: 'Oval', exact: true }).click()
  await bloco().getByRole('button', { name: '2 Ondulado' }).click()
  await bloco().getByRole('button', { name: '2B Ondas em S' }).click()
  await bloco().getByRole('button', { name: 'Caspa' }).click()
  await bloco().getByLabel('Recomendação').fill('Laterais baixas e volume no topo')
  await aceite('arquivamento', bloco()).click()
  for (const r of ['Antes: frente', 'Antes: lado', 'Antes: costas']) await bloco().getByLabel(r, { exact: true }).setInputFiles(imgs[r])
  await dlg().getByText(/fotos do visagismo \(depois: frente, depois: lado, depois: costas\)/).waitFor()
  for (const r of ['Depois: frente', 'Depois: lado', 'Depois: costas']) await bloco().getByLabel(r, { exact: true }).setInputFiles(imgs[r])
  assert.equal(await bloco().getByRole('region', { name: 'Projeto: Barba' }).count(), 0)
  await bloco().getByRole('region', { name: 'Projeto: Cabelo' }).getByRole('button', { name: 'Social' }).click()
  await dlg().getByText(/falta: marcar a autorização das respostas de saúde/).waitFor()
  assert.ok(await finalizar().isDisabled())
  await bloco().getByLabel(/autorizou guardar as respostas de saúde/).check()
  assert.ok(await finalizar().isEnabled())
  if (shots) { await page.setViewportSize({ width: 390, height: 8000 }); await page.waitForTimeout(200); await shot('comanda-visagismo', bloco()); await page.setViewportSize({ width: 390, height: 844 }) }
})

await passo('Se o envio das fotos falhar, a venda não fecha e nada se perde', async () => {
  db.falharFotos = true
  await finalizar().click()
  await dlg().getByText(/A comanda não foi finalizada porque o visagismo não foi salvo/).waitFor()
  assert.equal(comanda()?.status === 'finalizada', false)
  assert.equal(await bloco().getByLabel('Recomendação').inputValue(), 'Laterais baixas e volume no topo')
  db.falharFotos = false
})

await passo('Finalizar guarda o visagismo uma vez, com 6 fotos em endereço privado', async () => {
  await finalizar().click()
  await dlg().getByRole('button', { name: 'Voltar à agenda' }).click() // a tela do WhatsApp vem depois de finalizar
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  assert.equal(comanda().status, 'finalizada')
  assert.equal(db.vis.length, 1)
  assert.equal(db.vis[0].comanda_id, comanda().id)
  assert.equal(db.vis[0].diagnosis.servico, 'Cabelo')
  assert.equal('barba' in db.vis[0].diagnosis, false, 'só salva o que vale para o serviço')
  assert.deepEqual(db.vis[0].project, { corte_tipo: ['Social'] })
  assert.equal(db.arquivos.size, 6)
  assert.ok([...db.arquivos.keys()].every((k) => k.startsWith(ORG + '/')))
})

await passo('Resumo na ficha do app: rosto, recomendação e só a foto do resultado', async () => {
  await page.goto(BASE + '/barbearia/#/painel/clientes')
  await page.getByRole('button', { name: 'Visagismo' }).click() // só um cliente tem: com dois botões o clique falharia
  await dlg().getByText('Recomendação: Laterais baixas e volume no topo').waitFor()
  await dlg().getByRole('img', { name: 'Resultado do visagismo' }).waitFor()
  assert.equal(await dlg().locator('img').count(), 1)
  assert.equal(await dlg().getByText(/Ondas|Caspa/).count(), 0)
  await page.waitForTimeout(200); await shot('ficha-app-resumo')
})

const abrirFicha = async () => {
  await page.goto(BASE + '/barbearia/#/gestao')
  await page.reload()
  await page.getByRole('button', { name: 'Abrir menu' }).click()
  await page.getByRole('navigation').getByRole('button', { name: 'Clientes', exact: true }).click()
  await page.locator('.g-record button', { hasText: 'Cliente Um' }).click()
  await dlg().getByRole('region', { name: 'Histórico de visagismo' }).waitFor()
}
await passo('Gestão: histórico detalhado com as 6 fotos e o projeto; ampliar e voltar', async () => {
  await abrirFicha()
  await dlg().getByText('2B · Ondas em S').waitFor()
  await dlg().getByText('Caspa').waitFor()
  await dlg().getByText('Social', { exact: true }).waitFor()
  await dlg().locator('.g-foto img').nth(5).waitFor()
  if (shots) { const css = await page.addStyleTag({ content: '.g-dialog{max-height:none!important}' }); await page.setViewportSize({ width: 390, height: 1500 }); await page.waitForTimeout(200); await shot('gestao-ficha', dlg()); await css.evaluate((e) => e.remove()); await page.setViewportSize({ width: 390, height: 844 }) }
  await dlg().getByRole('button', { name: 'Ampliar Antes: lado' }).click()
  await page.locator('dialog[open] .g-foto-grande').waitFor()
  await dlg().getByRole('button', { name: 'Fechar janela' }).click()
  assert.equal(await page.locator('dialog[open]').count(), 1)
})

await passo('Exportar baixa um .zip com o diagnóstico e as fotos', async () => {
  const [baixa] = await Promise.all([page.waitForEvent('download'), dlg().getByRole('button', { name: 'Exportar visagismo' }).click()])
  const z = unzipSync(new Uint8Array(readFileSync(await baixa.path())))
  assert.deepEqual(Object.keys(z).map((k) => k.split('/')[1]).sort(), ['antes-costas.jpg', 'antes-frente.jpg', 'antes-lado.jpg', 'depois-costas.jpg', 'depois-frente.jpg', 'depois-lado.jpg', 'diagnostico.txt'])
  assert.match(strFromU8(z[Object.keys(z).find((k) => k.endsWith('.txt'))]), /Formato do rosto: Oval[^]*Tipo de cabelo: 2B · Ondas em S[^]*Projeto, cabelo[^]*Tipo de corte: Social/)
})

await passo('Remover uma foto e depois o registro apaga os arquivos', async () => {
  await dlg().locator('.g-foto', { hasText: 'Antes: costas' }).getByRole('button', { name: 'Remover' }).click()
  await dlg().getByRole('button', { name: 'Confirmar remoção' }).click()
  await page.locator('.g-foto', { hasText: 'Antes: costas' }).waitFor({ state: 'detached' })
  assert.equal(db.arquivos.size, 5)
  await dlg().getByRole('button', { name: 'Remover este visagismo' }).click()
  await dlg().getByRole('button', { name: 'Confirmar remoção' }).click()
  await page.getByRole('region', { name: 'Histórico de visagismo' }).waitFor({ state: 'detached' })
  assert.equal(db.arquivos.size, 0)
  assert.equal(comanda().status, 'finalizada')
})

await passo('Barbeiro da equipe: aba Visagismo só aparece quando o dono libera', async () => {
  db.papel = 'barber'; db.permissoes = { block_own_hours: true }
  await page.goto(BASE + '/barbearia/#/'); await page.reload()
  await page.getByRole('link', { name: /Horários/ }).waitFor()
  assert.equal(await page.getByRole('link', { name: /Visagismo/ }).count(), 0)
  db.permissoes = { view_visagismo: true }
  db.vis = [{ id: 'v9', client_id: 'c1', attended_on: dia, professional_name: 'Outro Profissional', project: { corte_tipo: ['Social'] }, diagnosis: { rosto: 'Oval', recomendacao: 'Volume no topo', saude: ['Alergia'], observacoes: 'Usar produto sem amônia' }, photos: {}, allow_archive: false, allow_promo: true }]
  await page.reload()
  await page.locator('.appt', { hasText: 'Cliente Um' }).getByText('Divulgação das fotos: autorizou').waitFor()
  // no agendamento dele, o histórico feito por outro profissional
  await page.locator('.appt', { hasText: 'Cliente Um' }).getByRole('button', { name: 'Ver histórico de visagismo' }).click()
  await page.getByText('Com Outro Profissional').waitFor()
  await page.getByRole('button', { name: 'Ver fotos e projeto' }).click()
  await page.getByText('Social', { exact: true }).waitFor()
  await page.getByText('Alergia', { exact: true }).waitFor()
  await page.getByText('Usar produto sem amônia').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Ver histórico de visagismo' }).count(), 0, 'só no cliente que tem visagismo')
  await page.waitForTimeout(200); await shot('profissional')
  await page.getByRole('link', { name: /Visagismo/ }).click()
  await page.getByRole('button', { name: 'Cliente Um' }).click()
  await page.getByText('Recomendação: Volume no topo').waitFor()
})

await passo('Sem erros na página', async () => assert.deepEqual(erros, []))
await browser.close()
