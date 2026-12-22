// Teste de ponta a ponta do BLS Salon PRO contra o Supabase LOCAL (nunca produção).
// Uso: suba o Supabase local (supabase/salon/local/validar_fase2.sh), rode o app com
//   VITE_SUPABASE_URL=<API local> VITE_SUPABASE_KEY=<anon local> npx vite --port 5199
// e depois: node tests/salon/e2e-salon.cjs  (usa psql em 127.0.0.1:54322 para aprovar o salão de teste)
const { chromium } = require('playwright'); const { execSync } = require('node:child_process'); (async () => {
const B = (process.env.SALON_URL || 'http://localhost:5199') + '/salon/'
const sql = (q) => execSync(`psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -Atc "${q.replace(/"/g, '\\"')}"`, { env: { ...process.env, PGPASSWORD: 'postgres' } }).toString().trim()
const out = process.env.OUT || '/tmp/salon_e2e/'
const R = []
const ok = (name, cond, extra = '') => { R.push(`${cond ? 'OK  ' : 'FAIL'} ${name}${extra ? ' · ' + extra : ''}`); console.log(R.at(-1)) }
const stamp = Date.now()
const owner = `dona${stamp}@teste.local`, pro = `pro${stamp}@teste.local`, cli = `cli${stamp}@teste.local`
const browser = await chromium.launch()
const errors = []
async function ctx(name) {
  const c = await browser.newContext({ viewport: { width: 420, height: 900 } })
  const p = await c.newPage()
  p.on('pageerror', (e) => errors.push(name + ': ' + e.message))
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(name + ' console: ' + m.text()) })
  return p
}
async function signup(p, email, name) {
  await p.goto(B + '#/entrar')
  await p.getByRole('button', { name: 'Criar conta' }).last().click()
  await p.getByLabel('Nome').fill(name)
  await p.getByLabel('E-mail').fill(email)
  await p.getByLabel('Senha').fill('senha123')
  await p.locator('form button.primary').click()
  await p.getByRole('button', { name: 'Conta', exact: true }).waitFor({ timeout: 10000 })
}
const shot = (p, n) => p.screenshot({ path: out + n + '.png', fullPage: true })

try {
  // 1) Dona cadastra o salão
  const o = await ctx('dona')
  await signup(o, owner, 'Ana Dona')
  await o.goto(B + '#/cadastrar')
  await o.getByLabel('Nome do salão').fill('Studio Rosé ' + stamp)
  await o.getByLabel('Cidade').fill('São Paulo')
  await o.getByLabel('Bairro').fill('Pinheiros')
  await o.getByRole('button', { name: 'Cadastrar salão' }).click()
  await o.getByRole('heading', { name: 'Salão', exact: true }).waitFor({ timeout: 10000 })
  await shot(o, '01_salao')
  const org = sql(`select id||'|'||slug from organizations where name='Studio Rosé ${stamp}'`).split('|')
  ok('cadastro do salão cria org do segmento salon', sql(`select segment from organizations where id='${org[0]}'`) === 'salon')
  ok('conta da dona vira salon_pro', sql(`select a.product from private.account_products a join auth.users u on u.id=a.user_id where u.email='${owner}'`) === 'salon_pro')
  await o.getByLabel('Endereço').fill('Rua dos Pinheiros, 100')
  await o.getByRole('button', { name: 'Salvar dados' }).click()
  await o.getByText('Dados do salão salvos.').waitFor()
  await o.getByLabel('Eu confirmo cada pedido antes').check()

  // 2) Serviços e categorias
  await o.goto(B + '#/painel/servicos')
  await o.getByRole('button', { name: '+ Cabelo' }).click()
  await o.getByRole('button', { name: '+ Unhas' }).waitFor()
  await o.getByRole('button', { name: '+ Unhas' }).click()
  await o.waitForTimeout(500)
  for (const [n, cat, price, d, pause] of [['Escova', 'Cabelo', '80', '45', false], ['Coloração', 'Cabelo', '220', '120', true], ['Manicure', 'Unhas', '45', '40', false]]) {
    await o.getByRole('button', { name: 'Novo serviço' }).click()
    await o.getByLabel('Nome', { exact: true }).fill(n)
    await o.getByLabel('Categoria').selectOption({ label: cat })
    await o.getByLabel('Preço (R$)').fill(price)
    await o.getByLabel('Duração (min)').fill(d)
    if (pause) await o.getByLabel(/Tem pausa no meio/).check()
    await o.getByRole('button', { name: 'Salvar serviço' }).click()
    await o.getByRole('heading', { name: n }).waitFor({ timeout: 8000 })
  }
  await shot(o, '02_servicos')
  ok('3 serviços gravados', sql(`select count(*) from services where organization_id='${org[0]}'`) === '3')
  ok('coloração com pausa', sql(`select processing_minutes||'/'||processing_offset_minutes from services where organization_id='${org[0]}' and name='Coloração'`) === '30/30')

  // 3) Horário da dona (2 turnos na segunda e copiar para a semana)
  await o.goto(B + '#/painel/equipe')
  await o.getByRole('button', { name: 'Horários e bloqueios' }).first().click()
  const monday = o.locator('[data-weekday="1"]')
  await monday.getByRole('button', { name: 'Trabalha neste dia' }).click()
  await monday.getByRole('button', { name: 'Adicionar turno' }).waitFor()
  await monday.getByRole('button', { name: 'Adicionar turno' }).click()
  await o.waitForTimeout(600)
  await monday.getByRole('button', { name: 'Copiar para segunda a sábado' }).click()
  await o.waitForTimeout(1500)
  await shot(o, '03_horarios')
  const prof = sql(`select id from professionals where organization_id='${org[0]}'`)
  ok('2 turnos em 6 dias (12 linhas)', sql(`select count(*) from availability where professional_id='${prof}'`) === '12', sql(`select string_agg(weekday||' '||start_time||'-'||end_time, ', ' order by weekday,start_time) from availability where professional_id='${prof}'`))

  // 4) Convite para profissional
  await o.getByRole('button', { name: 'Voltar para a equipe' }).click()
  await o.getByRole('button', { name: 'Convidar profissional' }).click()
  await o.getByLabel('Nome', { exact: true }).fill('Bia Manicure')
  await o.getByRole('button', { name: 'Criar convite' }).click()
  const link = await o.locator('.modal input[readonly]').inputValue()
  ok('convite gera link /salon/#/convite/', /\/salon\/#\/convite\/[A-Za-z0-9_-]+/.test(link))
  await o.getByRole('button', { name: 'Fechar' }).click()

  // 5) Profissional aceita
  const p = await ctx('pro')
  await p.goto(link)
  await p.getByRole('link', { name: 'Entrar para aceitar' }).click()
  await p.getByRole('button', { name: 'Criar conta' }).last().click()
  await p.getByLabel('Nome').fill('Bia')
  await p.getByLabel('E-mail').fill(pro)
  await p.getByLabel('Senha').fill('senha123')
  await p.locator('form button.primary').click()
  await p.getByRole('button', { name: 'Aceitar convite' }).click({ timeout: 10000 })
  await p.getByRole('heading', { name: 'Minha agenda' }).waitFor({ timeout: 10000 })
  await shot(p, '05_pro_agenda')
  ok('profissional entra com papel professional', sql(`select m.role from organization_members m join auth.users u on u.id=m.user_id where u.email='${pro}'`) === 'professional')
  const bia = sql(`select p.id from professionals p join auth.users u on u.id=p.user_id where u.email='${pro}'`)
  // horário da Bia pela dona (profissional não edita o próprio horário por padrão)
  sql(`insert into availability (organization_id, professional_id, weekday, start_time, end_time, active) select '${org[0]}', '${bia}', d, '09:00', '18:00', true from generate_series(1,6) d`)

  // 6) Equipe BLS aprova (local) e lista o salão
  sql(`update organizations set approval_status='approved', listed=true where id='${org[0]}'`)
  const hasSub = sql(`select count(*) from organization_subscriptions where organization_id='${org[0]}'`)
  if (hasSub === '0') sql(`insert into organization_subscriptions (organization_id, plan_code, status, current_period_end) select '${org[0]}', (select code from plans limit 1), 'trial', now() + interval '30 days'`)

  // 7) Cliente agenda
  const c = await ctx('cliente')
  await c.goto(B)
  await c.getByPlaceholder('Buscar por nome').fill('Studio Rosé ' + stamp)
  await c.getByRole('link', { name: new RegExp('Studio Rosé ' + stamp) }).click()
  await c.getByRole('button', { name: /Escova/ }).click()
  await c.getByRole('button', { name: /Manicure/ }).click()
  await c.getByRole('button', { name: 'Ao mesmo tempo' }).click()
  // próxima segunda
  const days = c.locator('.days .day')
  let found = false
  for (let i = 1; i < 10 && !found; i++) {
    await days.nth(i).click()
    await c.waitForTimeout(700)
    if (await c.locator('.slots .slot').count()) found = true
  }
  ok('cliente vê horários livres (2 serviços ao mesmo tempo)', found)
  await c.locator('.slots .slot').first().click()
  await shot(c, '07_cliente_resumo')
  await c.getByRole('button', { name: 'Entrar para confirmar' }).click()
  await c.getByRole('button', { name: 'Criar conta' }).last().click()
  await c.getByLabel('Nome').fill('Carla Cliente')
  await c.getByLabel('E-mail').fill(cli)
  await c.getByLabel('Senha').fill('senha123')
  await c.locator('form button.primary').click()
  await c.getByRole('button', { name: 'Conta', exact: true }).waitFor({ timeout: 10000 })
  await c.getByLabel('WhatsApp').waitFor({ timeout: 10000 })
  ok('escolha continua depois do login', (await c.locator('.slot.on').count()) === 1)
  await c.getByLabel('WhatsApp').fill('11987654321')
  await c.getByRole('button', { name: 'Pedir este horário' }).click()
  await c.getByRole('heading', { name: 'Pedido enviado' }).waitFor({ timeout: 10000 })
  ok('pedido fica pendente (aprovação manual)', sql(`select status from visits where organization_id='${org[0]}'`) === 'pending')
  ok('2 profissionais diferentes na visita paralela', sql(`select count(distinct professional_id) from appointments a join visits v on v.id=a.visit_id where v.organization_id='${org[0]}'`) === '2')
  ok('conta da cliente segue sem produto profissional', sql(`select count(*) from private.account_products a join auth.users u on u.id=a.user_id where u.email='${cli}'`) === '0')
  await c.getByRole('link', { name: 'Meus horários' }).first().click()
  await c.getByText('Aguardando confirmação').waitFor()
  await shot(c, '07b_meus_horarios')

  // 8) Dona confirma na agenda
  const vdate = sql(`select to_char(starts_at at time zone 'America/Sao_Paulo','YYYY-MM-DD') from visits where organization_id='${org[0]}'`)
  await o.goto(B + '#/painel')
  await o.getByText('1 pedido aguarda confirmação.').waitFor({ timeout: 8000 })
  const d = Number(vdate.slice(8))
  await o.locator('.days .day', { has: o.locator('b', { hasText: new RegExp('^' + d + '$') }) }).first().click()
  await o.getByRole('button', { name: 'Confirmar' }).click()
  await o.getByText('Confirmado').first().waitFor()
  await shot(o, '08_agenda_dona')
  ok('dona confirma: visita aprovada', sql(`select status from visits where organization_id='${org[0]}'`) === 'approved')

  // 9) Profissional vê só o próprio item
  await p.reload()
  await p.locator('.days .day', { has: p.locator('b', { hasText: new RegExp('^' + d + '$') }) }).first().click()
  await p.waitForTimeout(1000)
  const items = await p.locator('.item-line').count()
  ok('profissional vê só o próprio serviço da visita', items === 1, `itens=${items}`)
  await shot(p, '09_pro_agenda')
  await p.goto(B + '#/pro/clientes'); await p.waitForTimeout(800)
  ok('profissional vê a cliente que atende', await p.getByText('Carla Cliente').count() > 0)
  await p.goto(B + '#/painel'); await p.waitForTimeout(800)
  ok('profissional não abre o painel do gestor', /#\/pro/.test(p.url()))

  // 10) Concluir e relatório
  await o.getByRole('button', { name: 'Concluir atendimento' }).click()
  await o.getByText('Concluído').first().waitFor()
  await o.goto(B + '#/painel/relatorios')
  const ym = vdate.slice(0, 7)
  await o.locator('input[type=month]').fill(ym)
  await o.waitForTimeout(800)
  await shot(o, '10_relatorios')
  ok('relatório mostra R$ 125 faturado', (await o.locator('.stat b').first().innerText()).replace(/\s/g, ' ').includes('125,00'))

  // 11) Conta do Barber PRO não usa o Salon como profissional
  const bx = await ctx('barber')
  const bmail = `barber${stamp}@teste.local`
  await signup(bx, bmail, 'Leo Barbeiro')
  sql(`insert into private.account_products (user_id, product, bound_via) select id, 'barber_pro', 'backfill' from auth.users where email='${bmail}'`)
  await bx.goto(B + '#/'); await bx.reload()
  await bx.goto(B + '#/cadastrar')
  await bx.getByText(/está cadastrado no BLS Barber PRO/).waitFor({ timeout: 8000 })
  await shot(bx, '11_barber_no_salon')
  ok('e-mail do Barber PRO não cadastra salão (tela)', true)
  // 12) Dona do salão no app do Barber vai para o Salon
  await o.goto(B.replace('/salon/', '/barbearia/'))
  await o.waitForURL(/\/salon\//, { timeout: 10000 }).catch(() => {})
  ok('conta do Salon no app Barber PRO vai para /salon/', /\/salon\//.test(o.url()), o.url())
  await o.goto(B.replace('/salon/', '/'))
  await o.waitForURL(/\/salon\//, { timeout: 10000 }).catch(() => {})
  ok('conta do Salon no app do cliente Barber vai para /salon/', /\/salon\//.test(o.url()), o.url())
} catch (e) {
  ok('execução sem erro', false, String(e).slice(0, 300))
} finally {
  if (errors.length) console.log('ERROS DE PÁGINA:\n' + errors.slice(0, 10).join('\n'))
  await browser.close()
}
})()
