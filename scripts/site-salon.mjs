// Monta o site próprio do BLS Salon PRO (ex.: bls-salon-pro.vercel.app) a partir do build comum (dist/):
// o Salon passa a abrir na raiz "/" em vez de "/salon/". Usado só pelo projeto do Salon na Vercel:
//   npm run build:salon
// Os outros apps continuam no build (o service worker precisa de todos os arquivos que lista),
// mas o projeto do Barber PRO, Exclusive e ADM segue usando "npm run build", sem esta etapa.
// Com --cliente (npm run build:salon-cliente) monta o site das clientes, BLS Salon: mesmo app,
// com nome, ícones e logo sem "PRO" (ex.: bls-salon.vercel.app).
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

const dist = new URL('../dist/', import.meta.url)
const md5 = (s) => createHash('md5').update(s).digest('hex')
const cliente = process.argv.includes('--cliente')
const paraCliente = (txt) => cliente
  ? txt.replaceAll('/icons/salon/', '/icons/salon-cliente/').replaceAll('BLS Salon PRO', 'BLS Salon').replaceAll('"Salon PRO"', '"BLS Salon"')
  : txt

// 1) A página do Salon vira a página inicial (caminhos "../" passam a "./").
const salon = await readFile(new URL('salon/index.html', dist), 'utf8')
const raiz = paraCliente(salon)
  .replace('href="../salon/manifest.webmanifest"', 'href="./manifest.webmanifest"')
  .replace(/(src|href)="\.\.\//g, '$1="./')
if (/(src|href)="\.\.\//.test(raiz)) throw new Error('sobrou caminho ../ na página do Salon')
await writeFile(new URL('index.html', dist), raiz)

// 2) O manifesto da raiz vira o do Salon (instalar o app abre o Salon na raiz).
const manifesto = paraCliente(await readFile(new URL('salon/manifest.webmanifest', dist), 'utf8'))
await writeFile(new URL('manifest.webmanifest', dist), manifesto)

// 3) O service worker guarda esses dois arquivos pela revisão: atualiza para o conteúdo novo,
//    senão o celular continuaria com a página antiga e o aviso "Nova versão" não apareceria.
const swUrl = new URL('sw.js', dist)
let sw = await readFile(swUrl, 'utf8')
for (const [url, corpo] of [['index.html', raiz], ['manifest.webmanifest', manifesto]]) {
  const re = new RegExp(`\\{url:"${url.replace('.', '\\.')}",revision:"[0-9a-f]+"\\}`)
  if (!re.test(sw)) throw new Error(`não achei ${url} no sw.js`)
  sw = sw.replace(re, `{url:"${url}",revision:"${md5(corpo)}"}`)
}
await writeFile(swUrl, sw)
console.log(`Site pronto: dist/index.html é o ${cliente ? 'BLS Salon (clientes)' : 'BLS Salon PRO'}.`)
