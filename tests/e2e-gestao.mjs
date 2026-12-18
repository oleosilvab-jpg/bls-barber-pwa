// Teste de ponta a ponta da gestão (dados fictícios). Rodar com o servidor de desenvolvimento no ar:
//   npx vite --port 5179 & node tests/e2e-gestao.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import assert from 'node:assert/strict'

const URL = process.env.GESTAO_URL ?? 'http://localhost:5179/barbearia/#/demo-gestao'
const shots = process.env.SHOTS
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
page.setDefaultTimeout(6000)
const erros = []
page.on('pageerror', (e) => erros.push(e.message))
page.on('dialog', (d) => d.dismiss())
await page.goto(URL)
await page.evaluate(() => localStorage.clear())
await page.reload()

const nav = async (t) => {
  const abrir = page.getByRole('button', { name: 'Abrir menu' })
  if (await abrir.isVisible()) { await abrir.click(); await page.waitForTimeout(250) }
  await page.getByRole('navigation').getByRole('button', { name: t, exact: true }).click()
}
const status = () => page.locator('.g-status').innerText()
const metric = async (label) => (await page.locator('.g-metrics div', { has: page.locator('small', { hasText: new RegExp(`^${label}$`) }) }).locator('strong').innerText()).replace(/\s/g, ' ')
const dlg = () => page.locator('dialog[open]')
const area = page.locator('section[aria-label="Área de trabalho"]')
const passo = async (nome, f) => { try { await f(); console.log('ok  ', nome) } catch (e) { console.log('FALHOU', nome, '\n   ', e.message.split('\n').slice(0, 6).join(' | ')); process.exitCode = 1 } }
const shot = async (n) => shots && page.screenshot({ path: `${shots}/${n}.png`, fullPage: true })

await passo('Agenda abre no dia 15/05/2030 com os horários do modelo', async () => {
  await page.getByText('15/05/2030').first().waitFor()
  assert.equal(await page.locator('.g-slot.booked').count(), 2)
  await shot('01-agenda')
})

await passo('Caixa de 15/05 = planilha (Recebido 106, Saídas 22, Saldo 84)', async () => {
  await nav('Caixa')
  assert.equal(await metric('Recebido'), 'R$ 106,00')
  assert.equal(await metric('Saídas'), 'R$ 22,00')
  assert.equal(await metric('Saldo do dia'), 'R$ 84,00')
  await shot('02-caixa')
})

await passo('Resumo do mês de maio = planilha (Faturamento 265, Recebido 217, Resultado 90)', async () => {
  await nav('Resumo')
  await page.getByRole('button', { name: 'Mês', exact: true }).click()
  assert.equal(await metric('Faturamento'), 'R$ 265,00')
  assert.equal(await metric('Recebido'), 'R$ 217,00')
  assert.equal(await metric('Resultado'), 'R$ 90,00')
})

await passo('Encaixe: novo agendamento e bloqueio de sobreposição', async () => {
  await nav('Agenda')
  await page.getByRole('button', { name: /^10:00\s*Livre/ }).click()
  await dlg().getByLabel('Cliente').selectOption({ label: 'Cliente Exemplo D' })
  await dlg().getByLabel('Serviço').selectOption({ label: 'Corte exemplo' })
  await dlg().getByRole('button', { name: 'Salvar na agenda' }).click()
  await page.locator('.g-slot.booked', { hasText: 'Cliente Exemplo D' }).waitFor()
  await page.getByRole('button', { name: /^10:30\s*Livre/ }).click()
  await dlg().getByLabel('Hora').fill('10:15')
  await dlg().getByLabel('Cliente').selectOption({ label: 'Cliente Exemplo C' })
  await dlg().getByRole('button', { name: 'Salvar na agenda' }).click()
  await dlg().getByText('sobrepõe').waitFor()
  await dlg().getByRole('button', { name: 'Fechar janela' }).click()
})

let recebidoAntes
await passo('Comanda a partir da agenda: corte + produto em Pix entra no caixa e baixa o estoque', async () => {
  await nav('Caixa'); recebidoAntes = await metric('Recebido'); await nav('Agenda')
  await page.locator('.g-slot.booked', { hasText: 'Cliente Exemplo D' }).getByRole('button').click()
  await page.locator('.g-detail').getByRole('button', { name: 'Comanda', exact: true }).click()
  await page.getByRole('button', { name: '+ produto' }).click()
  await area.getByLabel('Produto', { exact: true }).selectOption({ label: 'Produto exemplo' })
  await area.getByLabel('Forma de pagamento').selectOption('Pix')
  assert.equal(await metric('Total'), 'R$ 94,00')
  await shot('03-comanda')
  await page.getByRole('button', { name: 'Finalizar comanda' }).click()
  assert.match(await status(), /Comanda gravada/)
  await nav('Caixa')
  assert.equal(await metric('Recebido'), 'R$ 200,00')
  await nav('Estoque')
  assert.equal(await page.locator('tr', { hasText: 'Produto exemplo' }).locator('td').nth(4).innerText(), '8')
})

await passo('Reabrir a comanda e editar atualiza a mesma venda (sem duplicar)', async () => {
  await nav('Agenda')
  await page.locator('.g-slot.booked', { hasText: 'Cliente Exemplo D' }).getByRole('button').click()
  await page.getByRole('button', { name: 'Reabrir comanda' }).click()
  await area.getByLabel('Valor (R$)').first().fill('80')
  await page.getByRole('button', { name: 'Finalizar comanda' }).click()
  assert.match(await status(), /Mesma comanda atualizada/)
  await nav('Caixa')
  assert.equal(await metric('Recebido'), 'R$ 204,00')
  assert.equal(await page.locator('.g-record', { hasText: 'Cliente Exemplo D' }).count(), 1)
})

await passo('Valor pago diferente do total é bloqueado', async () => {
  await nav('Comanda')
  await area.getByLabel('Cliente').selectOption({ label: 'Cliente Exemplo A' })
  await area.getByLabel('Serviço').selectOption({ label: 'Barba exemplo' })
  await area.getByLabel('Forma de pagamento').selectOption('Dinheiro')
  await area.getByLabel('Valor pago (R$)').fill('40')
  await page.getByRole('button', { name: 'Finalizar comanda' }).click()
  assert.match(await status(), /Valor pago difere/)
})

await passo('Fiado vai para A receber e não entra no caixa; entrada de saldo quita', async () => {
  await area.getByLabel('Valor pago (R$)').fill('')
  await area.getByLabel('Forma de pagamento').selectOption('Fiado')
  await page.getByRole('button', { name: 'Finalizar comanda' }).click()
  await nav('Caixa')
  assert.equal(await metric('Recebido'), 'R$ 204,00')
  await nav('A receber')
  assert.equal(await metric('Total pendente'), 'R$ 81,00') // 33 do modelo + 48 novos
  await page.locator('.g-record', { hasText: 'Cliente Exemplo A' }).getByRole('button', { name: 'Receber' }).click()
  await dlg().getByRole('button', { name: 'Entrada' }).click()
  await dlg().getByLabel('Valor (R$)').fill('48')
  await dlg().getByRole('button', { name: 'Confirmar' }).click()
  await dlg().getByRole('button', { name: 'Fechar janela' }).click()
  assert.equal(await metric('Total pendente'), 'R$ 33,00')
  await nav('Caixa')
  assert.equal(await metric('Recebido'), 'R$ 252,00')
})

await passo('Despesa pela Saída do caixa e cancelamento com histórico', async () => {
  await page.getByRole('button', { name: 'Saída', exact: true }).click()
  await dlg().getByLabel('Descrição').fill('Lâminas')
  await dlg().getByLabel('Valor (R$)').fill('10')
  await dlg().getByRole('button', { name: 'Salvar saída' }).click()
  assert.equal(await metric('Saídas'), 'R$ 32,00')
  await nav('Despesas')
  await page.locator('.g-record', { hasText: 'Lâminas' }).getByRole('button', { name: 'Cancelar' }).click()
  assert.equal(await page.locator('.g-record.off', { hasText: 'Lâminas' }).count(), 1)
  await nav('Caixa')
  assert.equal(await metric('Saídas'), 'R$ 22,00')
})

await passo('Caixa fechado bloqueia edição; reabrir libera', async () => {
  await page.getByRole('button', { name: 'Fechar caixa' }).click()
  await dlg().getByRole('button', { name: 'Confirmar' }).click()
  await page.getByText('Caixa FECHADO').waitFor()
  await page.locator('.g-record', { hasText: 'Cliente Exemplo D' }).getByRole('button').first().click()
  await page.getByRole('button', { name: 'Finalizar comanda' }).click()
  assert.match(await status(), /Caixa fechado/)
  await nav('Caixa')
  await page.getByRole('button', { name: 'Reabrir caixa' }).click()
  await dlg().getByRole('button', { name: 'Confirmar' }).click()
  await page.getByText('Caixa ABERTO').waitFor()
})

await passo('Cancelar comanda estorna caixa e estoque, mantendo o registro', async () => {
  await page.locator('.g-record', { hasText: 'Cliente Exemplo D' }).getByRole('button').first().click()
  await page.getByRole('button', { name: 'Cancelar comanda' }).click()
  await dlg().getByLabel('Motivo').fill('Lançada por engano')
  await dlg().getByRole('button', { name: 'Confirmar cancelamento' }).click()
  assert.equal(await metric('Recebido'), 'R$ 154,00')
  assert.equal(await page.locator('.g-record.off', { hasText: 'Comanda cancelada' }).count(), 1)
  await nav('Estoque')
  assert.equal(await page.locator('tr', { hasText: 'Produto exemplo' }).locator('td').nth(4).innerText(), '9')
})

await passo('Pacote: venda entra no Diário e o uso na comanda baixa um crédito', async () => {
  await nav('Pacotes')
  await page.getByRole('button', { name: 'Vender pacote' }).click()
  await dlg().getByLabel('Cliente').selectOption({ label: 'Cliente Exemplo A' })
  await dlg().getByLabel('Valor (R$)').fill('120')
  await dlg().getByRole('button', { name: 'Salvar venda' }).click()
  await nav('Comanda')
  await area.getByLabel('Cliente').selectOption({ label: 'Cliente Exemplo A' })
  await area.getByLabel('Serviço').selectOption({ label: 'Corte exemplo' })
  await area.getByLabel('Valor (R$)').first().fill('0')
  await area.getByLabel('Forma de pagamento').selectOption('Pacote')
  await area.getByLabel('Pacote do cliente').selectOption({ index: 1 })
  await page.getByRole('button', { name: 'Finalizar comanda' }).click()
  await nav('Pacotes')
  await page.locator('.g-record', { hasText: 'Cliente Exemplo A' }).getByText('Cabelo 3/4').waitFor()
})

await passo('Clientes: cadastro e busca', async () => {
  await nav('Clientes')
  await page.getByRole('button', { name: '+ cliente' }).click()
  await dlg().getByLabel('Nome').fill('Cliente Exemplo E')
  await dlg().getByRole('button', { name: 'Salvar' }).click()
  await area.getByLabel('Buscar nome').fill('exemplo e')
  assert.equal(await page.locator('.g-record').count(), 1)
})

await passo('Config: comissão nova só muda lançamentos sem taxa gravada (linhas do modelo)', async () => {
  const valor = async () => Number((await page.locator('.g-record', { hasText: 'Profissional A' }).locator('b').innerText()).replace(/[^0-9,]/g, '').replace(',', '.'))
  await nav('Comissões')
  const antes = await valor()
  await nav('Config')
  await page.locator('.g-record', { hasText: 'Profissional A' }).getByRole('button', { name: 'Editar' }).click()
  await dlg().getByLabel('% geral de comissão').fill('40')
  await dlg().getByRole('button', { name: 'Salvar' }).click()
  await nav('Comissões')
  // Só o corte (76) e a venda de pacote (96) do modelo não têm taxa histórica: 20 pontos a menos = 34,40.
  assert.equal(Math.round((antes - (await valor())) * 100) / 100, 34.4)
})

await passo('Metas: definir meta e ver % no Dashboard', async () => {
  await nav('Metas')
  const inp = area.getByLabel('Meta de faturamento de Maio')
  await inp.fill('500'); await inp.blur()
  await nav('Dashboard')
  await page.getByText('de R$ 500,00').waitFor()
  await shot('04-dashboard')
})

await passo('Sincronização: pendente → sincronizado; falha vira erro e recupera', async () => {
  await nav('Sincronização')
  await page.waitForTimeout(2500)
  assert.equal(await metric('Pendente'), '0')
  assert.equal(await metric('Erro'), '0')
  await area.getByLabel('Simular Google fora do ar').check()
  await nav('Despesas')
  await page.getByRole('button', { name: '+ despesa' }).click()
  await dlg().getByLabel('Descrição').fill('Energia teste')
  await dlg().getByLabel('Valor (R$)').fill('5')
  await dlg().getByRole('button', { name: 'Salvar saída' }).click()
  await page.locator('.g-record', { hasText: 'Energia teste' }).getByText('Pendente').waitFor()
  await page.locator('.g-record', { hasText: 'Energia teste' }).getByText('Erro').waitFor({ timeout: 5000 })
  await nav('Sincronização')
  await area.getByLabel('Simular Google fora do ar').uncheck()
  await page.getByRole('button', { name: 'Tentar de novo agora' }).click()
  await page.waitForTimeout(2000)
  assert.equal(await metric('Erro'), '0')
  await shot('05-sync')
})

await passo('Barbeiro vê só Agenda, Comanda, Clientes e Minhas comissões', async () => {
  await page.getByLabel('Ver como').selectOption('barber')
  const botoes = await page.getByRole('navigation').getByRole('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')))
  assert.deepEqual(botoes, ['Agenda', 'Comanda', 'Clientes', 'Minhas comissões'])
})

await passo('Consulta do dono é somente leitura', async () => {
  await page.getByLabel('Ver como').selectOption('owner')
  await page.getByRole('button', { name: 'Ver consulta do dono' }).click()
  assert.equal(await page.getByRole('navigation').getByRole('button', { name: 'Comanda', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Encaixe' }).count(), 0)
})

await passo('Menu lateral no celular abre e fecha; Voltar retorna à tela anterior', async () => {
  await page.getByRole('button', { name: 'Voltar à gestão' }).click()
  await nav('Caixa')
  await nav('Despesas')
  assert.equal(await page.locator('.g-crumb').innerText(), 'Despesas')
  await page.getByRole('button', { name: 'Voltar', exact: true }).click()
  assert.equal(await page.locator('.g-crumb').innerText(), 'Caixa')
  await page.getByRole('button', { name: 'Abrir menu' }).click()
  await page.waitForTimeout(250)
  assert.ok(await page.locator('.g-menu-open').count())
  await page.getByRole('button', { name: 'Fechar menu' }).click()
  assert.equal(await page.locator('.g-menu-open').count(), 0)
  await shot('07-menu-celular')
})

await passo('Desktop: menu à esquerda minimiza e expande', async () => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const largura = () => page.locator('.g-side').evaluate((e) => e.getBoundingClientRect().width)
  assert.ok((await largura()) > 200)
  await page.getByRole('button', { name: 'Minimizar menu' }).click()
  await page.waitForTimeout(300)
  assert.ok((await largura()) < 80)
  await nav('Dashboard')
  await shot('08-menu-minimizado')
  await page.getByRole('button', { name: 'Expandir menu' }).click()
  await page.waitForTimeout(300)
  assert.ok((await largura()) > 200)
})

await passo('Desktop: layout sem rolagem horizontal', async () => {
  await nav('Resumo'); await page.getByRole('button', { name: 'Ano', exact: true }).click()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await shot('06-resumo-desktop')
})

assert.deepEqual(erros, [], 'erros no console: ' + erros.join(' | '))
await browser.close()
console.log(process.exitCode ? 'Houve falhas.' : 'Todos os passos passaram.')
