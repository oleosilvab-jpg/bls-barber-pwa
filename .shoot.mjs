import { chromium } from 'playwright'
const URL_SB = 'https://hpvpbjzennemulfusphg.supabase.co'
const ORG = '28e35774-5ea2-4414-857c-209afdecb3b3'
const now = Date.now()
const orgs = [
  { id: ORG, name: 'BLS Barber Pro - Leo Silva', slug: 'bls-barber-pro-leo-silva', organization_type: 'solo', city: 'São Paulo', region: 'Zona Sul', owner_email: 'leo@exemplo.com', status: 'active', approval_status: 'approved', listed: true, created_at: '2026-12-01T12:00:00Z', services_count: 4, hours_count: 6, plan_code: 'standard', plan_status: 'active', current_period_end: new Date(now + 20*864e5).toISOString(), access_active: true },
  { id: 'o2', name: 'Barbearia Dom Marza', slug: 'dom-marza', organization_type: 'barbershop', city: 'Campinas', region: 'Centro', owner_email: 'marza@exemplo.com', status: 'active', approval_status: 'pending', listed: false, created_at: '2026-12-18T12:00:00Z', services_count: 3, hours_count: 5, plan_code: 'standard', plan_status: 'trial', current_period_end: new Date(now + 3*864e5).toISOString(), access_active: true },
  { id: 'o3', name: 'Navalha de Ouro', slug: 'navalha-de-ouro', organization_type: 'barbershop', city: 'Santos', region: 'Gonzaga', owner_email: 'navalha@exemplo.com', status: 'active', approval_status: 'approved', listed: true, created_at: '2026-11-10T12:00:00Z', services_count: 6, hours_count: 6, plan_code: 'standard', plan_status: 'active', current_period_end: new Date(now - 4*864e5).toISOString(), access_active: false, request_at: '2026-12-18T10:00:00Z', request_message: 'Paguei no Pix hoje' },
]
const detail = { id: ORG, name: orgs[0].name, slug: orgs[0].slug, organization_type: 'solo', account_kind: 'exclusive', owner_attends: true, city: 'São Paulo', region: 'Zona Sul', address: null, phone: '11988887777', status: 'active', approval_status: 'approved', listed: true, created_at: '2026-12-01T12:00:00Z', approved_at: '2026-12-02T12:00:00Z',
  owner: { name: 'Leo Silva', email: 'leo@exemplo.com', phone: '11999990000' }, settings: { travel_minutes: 30, barbers_manage_own_appointments: true },
  hours: [1,2,3,4,5,6].map((d) => ({ weekday: d, start: '09:00:00', end: '19:00:00', professional: 'Leo Silva' })),
  services: [{ name: 'Corte', price: 50, duration_minutes: 40 }, { name: 'Barba', price: 35, duration_minutes: 30 }, { name: 'Corte e barba', price: 80, duration_minutes: 70 }],
  areas: [{ city: 'São Paulo', region: 'Moema' }, { city: 'São Paulo', region: 'Vila Mariana' }], team: { barbers: 0, professionals: 1 },
  subscription: { plan_code: 'standard', status: 'active', current_period_end: orgs[0].current_period_end, access_active: true, price_cents: 4990 },
  stats: { clients: 12, appointments: 30, upcoming: 4, completed: 22, last_appointment: new Date(now + 864e5).toISOString() } }
const clients = [
  { id: 'c1', name: 'Rafael Souza', phone: '11987654321', email: 'rafael@exemplo.com', neighborhood: 'Moema', city: 'São Paulo', created_at: '2026-12-05T12:00:00Z', appointments: [{ starts_at: '2026-12-05T15:00:00Z', status: 'completed' }, { starts_at: '2026-12-20T15:00:00Z', status: 'approved' }] },
  { id: 'c2', name: 'Bruno Lima', phone: '11912345678', email: null, neighborhood: 'Vila Mariana', city: 'São Paulo', created_at: '2026-12-10T12:00:00Z', appointments: [{ starts_at: '2026-12-10T18:00:00Z', status: 'completed' }] },
]
const session = { access_token: 'x.y.z', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(now/1000) + 3600, refresh_token: 'r',
  user: { id: '5204a826-4994-4393-bf68-c04b7b3b3fb0', email: 'admin@bls.com', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } }

const rpc = { am_i_bls_admin: true, admin_list_organizations_v4: orgs, admin_get_organization_v2: detail,
  get_my_organizations_v2: [], get_my_organizations_v1: [], admin_finance_overview_v2: [], admin_list_payments_v1: [],
  list_team_v1: [], get_public_booking_catalog: null, get_public_org_status_v1: null,
  search_public_organizations_v2: [{ name: 'Navalha de Ouro', slug: 'navalha', organization_type: 'barbershop', city: 'Santos', region: 'Gonzaga' }, { name: 'Leo Silva', slug: 'leo', organization_type: 'solo', city: 'São Paulo', areas: ['Moema', 'Vila Mariana'] }] }

const b = await chromium.launch()
async function shot(path, file, { auth = true, local = {} } = {}) {
  const ctx = await b.newContext({ viewport: { width: 420, height: 900 }, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  await page.route(URL_SB + '/**', async (route) => {
    const u = new URL(route.request().url())
    const m = u.pathname.match(/\/rest\/v1\/rpc\/(\w+)/)
    if (m) return route.fulfill({ json: rpc[m[1]] ?? null })
    if (u.pathname.startsWith('/rest/v1/clients')) return route.fulfill({ json: clients })
    if (u.pathname.startsWith('/rest/v1/appointments')) return route.fulfill({ json: [], headers: { 'content-range': '0-0/0' } })
    if (u.pathname.startsWith('/rest/v1/')) return route.fulfill({ json: [] })
    if (u.pathname.startsWith('/auth/v1/user')) return route.fulfill({ json: session.user })
    return route.fulfill({ json: {} })
  })
  await page.addInitScript(([s, auth, local]) => {
    if (auth) localStorage.setItem('sb-hpvpbjzennemulfusphg-auth-token', s)
    for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v)
  }, [JSON.stringify(session), auth, local])
  await page.goto('http://localhost:4173' + path)
  await page.waitForTimeout(1500)
  await page.screenshot({ path: '/tmp/shots/' + file, fullPage: true })
  await ctx.close()
}
await shot('/adm/#/bls', 'adm-inicio.png')
await shot('/adm/#/bls/b/' + ORG, 'adm-ficha.png')
await shot('/adm/#/bls/b/' + ORG + '/painel/clientes', 'adm-espelho-clientes.png')
await shot('/adm/#/bls/gestao/inadimplentes', 'adm-inadimplentes.png')
await shot('/adm/#/bls/gestao/relatorios', 'adm-relatorios.png')
await shot('/adm/#/bls/config', 'adm-config.png')
await shot('/barbearia/', 'pro-inicio.png', { auth: false })
await shot('/', 'cliente-busca.png', { auth: true, local: { 'bls.org': JSON.stringify({ slug: 'antiga', name: '' }) } })
await b.close()
