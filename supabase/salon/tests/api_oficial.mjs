// Testes pela API real (Auth + PostgREST + RLS) no Supabase LOCAL OFICIAL. Nunca aponte para produção.
// Uso: SB_URL=http://127.0.0.1:54321 SB_ANON=<anon key local> SB_DB=postgresql://postgres:postgres@127.0.0.1:54322/postgres node api_oficial.mjs
import { execFileSync } from 'node:child_process'

const URL_ = process.env.SB_URL, ANON = process.env.SB_ANON, DB = process.env.SB_DB
if (!URL_ || !ANON || !DB || !/127\.0\.0\.1|localhost/.test(URL_ + DB)) { console.error('Só roda contra o Supabase local.'); process.exit(2) }
const sql = (q) => execFileSync('psql', [DB, '-X', '-At', '-c', q], { encoding: 'utf8' }).trim()
const out = []
const ck = (label, ok) => out.push((ok ? 'ok      ' : 'FALHOU  ') + label)
const run = Date.now().toString(36)

async function call(path, { token, method = 'GET', body, prefer } = {}) {
  const h = { apikey: ANON, Authorization: 'Bearer ' + (token ?? ANON), 'Content-Type': 'application/json' }
  if (prefer) h.Prefer = prefer
  const r = await fetch(URL_ + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text()
  let data; try { data = JSON.parse(text) } catch { data = text }
  return { status: r.status, data }
}
const rpc = (fn, args, token) => call('/rest/v1/rpc/' + fn, { method: 'POST', body: args ?? {}, token })
async function signUp(tag) {
  const email = `${tag}-${run}@api.local`
  const r = await call('/auth/v1/signup', { method: 'POST', body: { email, password: 'Senha-forte-123!', data: { full_name: tag } } })
  if (!r.data?.access_token) throw new Error('signup falhou: ' + JSON.stringify(r.data))
  return { email, token: r.data.access_token, id: r.data.user.id }
}
const msg = (r) => (typeof r.data === 'object' ? r.data?.message : r.data) ?? ''
const sp = (d, hm) => sql(`select ((now() at time zone 'America/Sao_Paulo')::date + ${d} + time '${hm}') at time zone 'America/Sao_Paulo'`)

// ---------- identidade por produto ----------
const dona = await signUp('dona-salao'), dono = await signUp('dono-barbearia'), cli = await signUp('cliente')
let r = await rpc('register_salon_v1', { p_name: 'Salão API ' + run, p_city: 'Itajaí', p_region: null, p_display_name: 'Dona', p_owner_attends: true }, dona.token)
const salon = r.data; ck('A01 Auth real + API: dona cadastra salão (' + r.status + ')', r.status === 200 && salon?.segment === 'salon')
r = await rpc('register_organization_v2', { p_name: 'Barbearia API ' + run, p_account_kind: 'owner_barber', p_city: 'Itajaí', p_region: null, p_display_name: 'Dono', p_owner_attends: true, p_areas: null }, dono.token)
const shop = r.data; ck('A02 dono cadastra barbearia (' + r.status + ')', r.status === 200 && !!shop?.id)
r = await rpc('register_salon_v1', { p_name: 'Salão do Dono', p_city: 'Itajaí', p_region: null, p_display_name: 'Dono', p_owner_attends: true }, dono.token)
ck('A03 e-mail do Barber PRO não abre salão: ' + msg(r), r.status >= 400 && msg(r).includes('BLS Barber PRO'))
r = await rpc('get_my_product_v1', {}, dona.token); const pDona = r.data?.product
r = await rpc('get_my_product_v1', {}, dono.token); const pDono = r.data?.product
r = await rpc('get_my_product_v1', {}, cli.token); const pCli = r.data?.product
ck(`A04 depois do login o app sabe o site certo: dona=${pDona}, dono=${pDono}, cliente=${pCli}`, pDona === 'salon_pro' && pDono === 'barber_pro' && pCli == null)
r = await rpc('get_my_product_v1', {})
ck('A05 visitante sem login não descobre produto de ninguém (' + r.status + ')', r.status === 401 || r.status === 403 || r.status === 404)
r = await call('/rest/v1/account_products?select=*', { token: dono.token })
ck('A06 tabela de vínculos não aparece na API (' + r.status + ')', r.status >= 400)

// central aprova as duas empresas (como o /adm faz)
sql(`update public.organizations set approval_status='approved', listed=true where id in ('${salon.id}','${shop.id}')`)

// ---------- Salon pela API, com RLS ----------
r = await call('/rest/v1/services?select=id', { method: 'POST', token: dona.token, prefer: 'return=representation',
  body: { organization_id: salon.id, name: 'Coloração', price: 200, duration_minutes: 120, buffer_after_minutes: 10, processing_offset_minutes: 30, processing_minutes: 40 } })
const svColor = r.data?.[0]?.id; ck('B01 dona cria serviço pela API (RLS de gestor) (' + r.status + ')', r.status === 201 && !!svColor)
r = await call('/rest/v1/services', { method: 'POST', token: dono.token, body: { organization_id: salon.id, name: 'Invasor', price: 1, duration_minutes: 10 } })
ck('B02 dono da barbearia não cria serviço no salão (' + r.status + ')', r.status === 403 || r.status === 401)
const profDona = sql(`select id from public.professionals where organization_id='${salon.id}'`)
const dia = sql(`select extract(dow from (now() at time zone 'America/Sao_Paulo')::date + 3)::int`)
r = await call('/rest/v1/availability', { method: 'POST', token: dona.token, body: { organization_id: salon.id, professional_id: profDona, weekday: Number(dia), start_time: '09:00', end_time: '18:00' } })
ck('B03 dona grava expediente pela API (' + r.status + ')', r.status === 201)
const d3 = sql(`select (now() at time zone 'America/Sao_Paulo')::date + 3`)
r = await rpc('get_salon_available_slots_v1', { p_organization_slug: salon.slug, p_date: d3, p_items: [{ service_id: svColor }], p_mode: 'sequence' })
ck('B04 visitante vê horários do salão (' + (r.data?.slots?.length ?? r.status) + ')', r.status === 200 && r.data.slots.length > 0)
r = await call('/rest/v1/visits?select=id')
ck('B05 visitante não lê visitas pela API (' + r.status + ')', r.status === 401 || r.status === 403)
r = await rpc('submit_salon_visit_v1', { p_organization_slug: salon.slug, p_starts_at: sp(3, '09:00'), p_items: [{ service_id: svColor }], p_mode: 'sequence',
  p_name: 'Cliente API', p_phone: '47999990000', p_idempotency_key: crypto.randomUUID(), p_notes: null }, cli.token)
ck('B06 cliente pede visita pelo app: ' + JSON.stringify(r.data), r.status === 200 && r.data?.[0]?.visit_status === 'pending')
r = await rpc('submit_salon_visit_v1', { p_organization_slug: salon.slug, p_starts_at: sp(3, '09:30'), p_items: [{ service_id: svColor }], p_mode: 'sequence',
  p_name: 'Cliente API', p_phone: '47999990000', p_idempotency_key: crypto.randomUUID(), p_notes: null }, cli.token)
ck('B07 segundo pedido sobreposto recusado: ' + msg(r), r.status >= 400)
const vDona = (await call('/rest/v1/visits?select=id', { token: dona.token })).data?.length
const vDono = (await call('/rest/v1/visits?select=id', { token: dono.token })).data?.length
const vCli = (await call('/rest/v1/visits?select=id', { token: cli.token })).data?.length
ck(`B08 RLS pela API: dona vê ${vDona}, dono da barbearia vê ${vDono}, cliente vê ${vCli}`, vDona === 1 && vDono === 0 && vCli === 1)
const oc = sql(`select count(*) from private.occupancy_blocks b join public.appointments a on a.id=b.appointment_id where a.organization_id='${salon.id}'`)
ck('B09 btree_gist: trava de ocupação ativa (blocos gravados: ' + oc + ')', oc === '2' && sql("select count(*) from pg_extension where extname='btree_gist'") === '1')

// ---------- Barber: antecedência de 24 h do cliente ----------
const profDono = sql(`select id from public.professionals where organization_id='${shop.id}'`)
r = await call('/rest/v1/services?select=id', { method: 'POST', token: dono.token, prefer: 'return=representation', body: { organization_id: shop.id, name: 'Corte', price: 50, duration_minutes: 30 } })
const svCorte = r.data?.[0]?.id
for (let d = 0; d < 7; d++) await call('/rest/v1/availability', { method: 'POST', token: dono.token, body: { organization_id: shop.id, professional_id: profDono, weekday: d, start_time: '00:00', end_time: '23:59' } })
const amanha = sql(`select (now() at time zone 'America/Sao_Paulo')::date + 1`)
r = await rpc('get_public_available_slots', { p_organization_slug: shop.slug, p_professional_id: profDono, p_service_id: svCorte, p_date: amanha })
const primeiro = r.data?.slots?.[0]?.starts_at
ck(`C01 lista pública pela API: notice=${r.data?.notice_minutes}, primeiro horário de amanhã ${r.data?.slots?.[0]?.local_time}`,
  r.data?.notice_minutes === 1440 && (!primeiro || new Date(primeiro) >= new Date(Date.now() + 24 * 3600e3 - 60e3)))
const em12h = sql(`select date_trunc('hour', now() + interval '12 hours')`)
r = await rpc('submit_authenticated_booking_request_v2', { p_organization_slug: shop.slug, p_professional_id: profDono, p_name: 'Cliente API', p_phone: '47999990000', p_email: null,
  p_service_id: svCorte, p_starts_at: em12h, p_address: 'Rua X', p_number: '1', p_neighborhood: 'Centro', p_city: 'Itajaí', p_idempotency_key: crypto.randomUUID(), p_notes: null }, cli.token)
ck('C02 pedido a 12 h recusado no servidor: ' + msg(r), r.status >= 400 && msg(r).includes('antecedência'))
r = await rpc('submit_authenticated_booking_request_v2', { p_organization_slug: shop.slug, p_professional_id: profDono, p_name: 'Cliente API', p_phone: '47999990000', p_email: null,
  p_service_id: svCorte, p_starts_at: sp(3, '15:00'), p_address: 'Rua X', p_number: '1', p_neighborhood: 'Centro', p_city: 'Itajaí', p_idempotency_key: crypto.randomUUID(), p_notes: null }, cli.token)
ck('C03 pedido com 3 dias entra pendente: ' + JSON.stringify(r.data), r.status === 200 && r.data?.[0]?.booking_status === 'pending')
r = await rpc('create_client_v1', { p_organization_id: shop.id, p_name: 'Balcão', p_phone: '47988880000', p_email: null, p_address: null, p_number: null, p_neighborhood: null, p_city: null, p_notes: null }, dono.token)
const balcao = r.data?.id
r = await rpc('create_manual_appointment_v2', { p_organization_id: shop.id, p_professional_id: profDono, p_client_id: balcao, p_starts_at: em12h, p_service_ids: [svCorte], p_notes: null, p_fit_in: false }, dono.token)
ck('C04 profissional agenda daqui a 12 h pelo Pro (' + r.status + ')', r.status === 200)
r = await rpc('create_manual_appointment_v2', { p_organization_id: shop.id, p_professional_id: profDono, p_client_id: balcao, p_starts_at: em12h, p_service_ids: [svCorte], p_notes: 'encaixe', p_fit_in: true }, dono.token)
ck('C05 Encaixe no mesmo horário continua aceito (' + r.status + ')', r.status === 200)

// ---------- portabilidade ----------
r = await rpc('export_clients_v1', { p_organization_id: shop.id }, dono.token)
const rows = r.data?.rows ?? []
ck('D01 dono exporta ' + rows.length + ' clientes, sem conta de login', r.status === 200 && rows.length >= 2 && !rows.some((x) => 'auth_user_id' in x))
r = await rpc('export_clients_v1', { p_organization_id: shop.id }, dona.token)
ck('D02 dona do salão não exporta da barbearia: ' + msg(r), r.status >= 400)
r = await rpc('import_clients_v1', { p_organization_id: salon.id, p_rows: rows, p_authorized: true, p_source_product: 'barber_pro', p_file_name: 'clientes.xlsx' }, dona.token)
ck('D03 dona importa no salão: ' + JSON.stringify({ inserted: r.data?.inserted, dup: r.data?.duplicates_existing }), r.status === 200 && r.data.inserted + r.data.duplicates_existing === rows.length)
const logs = sql(`select count(*) from private.client_portability_log where organization_id in ('${salon.id}','${shop.id}')`)
ck('D04 transferência registrada (exportação + importação: ' + logs + ')', logs === '2')

console.log(out.join('\n'))
console.log(`TOTAL: ${out.filter((l) => l.startsWith('ok')).length} ok, ${out.filter((l) => l.startsWith('FALHOU')).length} falhas`)
