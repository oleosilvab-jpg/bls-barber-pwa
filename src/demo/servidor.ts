// Servidor de mentira da demonstração: responde no lugar do Supabase com os dados fictícios de ./dados.
// Cobre as consultas e funções que os apps usam. Uma função que não está aqui devolve um aviso, sem fingir que funcionou.
import { arquivoDemo, EU, gravarBancoDemo, guardarArquivoDemo, lerBancoDemo, sessaoDemo, usuarioDemo } from '../lib/demo'
import { addDays, localDateOf, onlyDigits, spToIso, weekdayOf } from '../lib/format'
import { acharRegiao, cobraPorRegiao, nomeRegiao, precosComAjuste, valorAjuste, type Regiao } from '../lib/regioes'
import { criarBanco, hhmm, minutos, PERMISSOES, type Banco, type Linha } from './dados'

let banco: Banco | null = null
function db(): Banco {
  if (banco) return banco
  try { banco = JSON.parse(lerBancoDemo() ?? 'null') as Banco | null } catch { /* guardado com defeito: começa de novo */ }
  if (!banco) { banco = criarBanco(); salvar() }
  return banco
}
const salvar = () => gravarBancoDemo(JSON.stringify(banco))

class Recusa extends Error {}
const recusar = (m: string): never => { throw new Recusa(m) }
const novo = () => crypto.randomUUID()
const agora = () => new Date().toISOString()
const um = (t: string, id: unknown) => db()[t].find((x) => x.id === id)
const daOrg = (t: string, org: unknown) => db()[t].filter((x) => x.organization_id === org)
const orgDoSlug = (slug: string) => db().organizations.find((o) => o.slug === slug)
const ATIVOS = ['pending', 'approved', 'completed']

// ---------- Tabelas (o pedaço do PostgREST que os apps usam) ----------
const PARA_UM: Record<string, string> = { clients: 'client_id', services: 'service_id', professionals: 'professional_id', appointments: 'appointment_id', plans: 'plan_code' }

function partes(s: string): string[] {
  const out: string[] = []
  let nivel = 0, atual = ''
  for (const c of s) {
    if (c === '(') nivel++
    if (c === ')') nivel--
    if (c === ',' && !nivel) { out.push(atual); atual = '' } else atual += c
  }
  return atual ? [...out, atual] : out
}
function escolher(l: Linha, colunas: string): Linha {
  if (!colunas || colunas === '*') return { ...l }
  const r: Linha = {}
  for (const p of partes(colunas)) {
    const m = p.match(/^(\w+)(?:!\w+)?\((.*)\)$/s)
    if (!m) { r[p] = l[p] ?? null; continue }
    const [, t, dentro] = m, fk = PARA_UM[t]
    if (fk in l) { const alvo = db()[t].find((x) => (t === 'plans' ? x.code : x.id) === l[fk]); r[t] = alvo ? escolher(alvo, dentro) : null }
    else r[t] = db()[t].filter((x) => x.client_id === l.id).map((x) => escolher(x, dentro)) // clientes com os horários deles
  }
  return r
}
const comparar = (a: unknown, b: unknown): number => {
  if (a === b) return 0
  if (a === null || a === undefined) return 1
  if (b === null || b === undefined) return -1
  // Datas com fusos diferentes valem pelo instante.
  if (typeof a === 'string' && typeof b === 'string' && /^\d{4}-\d\d-\d\dT/.test(a) && /^\d{4}-\d\d-\d\dT/.test(b)) return Date.parse(a) - Date.parse(b)
  return typeof a === 'string' && typeof b === 'string' ? a.localeCompare(b, 'pt-BR') : Number(a) - Number(b)
}
function passa(v: unknown, filtro: string): boolean {
  if (filtro.startsWith('not.')) return !passa(v, filtro.slice(4))
  const i = filtro.indexOf('.'), op = filtro.slice(0, i), x = filtro.slice(i + 1)
  if (op === 'is') return x === 'null' ? v === null || v === undefined : String(v) === x
  if (op === 'in') return x.slice(1, -1).split(',').map((y) => y.replace(/^"|"$/g, '')).includes(String(v))
  if (op === 'cs') return Array.isArray(v) && x.slice(1, -1).split(',').every((y) => v.includes(y))
  if (op === 'neq') return String(v) !== x
  if (v === null || v === undefined) return false
  const c = comparar(v, typeof v === 'number' ? Number(x) : x)
  if (op === 'eq') return typeof v === 'boolean' ? String(v) === x : c === 0
  if (op === 'gte') return c >= 0
  if (op === 'gt') return c > 0
  if (op === 'lte') return c <= 0
  if (op === 'lt') return c < 0
  return recusar('Consulta fora da demonstração: ' + op)
}
const RESERVADAS = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])
function filtrar(t: string, q: URLSearchParams): Linha[] {
  let l = db()[t] ?? recusar('Tabela fora da demonstração: ' + t)
  // Só o que a regra do banco deixaria ver, quando a tela não manda o filtro.
  if (t === 'client_booking_notices') l = l.filter((x) => x.user_id === EU)
  for (const [k, v] of q) if (!RESERVADAS.has(k)) l = l.filter((x) => passa(x[k], v))
  return l
}
function visiveis(t: string, l: Linha[]): Linha[] {
  const eu = db().organization_members.find((m) => m.user_id === EU)
  if (eu?.role !== 'professional') return l
  const pro = db().professionals.find((p) => p.user_id === EU)?.id, meus = db().appointments.filter((a) => a.professional_id === pro)
  return t === 'visits' ? l.filter((v) => meus.some((a) => a.visit_id === v.id)) : t === 'clients' ? l.filter((c) => c.created_by === EU || meus.some((a) => a.client_id === c.id)) : l
}
const PADRAO: Record<string, Linha> = {
  services: { active: true, deleted_at: null, description: null, category_id: null, sort_order: 0, buffer_before_minutes: 0, buffer_after_minutes: 0, processing_offset_minutes: null, processing_minutes: 0, online_booking: true },
  organization_service_areas: { adjustment_type: null, adjustment_value: 0 }, service_categories: { active: true },
}

/** O que o banco faz sozinho quando um horário muda: fecha o aviso do profissional e avisa o cliente. */
function horarioMudou(a: Linha, antes: string) {
  if (a.visit_id) {
    const v = um('visits', a.visit_id), irmas = db().appointments.filter((x) => x.visit_id === a.visit_id)
    if (v) { v.starts_at = irmas.map((x) => x.starts_at as string).sort()[0]; v.status = ['pending', 'approved', 'completed', 'cancelled', 'rejected'].find((s) => irmas.some((x) => x.status === s)) }
    return
  }
  if (a.status === antes) return
  for (const n of db().booking_notifications) if (n.appointment_id === a.id) n.resolved_at = a.status === 'pending' ? null : agora()
  const uid = um('clients', a.client_id)?.auth_user_id
  if (uid && antes !== 'completed' && ['approved', 'rejected', 'cancelled'].includes(a.status)) {
    db().client_booking_notices = [...db().client_booking_notices.filter((x) => x.appointment_id !== a.id), { appointment_id: a.id, user_id: uid, status: a.status, read_at: null, created_at: agora() }]
  }
}

async function tabela(t: string, q: URLSearchParams, req: Request): Promise<Response> {
  const unico = req.headers.get('accept')?.includes('vnd.pgrst.object'), prefere = req.headers.get('prefer') ?? ''
  let linhas: Linha[]
  if (req.method === 'GET' || req.method === 'HEAD') linhas = visiveis(t, filtrar(t, q))
  else if (req.method === 'POST') {
    const corpo = await req.json() as Linha | Linha[], chaves = q.get('on_conflict')?.split(',')
    if (!db()[t]) recusar('Tabela fora da demonstração: ' + t)
    // Muitas linhas de uma vez (Gestão): um índice evita procurar uma por uma.
    const indice = new Map(chaves ? db()[t].map((x) => [chaves.map((k) => x[k]).join('|'), x]) : [])
    linhas = [corpo].flat().map((n) => {
      const igual = chaves && indice.get(chaves.map((k) => n[k]).join('|'))
      if (igual) return Object.assign(igual, n)
      const l = { id: novo(), created_at: agora(), ...PADRAO[t], ...n }
      db()[t].push(l)
      return l
    })
  } else {
    linhas = filtrar(t, q)
    if (req.method === 'DELETE') { const sai = new Set(linhas); db()[t] = db()[t].filter((x) => !sai.has(x)) }
    else {
      const muda = await req.json() as Linha
      for (const l of linhas) { const antes = l.status; Object.assign(l, muda); if (t === 'appointments') horarioMudou(l, antes) }
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    salvar()
    if (!prefere.includes('return=representation')) return new Response(null, { status: req.method === 'POST' ? 201 : 204 })
  }
  const total = linhas.length
  const ordem = (q.get('order') ?? '').split(',').filter(Boolean).map((o) => o.split('.'))
  if (ordem.length) linhas = [...linhas].sort((a, b) => { for (const [c, d] of ordem) { const x = comparar(a[c], b[c]); if (x) return d === 'desc' ? -x : x } return 0 })
  const de = Number(q.get('offset') ?? 0)
  linhas = linhas.slice(de, q.get('limit') ? de + Number(q.get('limit')) : undefined)
  const faixa = { 'content-range': `${linhas.length ? `${de}-${de + linhas.length - 1}` : '*'}/${total}` }
  if (req.method === 'HEAD') return new Response(null, { status: 200, headers: faixa })
  const r = linhas.map((l) => escolher(l, q.get('select') ?? '*'))
  if (!unico) return json(r, 200, faixa)
  return r.length === 1 ? json(r[0]) : json({ code: 'PGRST116', message: 'Registro não encontrado.', details: `The result contains ${r.length} rows`, hint: null }, 406)
}

// ---------- Horários ----------
const horaDe = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const fimDe = (iso: string, min: number) => new Date(Date.parse(iso) + min * 6e4).toISOString()
function livre(org: string, pro: string, ini: string, dur: number, ignorar?: string) {
  const a = Date.parse(ini), z = a + dur * 6e4
  return !db().appointments.some((x) => x.id !== ignorar && x.professional_id === pro && ATIVOS.includes(x.status) && Date.parse(x.starts_at) < z && Date.parse(x.starts_at) + x.duration_minutes * 6e4 > a)
    && !daOrg('blocked_dates', org).some((x) => (!x.professional_id || x.professional_id === pro) && Date.parse(x.starts_at) < z && Date.parse(x.ends_at) > a)
}
function noExpediente(pro: string, ini: string, dur: number) {
  const dia = weekdayOf(localDateOf(ini)), m = minutos(horaDe(ini))
  return db().availability.some((h) => h.professional_id === pro && h.active && h.weekday === dia && minutos(h.start_time) <= m && minutos(h.end_time) >= m + dur)
}
function horarios(org: string, pro: string, dur: number, data: string) {
  const out: { starts_at: string; ends_at: string; local_time: string }[] = []
  for (const h of db().availability.filter((x) => x.professional_id === pro && x.active && x.weekday === weekdayOf(data)).sort((a, b) => comparar(a.start_time, b.start_time))) {
    for (let m = minutos(h.start_time); m + dur <= minutos(h.end_time); m += 30) {
      const ini = new Date(spToIso(data, hhmm(m))).toISOString()
      if (Date.parse(ini) > Date.now() && livre(org, pro, ini, dur)) out.push({ starts_at: ini, ends_at: fimDe(ini, dur), local_time: hhmm(m) })
    }
  }
  return out
}
type Item = { service_id: string; professional_id: string | null }
/** Encaixa os serviços da visita do salão a partir de um horário. Nulo: não cabe. */
function montarVisita(org: string, itens: Item[], modo: string, ini: string) {
  const usados: string[] = []
  let t = ini
  const out: { service_id: string; professional_id: string; starts_at: string; ends_at: string }[] = []
  for (const i of itens) {
    const s = um('services', i.service_id)
    if (!s) return null
    const liga = db().service_professionals.filter((x) => x.service_id === s.id).map((x) => x.professional_id)
    const pro = daOrg('professionals', org).filter((p) => p.active && (!liga.length || liga.includes(p.id)) && (!i.professional_id || p.id === i.professional_id))
      .find((p) => !(modo === 'parallel' && usados.includes(p.id)) && noExpediente(p.id, t, s.duration_minutes) && livre(org, p.id, t, s.duration_minutes))
    if (!pro) return null
    usados.push(pro.id)
    out.push({ service_id: s.id, professional_id: pro.id, starts_at: t, ends_at: fimDe(t, s.duration_minutes) })
    if (modo !== 'parallel') t = fimDe(t, s.duration_minutes)
  }
  return out
}
function gravarVisita(org: string, cliente: string, itens: Item[], modo: string, ini: string, status: string, notes: string | null) {
  const partes = montarVisita(org, itens, modo, new Date(ini).toISOString()) ?? recusar('Este horário está ocupado ou fora do expediente. Escolha outro.')
  const id = novo(), preco = (s: string) => Number(um('services', s)!.price)
  db().visits.push({ id, organization_id: org, client_id: cliente, starts_at: partes[0].starts_at, status, mode: modo, total_price: partes.reduce((t, p) => t + preco(p.service_id), 0), created_at: agora() })
  for (const p of partes) db().appointments.push({ id: novo(), visit_id: id, organization_id: org, client_id: cliente, service_id: p.service_id, professional_id: p.professional_id, starts_at: p.starts_at, duration_minutes: um('services', p.service_id)!.duration_minutes, status, notes, address: null, items: null, area_adjustment: null, price: preco(p.service_id), created_at: agora() })
  return id
}

// ---------- Clientes e preços por cidade ----------
function acharOuCriarCliente(org: string, d: Linha, doCliente: boolean) {
  const fone = onlyDigits(d.phone ?? '')
  if (fone.length < 10) recusar('Informe um telefone com DDD.')
  const c = daOrg('clients', org).find((x) => !x.deleted_at && ((doCliente && x.auth_user_id === EU) || onlyDigits(x.phone ?? '') === fone))
  if (c) { if (doCliente) Object.assign(c, { auth_user_id: EU }, Object.fromEntries(Object.entries(d).filter(([, v]) => v))); return { id: c.id as string, existing: true } }
  const id = novo()
  db().clients.push({ id, organization_id: org, name: '', email: null, address: null, number: null, neighborhood: null, city: null, notes: null, deleted_at: null, created_at: agora(), created_by: EU, ...d, phone: fone, auth_user_id: doCliente ? EU : null })
  return { id, existing: false }
}
const areas = (org: string) => daOrg('organization_service_areas', org) as unknown as Regiao[]
function ajustar(a: Linha, r: Regiao | undefined) {
  const base = Number(um('services', a.service_id)!.price)
  a.items = null
  if (!r) { a.area_adjustment = { outside: true }; return }
  const price = precosComAjuste(r, [base])[0]
  a.area_adjustment = { area_id: r.id, name: nomeRegiao(r), type: r.adjustment_type, value: r.adjustment_value, amount: price - base, price, service_id: a.service_id }
  if (r.adjustment_type) a.items = [{ service_id: a.service_id, name: um('services', a.service_id)!.name, type: 'Serviço', price }]
}
const mudarCampos = (p: Linha) => Object.fromEntries(['name', 'phone', 'email', 'address', 'number', 'neighborhood', 'city', 'notes'].filter((k) => 'p_' + k in p).map((k) => [k, k === 'phone' ? onlyDigits(p['p_' + k] ?? '') : p['p_' + k]]))

function minhasEmpresas() {
  return db().organization_members.filter((m) => m.user_id === EU && m.status === 'active').map((m) => {
    const o = um('organizations', m.organization_id)!
    return { organization_id: o.id, name: o.name, slug: o.slug, organization_type: o.organization_type, account_kind: o.account_kind, owner_attends: o.owner_attends, segment: o.segment, role: m.role, approval_status: o.approval_status, listed: o.listed, status: o.status,
      professional_id: db().professionals.find((p) => p.user_id === EU)?.id ?? null, permissions: m.permissions, barbers_manage_own_appointments: daOrg('app_settings', o.id)[0]?.barbers_manage_own_appointments ?? true }
  })
}
const meusHorarios = () => db().appointments.filter((a) => um('clients', a.client_id)?.auth_user_id === EU)

function avaliacoes(slug: string, pro: string | null, limite: number, pular: number) {
  const l = daOrg('reviews', orgDoSlug(slug)?.id).filter((r) => !pro || r.professional_id === pro).sort((a, b) => comparar(b.created_at, a.created_at))
  return { count: l.length, average: l.length ? Math.round(l.reduce((t, r) => t + r.rating, 0) / l.length * 10) / 10 : null, reviews: l.slice(pular, pular + limite).map((r) => ({ ...r, professional_name: um('professionals', r.professional_id)?.display_name ?? '' })) }
}
const visagismoDe = (id: string) => um('visagismo', id) ?? recusar('Registro de visagismo não encontrado.')
const membro = (id: string) => um('organization_members', id) ?? recusar('Pessoa não encontrada.')
function convidar(p: Linha, papel: string, permissions: Linha) {
  const token = 'demonstracao-' + novo().slice(0, 8)
  db().organization_invites.push({ id: novo(), organization_id: p.p_organization_id, display_name: p.p_display_name, email: p.p_email, role: papel, permissions, token, created_at: agora(), expires_at: new Date(Date.now() + 14 * 864e5).toISOString() })
  return { token }
}

// ---------- Funções do banco ----------
const LER: Record<string, (p: Linha) => unknown> = {
  get_my_product_v1: () => ({ product: um('organizations', db().organization_members.find((m) => m.user_id === EU)?.organization_id)?.product ?? null, is_bls_staff: false }),
  am_i_bls_admin: () => false,
  get_my_organizations_v1: minhasEmpresas, get_my_organizations_v2: minhasEmpresas, get_my_organizations_v3: minhasEmpresas,
  resolve_organization_host_v1: () => 'dom-exemplo',
  search_public_organizations_v2: ({ p_query, p_kind }) => {
    const q = String(p_query ?? '').toLowerCase()
    // O White Label tem app próprio e não divide a lista com as outras.
    return db().organizations.filter((o) => o.segment === 'barber' && o.id !== 'o-white' && (p_kind === 'all' || (p_kind === 'home') === (o.organization_type === 'solo')) && [o.name, o.city, o.region].some((x) => String(x ?? '').toLowerCase().includes(q)))
      .map((o) => ({ name: o.name, slug: o.slug, organization_type: o.organization_type, account_kind: o.account_kind, city: o.city, region: o.region, areas: o.organization_type === 'solo' ? areas(o.id).map((a) => [a.city, a.region].filter(Boolean).join(' · ')) : null }))
  },
  get_public_booking_catalog: ({ p_organization_slug }) => {
    const o = orgDoSlug(p_organization_slug)
    if (!o) return null
    const marca = daOrg('organization_branding', o.id)[0]
    return { organization: { name: o.name, slug: o.slug, organization_type: o.organization_type, logo_path: o.logo_path, bio: o.bio }, professionals: daOrg('professionals', o.id).filter((p) => p.active).map((p) => escolher(p, 'id,display_name,professional_type,photo_path,bio')),
      services: daOrg('services', o.id).filter((s) => s.active && !s.deleted_at).map((s) => escolher(s, 'id,name,price,duration_minutes')), branding: marca ? { ...marca, hide_bls_branding: true } : null }
  },
  get_public_org_status_v1: ({ p_organization_slug }) => { const o = orgDoSlug(p_organization_slug); return o ? { name: o.name, available: true } : null },
  get_booking_notice_v1: ({ p_organization_slug }) => daOrg('app_settings', orgDoSlug(p_organization_slug)?.id)[0]?.min_booking_notice_minutes ?? 0,
  get_public_available_slots: (p) => ({ slots: horarios(orgDoSlug(p.p_organization_slug)!.id, p.p_professional_id, um('services', p.p_service_id)!.duration_minutes, p.p_date) }),
  get_next_public_slot_v1: (p) => {
    const org = orgDoSlug(p.p_organization_slug)!.id, dur = um('services', p.p_service_id)!.duration_minutes
    for (let i = 1; i <= 30; i++) { const date = addDays(p.p_from, i), [slot] = horarios(org, p.p_professional_id, dur, date); if (slot) return { date, slot } }
    return null
  },
  get_area_price_v1: (p) => {
    const org = orgDoSlug(p.p_organization_slug)?.id, s = um('services', p.p_service_id)
    if (!org || !s || !cobraPorRegiao(areas(org))) return null
    const r = acharRegiao(areas(org), p.p_neighborhood, p.p_city), amount = r ? valorAjuste(r.adjustment_type, Number(r.adjustment_value), Number(s.price)) : 0
    return { outside: !r, area: r ? nomeRegiao(r) : null, base: Number(s.price), amount, total: Number(s.price) + amount }
  },
  get_my_booking_history_v1: () => meusHorarios().filter((a) => !a.visit_id).sort((a, b) => comparar(b.starts_at, a.starts_at)).map((a) => ({ appointment_id: a.id, organization_name: um('organizations', a.organization_id)!.name, professional_name: um('professionals', a.professional_id)?.display_name ?? '', service_name: um('services', a.service_id)?.name ?? '', starts_at: a.starts_at, duration_minutes: a.duration_minutes, booking_status: a.status, address: a.address ?? '' })),
  get_my_reviews_v1: () => {
    const dias = new Map<string, Linha[]>()
    for (const a of meusHorarios().filter((x) => !x.visit_id && x.status === 'completed')) { const k = a.professional_id + a.starts_at.slice(0, 10); dias.set(k, [...dias.get(k) ?? [], a]) }
    return [...dias.values()].map((l) => {
      const a = l[0], r = db().reviews.find((x) => x.user_id === EU && x.professional_id === a.professional_id && x.dia === a.starts_at.slice(0, 10))
      return { appointment_ids: l.map((x) => x.id), organization_name: um('organizations', a.organization_id)!.name, professional_name: um('professionals', a.professional_id)!.display_name, service_name: l.map((x) => um('services', x.service_id)?.name).join(' + '), starts_at: a.starts_at, rating: r?.rating ?? null, comment: r?.comment ?? null }
    }).filter((v) => v.rating !== null || Date.parse(v.starts_at) > Date.now() - 30 * 864e5).sort((a, b) => comparar(b.starts_at, a.starts_at))
  },
  get_public_reviews_v1: (p) => avaliacoes(p.p_organization_slug, p.p_professional_id, p.p_limit, p.p_offset),
  get_public_showcase_v1: (p) => daOrg('showcase', orgDoSlug(p.p_organization_slug)?.id).filter((x) => !p.p_professional_id || x.professional_id === p.p_professional_id).sort((a, b) => comparar(b.created_at, a.created_at)).slice(p.p_offset, p.p_offset + p.p_limit).map((x) => ({ ...x, professional_name: um('professionals', x.professional_id)?.display_name ?? '' })),
  list_my_showcase_v1: (p) => daOrg('showcase', p.p_organization_id).filter((x) => x.professional_id === p.p_professional_id).sort((a, b) => comparar(b.created_at, a.created_at)),
  get_my_account_v1: () => um('profiles', EU) ?? { name: usuarioDemo().user_metadata.full_name, phone: '', contact_email: usuarioDemo().email, address: '', number: '', neighborhood: '', city: '', photo_path: null },
  get_my_subscription_v1: ({ p_organization_id }) => daOrg('organization_subscriptions', p_organization_id).map((s) => ({ plan_code: s.plan_code, plan_name: db().plans.find((x) => x.code === s.plan_code)?.name, status: s.status, current_period_end: s.current_period_end, access_active: true, days_left: Math.max(1, Math.ceil((Date.parse(s.current_period_end) - Date.now()) / 864e5)), pending_request: false })),
  get_my_price_v1: ({ p_organization_id }) => { const t = um('organizations', p_organization_id)?.tier, x = [...db().price_tiers, ...db().plans].find((y) => y.code === t); return [{ tier_code: t, tier_name: x?.name, price_cents: x?.price_cents, team_size: daOrg('professionals', p_organization_id).length }] },
  list_team_v1: ({ p_organization_id }) => [
    ...daOrg('organization_members', p_organization_id).filter((m) => m.status !== 'removed').map((m) => { const p = daOrg('professionals', p_organization_id).find((x) => x.user_id === m.user_id); return { kind: 'member', id: m.id, user_id: m.user_id, role: m.role, status: m.status, display_name: p?.display_name ?? null, email: m.email, phone: null, professional_id: p?.id ?? null, permissions: ['owner', 'admin'].includes(m.role) ? null : m.permissions, created_at: m.created_at, expires_at: null, token: null } }),
    ...daOrg('organization_invites', p_organization_id).map((i) => ({ kind: 'invite', user_id: null, status: 'invited', phone: null, professional_id: null, ...i })),
  ],
  list_video_lessons_v1: () => [],
  list_visagismo_summary_v1: ({ p_organization_id }) => daOrg('visagismo', p_organization_id).filter((v) => v.client_id).map((v) => ({ id: v.id, client_id: v.client_id, client_name: um('clients', v.client_id)?.name ?? '', attended_on: v.attended_on, professional_name: v.professional_name, face_shape: v.diagnosis.rosto ?? null, recommendation: v.diagnosis.recomendacao ?? null, result_path: v.photos.resultado ?? null, has_dossier: !!v.dossier_at, allow_archive: !!v.allow_archive, allow_promo: !!v.allow_promo })),
  get_visagismo_dossier_v1: ({ p_id }) => { const v = visagismoDe(p_id); return { ...v, shop: um('organizations', v.organization_id)!.name, client_name: um('clients', v.client_id)?.name ?? '' } },
  get_visagismo_account_v1: () => ({ in_app: true, account: null }),
  list_my_visagismos_v1: () => [],
  list_client_portability_v1: () => [],
  export_clients_v1: ({ p_organization_id }) => ({ export_id: novo(), product: um('organizations', p_organization_id)!.product, content_sha256: '', rows: daOrg('clients', p_organization_id).filter((c) => !c.deleted_at).map((c) => ({ nome: c.name, telefone: c.phone, email: c.email, endereco: c.address, numero: c.number, bairro: c.neighborhood, cidade: c.city, observacoes: c.notes })) }),
  search_salons_v1: ({ p_query }) => db().organizations.filter((o) => o.segment === 'salon' && [o.name, o.city, o.region].some((x) => String(x).toLowerCase().includes(String(p_query ?? '').toLowerCase()))).map((o) => escolher(o, 'name,slug,city,region')),
  get_salon_catalog_v1: ({ p_organization_slug }) => {
    const o = orgDoSlug(p_organization_slug)
    if (o?.segment !== 'salon') return null
    return { organization: escolher(o, 'name,slug,city,region,address,phone'), categories: daOrg('service_categories', o.id).filter((c) => c.active), professionals: daOrg('professionals', o.id).filter((p) => p.active).map((p) => ({ id: p.id, display_name: p.display_name, specialties: [] })),
      services: daOrg('services', o.id).filter((s) => s.active && s.online_booking).map((s) => ({ ...s, professional_ids: db().service_professionals.filter((x) => x.service_id === s.id).map((x) => x.professional_id) })) }
  },
  get_salon_available_slots_v1: (p) => {
    const org = orgDoSlug(p.p_organization_slug)!.id, slots = []
    for (let m = 6 * 60; m < 22 * 60; m += 30) {
      const ini = new Date(spToIso(p.p_date, hhmm(m))).toISOString(), items = Date.parse(ini) > Date.now() ? montarVisita(org, p.p_items, p.p_mode, ini) : null
      if (items) slots.push({ starts_at: ini, local_time: hhmm(m), ends_at: items.map((i) => i.ends_at).sort().at(-1), items })
    }
    return { slots }
  },
  get_my_salon_visits_v1: () => db().visits.filter((v) => um('clients', v.client_id)?.auth_user_id === EU).sort((a, b) => comparar(b.starts_at, a.starts_at)).map((v) => {
    const l = db().appointments.filter((a) => a.visit_id === v.id).sort((a, b) => comparar(a.starts_at, b.starts_at))
    return { visit_id: v.id, status: v.status, mode: v.mode, starts_at: v.starts_at, ends_at: l.map((a) => fimDe(a.starts_at, a.duration_minutes)).sort().at(-1) ?? v.starts_at, total_price: v.total_price, salon: escolher(um('organizations', v.organization_id)!, 'name,slug'),
      items: l.map((a) => ({ service: um('services', a.service_id)?.name, professional: um('professionals', a.professional_id)?.display_name, starts_at: a.starts_at, duration_minutes: a.duration_minutes, status: a.status })) }
  }),
}

function agendarManual(p: Linha) {
  const org = p.p_organization_id as string, ids: string[] = [], created_at = agora()
  let ini = new Date(p.p_starts_at).toISOString()
  const r = areas(org).find((a) => a.id === p.p_area_id)
  for (const sid of p.p_service_ids as string[]) {
    const s = um('services', sid) ?? recusar('Serviço não encontrado.')
    if (!p.p_fit_in && !noExpediente(p.p_professional_id, ini, s.duration_minutes)) recusar('Este horário está fora do expediente.')
    if (!p.p_fit_in && !livre(org, p.p_professional_id, ini, s.duration_minutes)) recusar('Este horário está ocupado. Escolha outro ou use Encaixe.')
    const c = um('clients', p.p_client_id)
    const a: Linha = { id: novo(), organization_id: org, professional_id: p.p_professional_id, client_id: p.p_client_id, service_id: sid, starts_at: ini, duration_minutes: s.duration_minutes, status: 'approved', address: um('organizations', org)!.organization_type === 'solo' ? [c?.address, c?.number].filter(Boolean).join(', ') : null, notes: [p.p_fit_in && 'Encaixe', p.p_notes].filter(Boolean).join(' · ') || null, created_at, items: null, area_adjustment: null, visit_id: null, price: s.price }
    if (r && !ids.length) ajustar(a, r)
    db().appointments.push(a); ids.push(a.id); ini = fimDe(ini, s.duration_minutes)
  }
  return { ids }
}
function agendarOnline(p: Linha) {
  const o = orgDoSlug(p.p_organization_slug)!, s = um('services', p.p_service_id)!, ini = new Date(p.p_starts_at).toISOString()
  if (!livre(o.id, p.p_professional_id, ini, s.duration_minutes)) recusar('Este horário não está mais disponível. Escolha outro.')
  const c = acharOuCriarCliente(o.id, mudarCampos({ ...p, p_notes: null }), true)
  const a: Linha = { id: novo(), organization_id: o.id, professional_id: p.p_professional_id, client_id: c.id, service_id: s.id, starts_at: ini, duration_minutes: s.duration_minutes, status: 'pending', address: p.p_address, notes: p.p_notes, created_at: agora(), items: null, area_adjustment: null, visit_id: null, price: s.price }
  if (cobraPorRegiao(areas(o.id))) ajustar(a, acharRegiao(areas(o.id), p.p_neighborhood, p.p_city))
  db().appointments.push(a)
  db().booking_notifications.push({ appointment_id: a.id, organization_id: o.id, professional_id: a.professional_id, read_by: [], resolved_at: null, created_at: agora() })
  return [{ appointment_id: a.id, booking_status: 'pending' }]
}
const editar = (t: string, id: unknown, muda: Linha) => { Object.assign(um(t, id) ?? recusar('Registro não encontrado.'), muda) }
const apagar = (t: string, id: unknown) => { db()[t] = db()[t].filter((x) => x.id !== id) }

const GRAVAR: Record<string, (p: Linha) => unknown> = {
  request_welcome_email_v1: () => null,
  submit_authenticated_booking_request_v2: agendarOnline,
  create_manual_appointment_v2: agendarManual, create_manual_appointment_v3: agendarManual,
  set_appointment_area_v1: (p) => { const a = um('appointments', p.p_appointment_id)!, r = areas(a.organization_id).find((x) => x.id === p.p_area_id); if (r) ajustar(a, r); else Object.assign(a, { items: null, area_adjustment: null }) },
  sync_appointment_items_v1: (p) => {
    const [id, ...resto] = p.p_appointment_ids as string[]
    editar('appointments', id, { items: p.p_items, service_id: (p.p_items as Linha[]).find((i) => i.service_id)?.service_id ?? um('appointments', id)?.service_id, ...(p.p_duration_minutes ? { duration_minutes: p.p_duration_minutes } : {}) })
    for (const x of resto) editar('appointments', x, { items: [], status: 'cancelled' })
  },
  update_appointment_from_comanda_v1: (p) => {
    const ids = p.p_appointment_ids as string[], a = um('appointments', ids[0])!, r = areas(a.organization_id).find((x) => x.id === p.p_area_id)
    for (const id of ids) editar('appointments', id, { ...(p.p_client_id ? { client_id: p.p_client_id } : {}), ...(p.p_professional_id ? { professional_id: p.p_professional_id } : {}) })
    if (p.p_starts_at) a.starts_at = new Date(p.p_starts_at).toISOString()
    if (p.p_set_area) { const { items } = a; a.area_adjustment = null; if (r?.adjustment_type) ajustar(a, r); a.items = items }
  },
  create_client_v1: (p) => acharOuCriarCliente(p.p_organization_id, mudarCampos(p), false),
  create_salon_client_v1: (p) => acharOuCriarCliente(p.p_organization_id, mudarCampos(p), false),
  update_client_v1: (p) => { editar('clients', p.p_client_id, mudarCampos(p)); return { id: p.p_client_id } },
  delete_client_v1: (p) => { editar('clients', p.p_client_id, { deleted_at: agora() }) },
  submit_review_v1: (p) => {
    const a = um('appointments', p.p_appointment_id)!
    db().reviews.push({ id: novo(), organization_id: a.organization_id, professional_id: a.professional_id, user_id: EU, dia: a.starts_at.slice(0, 10), rating: p.p_rating, comment: p.p_comment, author: 'Carlos', service_name: um('services', a.service_id)?.name ?? null, created_at: agora() })
  },
  save_my_account_v1: (p) => { const c = { ...mudarCampos(p), contact_email: p.p_contact_email }; const eu = um('profiles', EU); if (eu) Object.assign(eu, c); else db().profiles.push({ id: EU, photo_path: null, ...c }); return um('profiles', EU) },
  set_my_photo_v1: (p) => { editar('profiles', EU, { photo_path: p.p_photo_path }) },
  mark_booking_notifications_read_v1: (p) => { for (const n of daOrg('booking_notifications', p.p_organization_id)) if ((!p.p_appointment_ids || p.p_appointment_ids.includes(n.appointment_id)) && !n.read_by.includes(EU)) n.read_by.push(EU) },
  add_showcase_post_v1: (p) => { const id = novo(); db().showcase.push({ id, organization_id: p.p_organization_id, professional_id: p.p_professional_id, image_path: p.p_image_path, caption: p.p_caption, created_at: agora() }); return id },
  update_showcase_caption_v1: (p) => { editar('showcase', p.p_post_id, { caption: String(p.p_caption ?? '').trim() || null }) },
  delete_showcase_post_v1: (p) => { apagar('showcase', p.p_post_id) },
  set_professional_photo_v1: (p) => { editar('professionals', p.p_professional_id, { photo_path: p.p_photo_path }) },
  set_professional_bio_v1: (p) => { editar('professionals', p.p_professional_id, { bio: p.p_bio || null }) },
  set_org_logo_v1: (p) => { editar('organizations', p.p_organization_id, { logo_path: p.p_logo_path }) },
  set_account_kind_v1: (p) => { editar('organizations', p.p_organization_id, { account_kind: p.p_account_kind, owner_attends: p.p_owner_attends }) },
  create_invite_link_v1: (p) => convidar(p, 'barber', PERMISSOES),
  create_salon_invite_v1: (p) => convidar(p, 'professional', p.p_permissions),
  revoke_invite_v1: (p) => { apagar('organization_invites', p.p_invite_id) },
  set_member_permissions_v1: (p) => { const m = membro(p.p_member_id); m.permissions = { ...m.permissions, ...p.p_permissions } },
  set_member_manager_v1: (p) => { membro(p.p_member_id).role = p.p_manager ? 'admin' : 'barber' },
  set_member_status_v1: (p) => { const m = membro(p.p_member_id); m.status = p.p_status; const pro = daOrg('professionals', m.organization_id).find((x) => x.user_id === m.user_id); if (pro) pro.active = p.p_status === 'active' },
  save_visagismo_v2: (p) => {
    const v = daOrg('visagismo', p.p_organization_id).find((x) => x.comanda_id === p.p_comanda_id)
    const fotos = Object.fromEntries(Object.entries({ ...v?.photos, ...p.p_photos }).filter(([, x]) => x))
    const campos = { mgmt_client_id: p.p_mgmt_client_id, client_id: p.p_client_id ?? um('clients', p.p_mgmt_client_id)?.id ?? null, attended_on: p.p_attended_on, professional_name: p.p_professional_name, diagnosis: p.p_diagnosis, photos: fotos, allow_archive: p.p_allow_archive, allow_promo: p.p_allow_promo, photo_consent_at: p.p_allow_archive ? agora() : null, health_consent_at: p.p_health_consent ? agora() : null }
    if (v) { Object.assign(v, campos); return v.id }
    const id = novo()
    db().visagismo.push({ id, organization_id: p.p_organization_id, comanda_id: p.p_comanda_id, project: {}, dossier_at: null, created_at: agora(), ...campos })
    return id
  },
  save_visagismo_project_v1: (p) => { visagismoDe(p.p_id).project = p.p_project },
  finish_visagismo_v1: (p) => { visagismoDe(p.p_id).dossier_at ??= agora() },
  remove_visagismo_photo_v1: (p) => { delete visagismoDe(p.p_id).photos[p.p_slot] },
  delete_visagismo_v1: (p) => { apagar('visagismo', p.p_id) },
  submit_salon_visit_v1: (p) => {
    const org = orgDoSlug(p.p_organization_slug)!.id, c = acharOuCriarCliente(org, mudarCampos({ p_name: p.p_name, p_phone: p.p_phone }), true)
    return [{ visit_id: gravarVisita(org, c.id, p.p_items, p.p_mode, p.p_starts_at, 'pending', p.p_notes), visit_status: 'pending' }]
  },
  create_salon_manual_visit_v1: (p) => ({ visit_id: gravarVisita(p.p_organization_id, p.p_client_id, p.p_items, p.p_mode, p.p_starts_at, 'approved', p.p_notes) }),
}

// ---------- Entrada ----------
const json = (v: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(v ?? null), { status, headers: { 'content-type': 'application/json', ...headers } })
const paraDataUrl = (b: Blob) => new Promise<string>((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => erro(r.error); r.readAsDataURL(b) })

/** As fotos privadas são baixadas como JPEG (o PDF do dossiê precisa): o desenho é convertido aqui. */
async function comoJpeg(url: string): Promise<Blob> {
  if (!url.startsWith('data:image/svg')) return (await fetch(url)).blob()
  const img = new Image()
  img.src = url
  await img.decode()
  const c = document.createElement('canvas')
  c.width = c.height = 600
  c.getContext('2d')!.drawImage(img, 0, 0, 600, 600)
  return new Promise((ok) => c.toBlob((x) => ok(x!), 'image/jpeg', 0.85))
}

async function atender(req: Request): Promise<Response> {
  const u = new URL(req.url), [, area, , ...resto] = u.pathname.split('/')
  if (area === 'auth') {
    if (resto[0] === 'logout' || resto[0] === 'recover') return req.method === 'POST' && resto[0] === 'logout' ? new Response(null, { status: 204 }) : json({})
    return json(resto[0] === 'token' || resto[0] === 'signup' ? sessaoDemo() : usuarioDemo())
  }
  if (area === 'storage') {
    if (req.method === 'DELETE') return json([])
    const caminho = decodeURIComponent(resto.slice(resto[1] === 'authenticated' ? 3 : 2).join('/'))
    if (req.method === 'GET') return new Response(await comoJpeg(arquivoDemo(caminho)), { headers: { 'content-type': 'image/jpeg' } })
    const tipo = req.headers.get('content-type') ?? ''
    const arquivo = tipo.startsWith('multipart/') ? [...(await req.formData()).values()].find((x) => x instanceof Blob) as Blob : await req.blob()
    guardarArquivoDemo(caminho, await paraDataUrl(arquivo))
    return json({ Key: caminho, Id: novo(), path: caminho })
  }
  if (resto[0] !== 'rpc') return tabela(resto[0], u.searchParams, req)
  const p = (await req.json().catch(() => ({}))) as Linha, nome = resto[1]
  if (nome in LER) return json(LER[nome](p))
  if (!(nome in GRAVAR)) recusar('Esta função não faz parte da demonstração.')
  const r = GRAVAR[nome](p)
  salvar()
  return json(r)
}

export async function responder(req: Request): Promise<Response> {
  try { return await atender(req) } catch (e) {
    if (!(e instanceof Recusa)) console.error('Demonstração:', req.url, e)
    return json({ code: 'P0001', message: e instanceof Error ? e.message : String(e), details: null, hint: null }, 400)
  }
}
