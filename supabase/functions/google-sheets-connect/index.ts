// Conecta a conta Google do proprietário e cria a planilha de gestão da barbearia a partir do modelo BLS.
//   POST { organization_id }  (com o login do app)  → { url } para autorizar no Google
//   GET  ?code&state          (volta do Google)     → cria a planilha, guarda o token no Vault e volta ao app
// Só dono/admin da barbearia pode conectar. O state é assinado e expira em 10 minutos.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { Sheets, trocarCodigo, urlAutorizacao } from '../_shared/google.ts'
import { ABAS_DADOS, CABECALHOS_EXTRAS, type Celula } from '../_shared/planilha.ts'
import modelo from '../_shared/modelo-gestao.json' with { type: 'json' }

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const APP_URL = Deno.env.get('APP_URL') ?? 'https://bls-barber-pro.vercel.app/barbearia/'
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, apikey', 'access-control-allow-methods': 'POST, GET, OPTIONS' }

const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(Deno.env.get('OAUTH_STATE_SECRET')!), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
async function assinar(dados: object) {
  const corpo = b64(new TextEncoder().encode(JSON.stringify(dados)))
  return `${corpo}.${b64(await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(corpo)))}`
}
async function verificar(state: string) {
  const [corpo, sig] = state.split('.')
  const bin = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  if (!(await crypto.subtle.verify('HMAC', chave, bin, new TextEncoder().encode(corpo)))) throw new Error('state inválido')
  const d = JSON.parse(atob(corpo.replace(/-/g, '+').replace(/_/g, '/'))) as { org: string; uid: string; exp: number }
  if (d.exp < Date.now()) throw new Error('autorização expirada, tente de novo')
  return d
}

async function criarPlanilha(api: Sheets, nomeOrg: string) {
  const abas = [...modelo.abas.map((a) => a.nome), 'Histórico']
  await api.criar(`Gestão BLS · ${nomeOrg}`, abas)
  for (const aba of modelo.abas) {
    const celulas: Record<string, Celula> = { ...(aba.celulas as unknown as Record<string, Celula>) }
    for (const [col, titulo] of Object.entries(CABECALHOS_EXTRAS[aba.nome] ?? {})) celulas[`${col}4`] = titulo
    // datas do modelo (AAAA-MM-DD) viram DATE() para não depender da localidade
    for (const [k, v] of Object.entries(celulas)) if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) celulas[k] = `=DATE(${v.slice(0, 4)},${Number(v.slice(5, 7))},${Number(v.slice(8, 10))})`
    await api.gravarCelulas(aba.nome, celulas)
  }
  await api.gravarCelulas('Histórico', { A1: 'ID', B1: 'Aba', C1: 'Quando', D1: 'Motivo', E1: 'Linha removida (valores e fórmulas)' })
  // listas suspensas do modelo e cabeçalhos congelados; colunas de ID ficam visíveis (não editar)
  const req: unknown[] = []
  for (const aba of modelo.abas) {
    const sheetId = await api.sheetIdDe(aba.nome)
    req.push({ updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: ABAS_DADOS[aba.nome] ? 4 : 0 } }, fields: 'gridProperties.frozenRowCount' } })
    for (const v of aba.validacoes) {
      const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(v.intervalo)
      if (!m) continue
      const col = (s: string) => [...s].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1
      req.push({ setDataValidation: { range: { sheetId, startRowIndex: Number(m[2]) - 1, endRowIndex: ABAS_DADOS[aba.nome] ? 5000 : Number(m[4] ?? m[2]), startColumnIndex: col(m[1]), endColumnIndex: col(m[3] ?? m[1]) + 1 },
        rule: { condition: { type: 'ONE_OF_LIST', values: v.lista.map((x) => ({ userEnteredValue: x })) }, strict: false, showCustomUi: true } } })
    }
    const id = CABECALHOS_EXTRAS[aba.nome] && ABAS_DADOS[aba.nome]?.colId
    if (id) req.push({ addProtectedRange: { protectedRange: { range: { sheetId, startColumnIndex: col1(id), endColumnIndex: col1(id) + 1 }, description: 'ID usado pelo app. Não altere.', warningOnly: true } } })
  }
  await api.batch(req)
  return api.spreadsheetId
}
const col1 = (s: string) => [...s].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors })
  try {
    if (req.method === 'POST') {
      const jwt = req.headers.get('authorization')?.replace('Bearer ', '') ?? ''
      const { data: u } = await db.auth.getUser(jwt)
      if (!u.user) return new Response('entre no app', { status: 401, headers: cors })
      const { organization_id } = await req.json()
      const { data: m } = await db.from('organization_members').select('role').eq('organization_id', organization_id).eq('user_id', u.user.id).eq('status', 'active').in('role', ['owner', 'admin']).maybeSingle()
      if (!m) return new Response('só o proprietário ou administrador conecta a planilha', { status: 403, headers: cors })
      const state = await assinar({ org: organization_id, uid: u.user.id, exp: Date.now() + 10 * 60e3 })
      return Response.json({ url: urlAutorizacao(state) }, { headers: cors })
    }
    const url = new URL(req.url)
    const s = await verificar(url.searchParams.get('state') ?? '')
    const tok = await trocarCodigo(url.searchParams.get('code') ?? '')
    if (!tok.refresh_token) throw new Error('O Google não devolveu acesso permanente. Remova o acesso do app na conta Google e conecte de novo.')
    const email = tok.id_token ? JSON.parse(atob(tok.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email : null
    const { data: con } = await db.rpc('sheets_get_connection_v1', { p_org: s.org }).maybeSingle<{ spreadsheet_id: string | null }>()
    let planilha = con?.spreadsheet_id ?? null
    if (!planilha) {
      const { data: org } = await db.from('organizations').select('name').eq('id', s.org).single()
      planilha = await criarPlanilha(new Sheets(tok.access_token, ''), org!.name)
    }
    await db.rpc('sheets_save_connection_v1', { p_org: s.org, p_user: s.uid, p_email: email, p_refresh_token: tok.refresh_token, p_spreadsheet_id: planilha })
    await db.rpc('sheets_enqueue_all_v1', { p_org: s.org })
    return Response.redirect(`${APP_URL}#/gestao?sheets=conectado`, 302)
  } catch (e) {
    const msg = encodeURIComponent(e instanceof Error ? e.message : 'erro')
    return Response.redirect(`${APP_URL}#/gestao?sheets=erro&msg=${msg}`, 302)
  }
})
