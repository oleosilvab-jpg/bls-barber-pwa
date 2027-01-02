// Instagram na vitrine: o profissional conecta a própria conta e escolhe as fotos que entram em "Meus trabalhos".
//   POST { acao, org, pro, ... } (com o login do app): conectar, concluir, listar, trazer, desconectar
//   GET  ?code&state (volta do Instagram)            : devolve ao app, que conclui já com o login do profissional
//   POST /desautorizar e /excluir (aviso da Meta)    : tira a chave; em /excluir, apaga também as fotos trazidas
// Publicar com verify_jwt = false: o login é conferido aqui, e os avisos da Meta vêm assinados.
// Segredos: INSTAGRAM_APP_ID e INSTAGRAM_APP_SECRET. Opcional: INSTAGRAM_ORIGENS (endereços do app, separados por vírgula).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { AcessoPerdido, assinarPedido, baixarFoto, conectar, type Conta, lerAvisoMeta, lerPedido, listarFotos, precisaRenovar, renovar, urlAutorizacao, voltaSegura } from '../_shared/instagram.ts'

const env = (k: string) => Deno.env.get(k)?.trim() ?? ''
const URL_BASE = env('SUPABASE_URL')
const FUNCAO = `${URL_BASE}/functions/v1/instagram`
const ORIGENS = (env('INSTAGRAM_ORIGENS') || 'https://bls-barber-pro.vercel.app').split(',').map((x) => x.trim())
const MAX_POR_VEZ = 10
const db = createClient(URL_BASE, env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info', 'access-control-allow-methods': 'POST, GET, OPTIONS' }
const responder = (corpo: unknown, status = 200) => Response.json(corpo, { status, headers: cors })

/** Mensagem que o profissional pode ler. Qualquer outro erro vira um aviso geral e vai para o registro. */
class Aviso extends Error { constructor(m: string, public status = 400) { super(m) } }
// deno-lint-ignore no-explicit-any
async function rpc<T = any>(nome: string, p: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(nome, p)
  if (error) throw error.code === 'P0001' ? new Aviso(error.message) : new Error(`${nome}: ${error.message}`)
  return data as T
}
async function apagarArquivos(filtro: Record<string, unknown>) {
  const fotos = await rpc<string[]>('instagram_photos_v1', filtro)
  for (let i = 0; i < fotos.length; i += 100) {
    const { error } = await db.storage.from('showcase').remove(fotos.slice(i, i + 100))
    if (error) throw error // as fotos continuam na lista e dá para tentar de novo
  }
}

type Corpo = { acao?: string; org?: string; pro?: string; volta?: string; code?: string; state?: string; depois?: string; fotos?: { id: string; caption?: string | null }[]; apagar?: boolean }

async function doApp(req: Request, conta: Conta) {
  const b = await req.json().catch(() => ({})) as Corpo
  const autorizacao = req.headers.get('authorization') ?? ''
  const { data: u } = await db.auth.getUser(autorizacao.replace(/^Bearer /i, ''))
  if (!u.user) throw new Aviso('Entre de novo no app.', 401)
  const uid = u.user.id, { org, pro } = b
  // A regra de quem pode usar é a mesma do botão, conferida no banco com o login da pessoa.
  const comoPessoa = createClient(URL_BASE, env('SUPABASE_ANON_KEY'), { auth: { persistSession: false }, global: { headers: { authorization: autorizacao } } })
  const { data: st } = await comoPessoa.rpc('instagram_status_v1', { p_organization_id: org, p_professional_id: pro })
  if (!st?.available) throw new Aviso('O Instagram ainda não está liberado para esta conta.', 403)

  if (b.acao === 'desconectar') {
    if (b.apagar) await apagarArquivos({ p_professional_id: pro })
    await rpc('instagram_disconnect_v1', { p_professional_id: pro, p_delete_photos: !!b.apagar })
    return {}
  }
  if (!conta.id || !conta.segredo) throw new Aviso('A conexão com o Instagram ainda não foi configurada.', 503)
  if (b.acao === 'conectar') {
    const volta = voltaSegura(b.volta, ORIGENS)
    if (!volta) throw new Aviso('Abra o app pelo endereço oficial para conectar.')
    return { url: urlAutorizacao(conta, await assinarPedido({ org: org!, pro: pro!, uid, volta, exp: Date.now() + 15 * 60e3 }, conta.segredo)) }
  }
  if (b.acao === 'concluir') {
    const p = await lerPedido(b.state ?? '', conta.segredo)
    // Precisa ser a mesma pessoa que começou: ninguém liga o Instagram de outro à própria vitrine.
    if (!p || p.uid !== uid || p.pro !== pro || p.org !== org || !b.code) throw new Aviso('A autorização venceu. Toque em Trazer do Instagram de novo.')
    const c = await conectar(conta, b.code)
    await rpc('instagram_save_connection_v1', { p_organization_id: org, p_professional_id: pro, p_user_id: uid, p_ig_id: c.id, p_ig_user_id: c.userId, p_username: c.username, p_token: c.token, p_expires_at: c.expira })
    return { username: c.username }
  }

  const [con] = await rpc<{ id: string; token: string; token_refreshed_at: string; imported: string[] }[]>('instagram_get_connection_v1', { p_professional_id: pro })
  if (!con) throw new AcessoPerdido()
  try {
    if (b.acao === 'listar') {
      if (!b.depois && precisaRenovar(con.token_refreshed_at)) {
        try {
          const nova = await renovar(con.token)
          await rpc('instagram_refresh_token_v1', { p_connection_id: con.id, p_token: nova.token, p_expires_at: nova.expira })
          con.token = nova.token
        } catch (e) { if (e instanceof AcessoPerdido) throw e; console.error('Renovação', e) } // a chave atual ainda vale
      }
      const r = await listarFotos(con.token, b.depois)
      return { ...r, fotos: r.fotos.map((f) => ({ ...f, na_vitrine: con.imported.includes(f.id) })) }
    }
    if (b.acao === 'trazer') {
      const pedidas = (Array.isArray(b.fotos) ? b.fotos : []).slice(0, MAX_POR_VEZ)
      let trazidas = 0, aviso: string | null = null
      const falhas: string[] = []
      // De trás para a frente: a primeira marcada fica no topo da vitrine.
      for (const f of pedidas.reverse()) {
        const id = String(f.id)
        if (con.imported.includes(id)) continue
        let caminho: string | null = null
        try {
          const foto = await baixarFoto(con.token, id)
          caminho = `${org}/${pro}/${crypto.randomUUID()}.${foto.ext}`
          const up = await db.storage.from('showcase').upload(caminho, foto.bytes, { contentType: foto.tipo, cacheControl: '31536000' })
          if (up.error) { caminho = null; throw up.error }
          const novo = await rpc<string | null>('instagram_add_post_v1', { p_connection_id: con.id, p_media_id: id, p_image_path: caminho, p_caption: f.caption ? String(f.caption) : null, p_user_id: uid })
          if (novo) trazidas++
          else await db.storage.from('showcase').remove([caminho])
        } catch (e) {
          if (caminho) await db.storage.from('showcase').remove([caminho]) // não deixa arquivo solto
          if (e instanceof AcessoPerdido) throw e
          falhas.push(id)
          if (e instanceof Aviso) { aviso = e.message; break } // vitrine cheia
          console.error('Foto', e)
        }
      }
      return { trazidas, falhas, aviso }
    }
  } catch (e) {
    if (e instanceof AcessoPerdido) await rpc('instagram_disconnect_v1', { p_professional_id: pro })
    throw e
  }
  throw new Aviso('Pedido inválido.')
}

async function daMeta(req: Request, conta: Conta, excluir: boolean) {
  const form = await req.formData().catch(() => null)
  const id = conta.segredo ? await lerAvisoMeta(String(form?.get('signed_request') ?? ''), conta.segredo) : null
  if (!id) throw new Aviso('Assinatura inválida.', 400)
  if (excluir) await apagarArquivos({ p_ig_id: id })
  await rpc('instagram_disconnect_v1', { p_ig_id: id, p_delete_photos: excluir, p_forget: excluir })
  const codigo = crypto.randomUUID().replace(/-/g, '')
  return excluir ? { url: `${FUNCAO}?exclusao=${codigo}`, confirmation_code: codigo } : {}
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors })
  const conta: Conta = { id: env('INSTAGRAM_APP_ID'), segredo: env('INSTAGRAM_APP_SECRET'), retorno: FUNCAO }
  const u = new URL(req.url), fim = u.pathname.split('/').pop()
  try {
    if (req.method === 'GET') {
      if (u.searchParams.has('exclusao')) return new Response('Pedido concluído. A conexão com o Instagram e as fotos trazidas dele foram apagadas do BLS.', { headers: { 'content-type': 'text/plain; charset=utf-8' } })
      const state = u.searchParams.get('state') ?? '', p = conta.segredo ? await lerPedido(state, conta.segredo) : null
      if (!p) return new Response('A autorização venceu. Volte ao app BLS e toque em Trazer do Instagram de novo.', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } })
      const code = u.searchParams.get('code')
      return Response.redirect(`${p.volta}?${new URLSearchParams(code ? { ig_code: code, ig_state: state } : { ig_recusado: '1' })}`, 302)
    }
    if (req.method !== 'POST') return responder({ erro: 'Pedido inválido.' }, 405)
    if (fim === 'desautorizar' || fim === 'excluir') return responder(await daMeta(req, conta, fim === 'excluir'))
    return responder(await doApp(req, conta))
  } catch (e) {
    if (e instanceof AcessoPerdido) return responder({ erro: e.message, reconectar: true }, 409)
    if (e instanceof Aviso) return responder({ erro: e.message }, e.status)
    console.error('Instagram', e instanceof Error ? e.message : e)
    return responder({ erro: 'O Instagram não respondeu agora. Tente de novo em alguns minutos.' }, 502)
  }
})
