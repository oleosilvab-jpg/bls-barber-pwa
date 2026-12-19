// Processa a fila de sincronização (private.sheets_outbox) e espelha os registros na planilha de cada barbearia.
// Chamada a cada minuto pelo pg_cron, com a chave SHEETS_SYNC_KEY. Usa a service role só no servidor.
// Falha não perde dado: o registro já está no Supabase; o item volta para a fila com espera crescente.
import { createClient } from 'npm:@supabase/supabase-js@2'
import * as P from '../_shared/planilha.ts'
import { ErroPermanente, Sheets, tokenDeAcesso } from '../_shared/google.ts'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
type Item = { id: number; organization_id: string; entity: string; record_id: string }

async function contexto(org: string) {
  const [cl, pr] = await Promise.all([
    db.from('clients').select('id,name,phone').eq('organization_id', org),
    db.from('professionals').select('id,display_name').eq('organization_id', org),
  ])
  const clientes = new Map((cl.data ?? []).map((c) => [c.id, c]))
  const barbeiros = new Map((pr.data ?? []).map((p) => [p.id, p.display_name as string]))
  const ctx: P.Ctx = { cliente: (id) => clientes.get(id)?.name ?? '', barbeiro: (id) => barbeiros.get(id) ?? '' }
  return { ctx, clientes, barbeiros }
}

async function linhaDoCaixa(api: Sheets, org: string, day: string | null) {
  if (!day) return
  const { data } = await db.from('mgmt_cash_days').select('state').eq('organization_id', org).eq('day', day).maybeSingle()
  await P.sincronizarGrupo(api, 'Caixa', [P.linhaCaixa(day, data?.state ?? 'Aberto')])
}

async function processar(api: Sheets, org: string, it: Item, c: Awaited<ReturnType<typeof contexto>>) {
  switch (it.entity) {
    case 'mgmt_orders': {
      const { data: o } = await db.from('mgmt_orders').select('*, items:mgmt_order_items(id,name,kind,amount,commission_rate,position)').eq('id', it.record_id).single()
      o.items.sort((a: { position: number }, b: { position: number }) => a.position - b.position)
      await P.sincronizarGrupo(api, 'Diário', P.linhasComanda(o, c.ctx), { colGrupo: 'M', grupo: o.id, motivo: o.status === 'cancelada' ? `Comanda cancelada: ${o.cancel_reason ?? ''}` : 'Item retirado da comanda' })
      await linhaDoCaixa(api, org, o.attended_on)
      if (o.received_on && o.received_on !== o.attended_on) await linhaDoCaixa(api, org, o.received_on)
      if (o.payment_method === 'Fiado') await P.sincronizarGrupo(api, 'A receber', [P.linhaAReceber({ id: o.client_id, name: c.ctx.cliente(o.client_id) })])
      return
    }
    case 'mgmt_client_balance_moves': {
      const { data: m } = await db.from('mgmt_client_balance_moves').select('*').eq('id', it.record_id).single()
      await P.sincronizarGrupo(api, 'Diário', P.linhaEntradaSaldo(m, c.ctx), { colGrupo: 'M', grupo: m.id, motivo: 'Entrada de saldo estornada' })
      await P.sincronizarGrupo(api, 'A receber', [P.linhaAReceber({ id: m.client_id, name: c.ctx.cliente(m.client_id) })])
      await linhaDoCaixa(api, org, m.moved_on)
      return
    }
    case 'mgmt_packages':
    case 'mgmt_package_uses': {
      const pid = it.entity === 'mgmt_packages' ? it.record_id : (await db.from('mgmt_package_uses').select('package_id').eq('id', it.record_id).single()).data!.package_id
      const { data: p } = await db.from('mgmt_packages').select('*').eq('id', pid).single()
      const { data: usos } = await db.from('mgmt_package_uses').select('credit').eq('package_id', pid).eq('status', 'ativo')
      const row = { ...p, used_hair: (usos ?? []).filter((u) => u.credit === 'cabelo').length, used_beard: (usos ?? []).filter((u) => u.credit === 'barba').length }
      const l = P.linhasPacote(row, c.ctx)
      await P.sincronizarGrupo(api, 'Diário', l.diario, { colGrupo: 'M', grupo: p.id, motivo: 'Pacote cancelado' })
      await P.sincronizarGrupo(api, 'Pacotes', l.pacotes)
      await linhaDoCaixa(api, org, p.sold_on)
      return
    }
    case 'mgmt_expenses': {
      const { data: x } = await db.from('mgmt_expenses').select('*').eq('id', it.record_id).single()
      await P.sincronizarGrupo(api, 'Despesas', P.linhaDespesa(x), { colGrupo: 'G', grupo: x.id, motivo: 'Despesa cancelada' })
      await linhaDoCaixa(api, org, x.spent_on)
      return
    }
    case 'mgmt_cash_days': {
      const { data: d } = await db.from('mgmt_cash_days').select('day,state').eq('id', it.record_id).single()
      if (d) await P.sincronizarGrupo(api, 'Caixa', [P.linhaCaixa(d.day, d.state)])
      return
    }
    case 'mgmt_stock_moves':
    case 'mgmt_stock_products': {
      const itemId = it.entity === 'mgmt_stock_products' ? it.record_id : (await db.from('mgmt_stock_moves').select('item_id').eq('id', it.record_id).single()).data!.item_id
      const [{ data: prod }, { data: item }, { data: movs }] = await Promise.all([
        db.from('mgmt_stock_products').select('initial_quantity').eq('item_id', itemId).maybeSingle(),
        db.from('mgmt_items').select('name').eq('id', itemId).single(),
        db.from('mgmt_stock_moves').select('kind,quantity').eq('item_id', itemId).eq('status', 'ativo'),
      ])
      const soma = (k: string) => (movs ?? []).filter((m) => m.kind === k).reduce((a, m) => a + m.quantity, 0)
      await P.sincronizarGrupo(api, 'Estoque', [P.linhaEstoque({ item_id: itemId, name: item!.name, initial: prod?.initial_quantity ?? 0, entradas: soma('Entrada'), saidas: soma('Saída') })])
      return
    }
    case 'mgmt_goals':
      await metasEConfig(api, org)
      return
    case 'mgmt_items':
    case 'mgmt_professional_rates':
    case 'mgmt_settings':
      await metasEConfig(api, org)
      return
  }
}

/** Config A5:G (itens e barbeiros), ano de referência, Metas e Comissões: regravados inteiros a partir do banco. */
async function metasEConfig(api: Sheets, org: string) {
  const [{ data: s }, { data: itens }, { data: taxas }, { data: pros }, { data: metas }] = await Promise.all([
    db.from('mgmt_settings').select('*').eq('organization_id', org).maybeSingle(),
    db.from('mgmt_items').select('name,kind,price,commission_rate,duration_minutes').eq('organization_id', org).eq('active', true).order('kind').order('name'),
    db.from('mgmt_professional_rates').select('professional_id,default_commission').eq('organization_id', org),
    db.from('professionals').select('id,display_name').eq('organization_id', org).eq('active', true).order('display_name'),
    db.from('mgmt_goals').select('year,month,revenue_goal').eq('organization_id', org),
  ])
  const ano = s?.reference_year ?? new Date().getFullYear()
  await api.limpar('Config', 'A5:G')
  const n = Math.max(itens?.length ?? 0, pros?.length ?? 0)
  const linhas: { r: number; valores: P.Celula[] }[] = []
  for (let i = 0; i < n; i++) {
    const it = itens?.[i], pr = pros?.[i]
    linhas.push({ r: 5 + i, valores: [it?.name ?? '', it ? Number(it.price) : '', it?.commission_rate ?? '', pr?.display_name ?? '', pr ? Number(taxas?.find((t) => t.professional_id === pr.id)?.default_commission ?? 0) : '', it?.duration_minutes ?? '', it?.kind ?? ''] })
  }
  await api.gravar('Config', linhas)
  await api.gravarCelulas('Config', { I5: ano })
  await api.gravarCelulas('Metas e Projeções', { A18: 'Crescimento esperado', B18: Number(s?.monthly_growth ?? 0.05) })
  const porMes: Record<number, number | null> = {}
  for (const m of metas ?? []) if (m.year === ano) porMes[m.month] = m.revenue_goal == null ? null : Number(m.revenue_goal)
  await P.sincronizarGrupo(api, 'Metas e Projeções', P.linhasMetas(porMes))
  await P.sincronizarGrupo(api, 'Comissões', P.linhasComissoes((pros ?? []).map((p) => ({ id: p.id, name: p.display_name })), ano))
}

/** Agenda e Clientes vêm das tabelas do agendamento, que não foram alteradas: atualização completa a cada 15 minutos. */
async function atualizacaoCompleta(api: Sheets, org: string, c: Awaited<ReturnType<typeof contexto>>) {
  const desde = new Date(Date.now() - 30 * 864e5).toISOString()
  const { data: ags } = await db.from('appointments').select('id,client_id,service_id,starts_at,duration_minutes,status,created_at,services(name)').eq('organization_id', org).gte('starts_at', desde).order('starts_at')
  const ST: Record<string, string> = { pending: 'Solicitado', approved: 'Agendado', completed: 'Feito', cancelled: 'Cancelado', rejected: 'Cancelado' }
  await P.sincronizarGrupo(api, 'Agenda', (ags ?? []).map((a) => {
    const local = new Date(new Date(a.starts_at).getTime() - 3 * 3600e3).toISOString()
    return P.linhaAgenda({ id: a.id, date: local.slice(0, 10), time: local.slice(11, 16), client: c.ctx.cliente(a.client_id), services: (a.services as { name?: string } | null)?.name ?? '', duration: a.duration_minutes, status: ST[a.status] ?? a.status, origin: 'app', created_at: a.created_at })
  }))
  await P.sincronizarGrupo(api, 'Clientes', [...c.clientes.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map((x) => P.linhaCliente(x)))
  const ano = (await db.from('mgmt_settings').select('reference_year').eq('organization_id', org).maybeSingle()).data?.reference_year ?? new Date().getFullYear()
  await P.sincronizarGrupo(api, 'Dias do mês', P.linhasDiasDoAno(ano))
  await db.rpc('sheets_set_connection_state_v1', { p_org: org, p_status: 'conectado', p_error: null, p_full_refresh: true })
}

Deno.serve(async (req) => {
  if (req.headers.get('authorization') !== `Bearer ${Deno.env.get('SHEETS_SYNC_KEY')}`) return new Response('não autorizado', { status: 401 })
  const { data: fila, error } = await db.rpc('sheets_claim_batch_v1', { p_limit: 50 })
  if (error) return new Response(error.message, { status: 500 })
  const porOrg = new Map<string, Item[]>()
  for (const it of (fila ?? []) as Item[]) porOrg.set(it.organization_id, [...(porOrg.get(it.organization_id) ?? []), it])
  const resultado = { ok: 0, erro: 0 }
  for (const [org, itens] of porOrg) {
    let api: Sheets
    let c: Awaited<ReturnType<typeof contexto>>
    try {
      const { data: con } = await db.rpc('sheets_get_connection_v1', { p_org: org }).single<{ spreadsheet_id: string; refresh_token: string; status: string; last_full_refresh_at: string | null }>()
      if (!con?.refresh_token || !con.spreadsheet_id) throw new ErroPermanente('Barbearia sem planilha conectada.')
      api = new Sheets(await tokenDeAcesso(con.refresh_token), con.spreadsheet_id)
      c = await contexto(org)
      if (!con.last_full_refresh_at || Date.now() - Date.parse(con.last_full_refresh_at) > 15 * 60e3) await atualizacaoCompleta(api, org, c)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (e instanceof ErroPermanente) await db.rpc('sheets_set_connection_state_v1', { p_org: org, p_status: 'erro', p_error: msg })
      for (const it of itens) { await db.rpc('sheets_finish_v1', { p_id: it.id, p_ok: false, p_error: msg }); resultado.erro++ }
      continue
    }
    for (const it of itens) {
      try {
        await processar(api, org, it, c)
        await db.rpc('sheets_finish_v1', { p_id: it.id, p_ok: true })
        resultado.ok++
      } catch (e) {
        await db.rpc('sheets_finish_v1', { p_id: it.id, p_ok: false, p_error: e instanceof Error ? e.message.slice(0, 500) : String(e) })
        resultado.erro++
      }
    }
  }
  return Response.json(resultado)
})
