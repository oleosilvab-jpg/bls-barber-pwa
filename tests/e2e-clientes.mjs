// Aba Clientes do app: editar todos os campos e excluir. Supabase simulado: nada vai para o banco real.
//   npx vite --port 5179 & node tests/e2e-clientes.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'
const shots = process.env.SHOTS
const user = { id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'teste@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }
const browser = await chromium.launch()
const falhas = []
const cliente = (id, name, phone, p = {}) => ({ id, name, phone, email: null, address: null, number: null, neighborhood: null, city: null, notes: null, deleted_at: null, created_at: '2026-05-01T12:00:00Z', appointments: [], ...p })
const base = { criadoEm: '', atualizadoEm: '', sync: 'ok' }

for (const [app, kind] of [['exclusive', 'exclusive'], ['barbearia', 'pro']]) {
  const amanha = new Date(Date.now() + 86400000).toISOString()
  const clientes = [
    cliente('c1', 'Pedro', '11900001234', { appointments: [{ starts_at: amanha, status: 'approved' }, { starts_at: '2026-05-01T13:00:00Z', status: 'completed' }] }),
    cliente('c2', 'Maria Importada', ''),
    cliente('c3', 'Cadastro errado', '11900009999'),
  ]
  const gestao = [
    { entity: 'clientes', record_id: 'g1', data: { ...base, id: 'g1', appId: 'c1', nome: 'Pedro', telefone: '', ativo: true } },
    { entity: 'comandas', record_id: 'k1', data: { ...base, id: 'k1', data: '2026-05-01', hora: '10:00', clienteId: 'g1', barbeiroId: 'b1', itens: [{ id: 'i1', itemId: 's1', nome: 'Corte', tipo: 'Serviço', valor: 80, taxaHistorica: 0 }], pagamento: 'Fiado', pago: 0, recebidoEm: null, status: 'finalizada' } },
  ]
  let recusar = '', semGestao = false
  const chamadas = []
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' })
  await ctx.route(/supabase\.co/, async (route) => {
    const r = route.request(), u = new URL(r.url()), alvo = u.pathname.split('/').pop()
    const json = (b, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-range': '0-0/1' }, contentType: 'application/json', body: JSON.stringify(b) })
    if (r.method() === 'OPTIONS') return json({})
    if (alvo === 'user') return json(user)
    if (alvo === 'organization_members') return json([{ organization_id: 'o1', role: 'owner' }])
    if (alvo === 'get_my_organizations_v2') return json([{ organization_id: 'o1', name: 'Barbearia Teste', slug: 't', organization_type: 'barbershop', account_kind: kind, role: 'owner', professional_id: 'p1', approval_status: 'approved', listed: true, status: 'active', barbers_manage_own_appointments: true }])
    if (alvo === 'am_i_bls_admin') return json(false)
    if (alvo === 'mgmt_records') return semGestao ? json({ message: 'fora do ar' }, 400) : json(gestao)
    if (alvo === 'clients') return json(clientes.filter((c) => u.searchParams.get('deleted_at') !== 'is.null' || !c.deleted_at))
    if (alvo === 'update_client_v1' || alvo === 'delete_client_v1') {
      const b = r.postDataJSON(); chamadas.push([alvo, b])
      if (recusar) return json({ message: recusar, code: 'P0001' }, 400)
      const c = clientes.find((x) => x.id === b.p_client_id)
      if (alvo === 'delete_client_v1') c.deleted_at = 'agora'
      else for (const k of ['name', 'phone', 'email', 'address', 'number', 'neighborhood', 'city', 'notes']) c[k] = b['p_' + k]
      return json({ id: c.id })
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
  const item = (n) => page.locator('.list .card', { hasText: n })
  const dlg = page.getByRole('dialog')
  const excluir = dlg.getByRole('button', { name: 'Excluir cliente' })

  await page.goto(`${BASE}/${app}/#/painel/clientes`)
  await passo('tocar no cliente e editar todos os campos', async () => {
    await item('Pedro').click()
    await excluir.waitFor()
    const campos = { Nome: 'Pedro Silva', Telefone: '11900005555', 'E-mail': 'pedro@exemplo.com', Endereço: 'Rua A', Número: '10', Bairro: 'Centro', Cidade: 'Itajaí', Observações: 'Alergia' }
    for (const [l, v] of Object.entries(campos)) await dlg.getByLabel(l).fill(v)
    if (shots) await page.screenshot({ path: `${shots}/cliente-editar-excluir-${app}.png` })
    await dlg.getByRole('button', { name: 'Salvar' }).click()
    await item('Pedro Silva').getByText('pedro@exemplo.com').waitFor()
    assert.deepEqual(Object.values(chamadas[0][1]), ['c1', ...Object.values(campos)])
  })
  await passo('aviso de quem está sem telefone filtra a lista', async () => {
    await page.getByText('1 cliente sem telefone').waitFor()
    if (shots) await page.screenshot({ path: `${shots}/aviso-lista-${app}.png` })
    await page.getByRole('button', { name: 'Ver quem falta' }).click()
    assert.equal(await page.locator('.list .card').count(), 1)
    await item('Maria').getByText('Sem telefone').waitFor()
  })
  await passo('cliente sem telefone: salva sem ele e depois recebe um', async () => {
    await item('Maria').getByRole('button', { name: 'Atualizar telefone' }).click()
    await dlg.getByLabel('Cidade').fill('Itajaí'); await dlg.getByRole('button', { name: 'Salvar' }).click()
    await dlg.waitFor({ state: 'detached' })
    await item('Maria').click(); await dlg.getByLabel('Telefone').fill('11911112222'); await dlg.getByRole('button', { name: 'Salvar' }).click()
    await item('(11) 91111-2222').waitFor()
    // era o último: o aviso some e a lista inteira volta
    await page.getByText('1 cliente sem telefone').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.list .card').count(), 3)
  })
  await passo('telefone de outro cliente: mostra o aviso e mantém a janela', async () => {
    recusar = 'Este telefone já é de outro cliente: Pedro Silva.'
    await item('Cadastro errado').click(); await dlg.getByRole('button', { name: 'Salvar' }).click()
    await dlg.getByText(recusar).waitFor(); recusar = ''
    await dlg.getByRole('button', { name: 'Fechar' }).click()
  })
  await passo('excluir avisa do horário marcado e do fiado; desistir não muda nada', async () => {
    aceitar = false; chamadas.length = 0
    await item('Pedro Silva').click(); await excluir.click()
    await dlg.getByRole('button', { name: 'Excluir cliente' }).waitFor()
    await page.waitForFunction(() => !document.querySelector('.btn.danger')?.disabled)
    assert.match(pergunta, /1 horário marcado/); assert.match(pergunta, /80,00 de fiado/)
    assert.equal(chamadas.length, 0)
    aceitar = true
    await dlg.getByRole('button', { name: 'Fechar' }).click()
  })
  await passo('sem a Gestão, o aviso diz que não conferiu; excluir tira da lista sem apagar o registro', async () => {
    semGestao = true
    await item('Cadastro errado').click(); await excluir.click()
    await dlg.waitFor({ state: 'detached' })
    assert.match(pergunta, /Não consegui conferir/)
    await page.getByText('Cadastro errado foi excluído da lista.').waitFor()
    await item('Cadastro errado').waitFor({ state: 'detached' }) // a lista recarrega depois do aviso
    assert.equal(await page.locator('.list .card').count(), 2)
    assert.equal(clientes.length, 3); assert.ok(clientes[2].deleted_at)
  })
  await passo('WhatsApp não abre a edição, e cliente novo não mostra excluir', async () => {
    const [nova] = await Promise.all([ctx.waitForEvent('page'), item('Pedro Silva').getByRole('link', { name: 'Enviar WhatsApp' }).click()])
    assert.equal(await item('Maria').getByRole('link', { name: 'WhatsApp', exact: true }).count(), 1) // ainda não foi atendida: conversa simples
    await nova.close(); assert.equal(await dlg.count(), 0)
    await page.getByRole('button', { name: '+ Novo cliente' }).click()
    await dlg.waitFor(); assert.equal(await excluir.count(), 0)
  })
  await ctx.close()
}
await browser.close()
if (falhas.length) { console.log(falhas); process.exitCode = 1 }
