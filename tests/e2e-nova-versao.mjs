// Aviso "Nova versão" com o service worker de verdade, em cada app. Usa a pasta dist/ e simula uma segunda publicação:
//   npm run build && node tests/e2e-nova-versao.mjs
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readdir, readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

const dist = new URL('../dist/', import.meta.url).pathname
const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' }
// Telas sob demanda: somem na segunda publicação, como os arquivos com nome antigo na hospedagem
const SOB_DEMANDA = /assets\/(CaixaNoApp|ComandaNoApp)-[\w-]+\.js/
const publicar = async () => {
  const site = { versao: 1 }
  const server = createServer(async (req, res) => {
    const { versao } = site
    let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (p.endsWith('/')) p += 'index.html'
    try {
      if (versao > 1 && SOB_DEMANDA.test(p)) throw new Error('arquivo antigo')
      let corpo = await readFile(join(dist, p))
      // "Publicação" nova: o HTML muda e, com ele, a revisão gravada no sw.js
      if (p.endsWith('.html')) corpo = corpo.toString().replace('<html', `<html data-versao="${versao}"`)
      if (p === '/sw.js' && versao > 1) {
        const antes = corpo.toString()
        corpo = antes.replace(/revision:\s*"(\w+)"/g, `revision:"$1v${versao}"`).replace(/"revision":\s*"(\w+)"/g, `"revision":"$1v${versao}"`)
        assert.notEqual(corpo, antes, 'não achei as revisões no sw.js')
        const completo = corpo
        corpo = corpo.replace(/\{[^{}]*assets\/(?:CaixaNoApp|ComandaNoApp)-[^{}]*\},?/g, '')
        assert.notEqual(corpo, completo, 'não achei as telas sob demanda no sw.js')
      }
      res.writeHead(200, { 'content-type': tipos[extname(p)] ?? 'application/octet-stream', 'cache-control': 'max-age=0, must-revalidate' }).end(corpo)
    } catch { res.writeHead(404).end() }
  }).listen(0)
  await new Promise((ok) => server.once('listening', ok))
  return { site, server, base: `http://localhost:${server.address().port}` }
}
const telas = (await readdir(join(dist, 'assets'))).map((f) => '/assets/' + f).filter((f) => SOB_DEMANDA.test(f))
assert.equal(telas.length, 2)
const browser = await chromium.launch()

await Promise.all([['cliente', '/'], ['pro', '/barbearia/'], ['exclusive', '/exclusive/'], ['adm', '/adm/'], ['salon', '/salon/'], ['gestao', '/barbearia/#/demo-gestao']].map(async ([app, caminho]) => {
  const { site, server, base } = await publicar()
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
  await ctx.route(/supabase\.co/, (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, json: [] }))
  const page = await ctx.newPage()
  page.setDefaultTimeout(15000)
  const aviso = page.locator('.nova-versao')
  const versaoNaTela = () => page.evaluate(() => document.documentElement.dataset.versao)
  const voltarAoApp = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  try {
    await page.goto(base + caminho)
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await page.waitForTimeout(500)
    assert.equal(await aviso.count(), 0, 'não avisa na primeira visita')
    await page.reload()
    await page.waitForTimeout(500)
    assert.equal(await aviso.count(), 0, 'não avisa sem versão nova')

    site.versao = 2
    await page.evaluate(() => { window.telaAberta = true })
    await voltarAoApp()
    await aviso.waitFor()
    await page.waitForTimeout(500)
    assert.equal(await page.evaluate(() => window.telaAberta), true, 'não recarrega sozinho')
    assert.equal(await versaoNaTela(), '1')
    // As telas sob demanda da versão aberta continuam abrindo, mesmo já apagadas do site e do cache
    for (const t of telas) {
      assert.equal(await page.evaluate((u) => fetch(u).then((r) => r.status), t), 404)
      await page.evaluate((u) => import(u).then(() => {}), t)
    }
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${app}.png` })

    await aviso.getByLabel('Fechar aviso').click()
    assert.equal(await aviso.count(), 0, 'dá para fechar')
    await voltarAoApp()
    await aviso.waitFor() // e volta ao reabrir o app

    const url = page.url()
    await Promise.all([page.waitForEvent('load'), aviso.getByText('Toque para atualizar').click()])
    assert.equal(await versaoNaTela(), '2', 'abre a versão nova')
    assert.equal(page.url(), url, 'continua na mesma tela')
    await page.waitForTimeout(500)
    assert.equal(await aviso.count(), 0, 'o aviso some depois de atualizar')
    console.log('ok  ', app)
  } catch (e) { console.log('FALHOU', app, e.message); process.exitCode = 1 }
  await ctx.close()
  server.close()
}))
await browser.close()
