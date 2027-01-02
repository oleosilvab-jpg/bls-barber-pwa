// Conversa com o Instagram (API com login do Instagram) e assinaturas. Sem nada do Deno, para os testes rodarem no Node.
const GRAPH = 'https://graph.instagram.com/v25.0'
const DIA = 864e5

export type Conta = { id: string; segredo: string; retorno: string }
export type Foto = { id: string; url: string; caption: string | null }
export type Pedido = { org: string; pro: string; uid: string; volta: string; exp: number }
type Midia = { id: string; caption?: string; media_type: string; media_url?: string; children?: { data: Midia[] } }

/** O Instagram não aceita mais a autorização: só conectando de novo. */
export class AcessoPerdido extends Error { constructor() { super('O Instagram pediu uma nova autorização. Conecte de novo.') } }
class ErroGraph extends Error {
  codigo: number
  constructor(codigo: number, m: string) { super(m); this.codigo = codigo }
}

// ---------- Assinaturas ----------
const txt = new TextEncoder()
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const deB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const chave = (segredo: string) => crypto.subtle.importKey('raw', txt.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])

export async function assinarPedido(p: Pedido, segredo: string) {
  const corpo = b64(txt.encode(JSON.stringify(p)))
  return `${corpo}.${b64(new Uint8Array(await crypto.subtle.sign('HMAC', await chave('pedido:' + segredo), txt.encode(corpo))))}`
}
async function abrir(corpo: string, sig: string, segredo: string) {
  try {
    if (await crypto.subtle.verify('HMAC', await chave(segredo), deB64(sig), txt.encode(corpo))) return JSON.parse(new TextDecoder().decode(deB64(corpo)))
  } catch { /* texto que não é assinatura */ }
  return null
}
export async function lerPedido(state: string, segredo: string, agora = Date.now()): Promise<Pedido | null> {
  const [corpo = '', sig = ''] = state.split('.')
  const p = await abrir(corpo, sig, 'pedido:' + segredo) as Pedido | null
  return p && p.exp > agora ? p : null
}
/** Aviso da Meta (signed_request = assinatura.dados). Devolve o id da conta. */
export async function lerAvisoMeta(signed: string, segredo: string): Promise<string | null> {
  const [sig = '', corpo = ''] = signed.split('.')
  const d = await abrir(corpo, sig, segredo)
  return d?.user_id ? String(d.user_id) : null
}

/** Só volta para endereços do BLS e só para as telas de trabalhos. */
export function voltaSegura(volta: unknown, origens: string[]): string | null {
  try {
    const u = new URL(String(volta))
    return origens.includes(u.origin) && !u.search && /^\/(barbearia|exclusive)\/$/.test(u.pathname) && /^#\/(painel\/conta\/)?trabalhos$/.test(u.hash) ? u.href : null
  } catch { return null }
}

// ---------- Autorização ----------
export function urlAutorizacao(c: Conta, state: string) {
  const u = new URL('https://www.instagram.com/oauth/authorize')
  u.search = new URLSearchParams({ client_id: c.id, redirect_uri: c.retorno, response_type: 'code', scope: 'instagram_business_basic', enable_fb_login: 'false', state }).toString()
  return u.toString()
}

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) })
  const d = await r.json().catch(() => null)
  if (r.ok && d && !d.error) return d as T
  const codigo = Number(d?.error?.code ?? d?.code ?? r.status)
  if (codigo === 190) throw new AcessoPerdido()
  // A mensagem da Meta fica só no registro do servidor; nunca o endereço, que leva a chave.
  throw new ErroGraph(codigo, `Instagram ${r.status}/${codigo}: ${d?.error?.message ?? d?.error_message ?? 'sem detalhe'}`)
}
const graph = <T>(caminho: string, token: string, q: Record<string, string> = {}) => pedir<T>(`${GRAPH}/${caminho}?${new URLSearchParams({ ...q, access_token: token })}`)
type Chave = { access_token: string; expires_in: number }
const validade = (k: Chave) => ({ token: k.access_token, expira: new Date(Date.now() + k.expires_in * 1000).toISOString() })

export async function conectar(c: Conta, code: string) {
  const r = await pedir<{ access_token?: string; data?: { access_token: string }[] }>('https://api.instagram.com/oauth/access_token', {
    method: 'POST', body: new URLSearchParams({ client_id: c.id, client_secret: c.segredo, grant_type: 'authorization_code', redirect_uri: c.retorno, code }),
  })
  const curta = r.access_token ?? r.data?.[0]?.access_token // a documentação mostra os dois formatos
  if (!curta) throw new Error('Instagram não devolveu a chave')
  const longa = await pedir<Chave>(`https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: c.segredo, access_token: curta })}`)
  const eu = await graph<{ id: string; user_id: string; username: string }>('me', longa.access_token, { fields: 'id,user_id,username' })
  return { ...validade(longa), id: String(eu.id), userId: String(eu.user_id), username: eu.username }
}

/** A chave vale 60 dias e só pode ser renovada depois de 24 h. */
export const precisaRenovar = (renovadaEm: string, agora = Date.now()) => agora - Date.parse(renovadaEm) > DIA
export const renovar = async (token: string) => validade(await pedir<Chave>(`https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: token })}`))

// ---------- Fotos ----------
/** Vídeos ficam de fora; cada foto de um carrossel aparece separada, com a legenda da publicação. */
export function soFotos(lista: Midia[]): Foto[] {
  return lista.flatMap((m) => (m.media_type === 'CAROUSEL_ALBUM' ? m.children?.data ?? [] : [m])
    .filter((x) => x.media_type === 'IMAGE' && x.media_url).map((x) => ({ id: x.id, url: x.media_url!, caption: m.caption ?? null })))
}

export async function listarFotos(token: string, depois?: string) {
  const ler = (legenda: boolean) => graph<{ data: Midia[]; paging?: { next?: string; cursors?: { after?: string } } }>('me/media', token, {
    fields: `id,${legenda ? 'caption,' : ''}media_type,media_url,children{id,media_type,media_url}`, limit: '24', ...(depois ? { after: depois } : {}),
  })
  // Se a Meta não liberar a legenda nesta conexão (erro 100, campo inválido), as fotos vêm sem ela.
  let legendas = true
  const r = await ler(true).catch((e) => { if (!(e instanceof ErroGraph) || e.codigo !== 100) throw e; legendas = false; return ler(false) })
  return { fotos: soFotos(r.data), legendas, mais: r.paging?.next ? r.paging.cursors?.after ?? null : null }
}

const TIPOS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const LIMITE = 3145728 // teto do bucket "showcase"
export async function baixarFoto(token: string, id: string) {
  if (!/^\d+$/.test(id)) throw new Error('Foto inválida')
  const m = await graph<Midia>(id, token, { fields: 'id,media_type,media_url' })
  if (m.media_type !== 'IMAGE' || !m.media_url) throw new Error('A publicação não é uma foto')
  const r = await fetch(m.media_url, { signal: AbortSignal.timeout(20000) })
  const tipo = r.headers.get('content-type')?.split(';')[0] ?? ''
  if (!r.ok || !(tipo in TIPOS)) throw new Error(`Foto não veio (${r.status} ${tipo})`)
  const bytes = new Uint8Array(await r.arrayBuffer())
  if (bytes.length > LIMITE) throw new Error('Foto grande demais')
  return { bytes, tipo, ext: TIPOS[tipo] }
}
