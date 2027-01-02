import { useEffect, useState } from 'react'
import { ehEncaixe } from '../lib/format.ts'
import { supabase } from '../lib/supabase'
import { apptMerged, type ApptItem } from '../lib/apptItems.ts'
import { cobraPorRegiao, REGIAO_COLS, type AjusteGravado, type Regiao } from '../lib/regioes.ts'
import type { AccountKind, AppLeitura, ItemTipo, PermissoesBarbeiro, Ponte } from './types.ts'
import type { LinhaNuvem, Remoto } from './store.ts'

/** Tipo de conta e permissões vindos do cadastro (RPC get_my_organizations_v2, do thread de integração). */
export type ContaGestao = { account_kind: AccountKind | null; owner_attends: boolean | null; role: string; professional_id: string | null; permissions: PermissoesBarbeiro | null }

export function useContaGestao(orgId: string | undefined) {
  const [conta, setConta] = useState<ContaGestao | null>(null)
  useEffect(() => {
    if (!orgId) return
    let alive = true
    supabase.rpc('get_my_organizations_v2').then(({ data, error }) => {
      if (!alive || error) return // sem a v2 aplicada, a gestão segue com o perfil escolhido em Config
      const r = ((data ?? []) as (ContaGestao & { organization_id: string })[]).find((x) => x.organization_id === orgId)
      if (r) setConta(r)
    })
    return () => { alive = false }
  }, [orgId])
  return conta
}

/** Ligação da gestão com a tabela public.mgmt_records (RLS: só gestor da barbearia ou admin BLS). */
export function remotoSupabase(orgId: string): Remoto {
  return {
    async carregar() {
      const todas: LinhaNuvem[] = []
      for (let de = 0; ; de += 1000) {
        const { data, error } = await supabase.from('mgmt_records').select('entity, record_id, data')
          .eq('organization_id', orgId).order('created_at').order('record_id').range(de, de + 999)
        if (error) throw new Error(error.message)
        todas.push(...(data as LinhaNuvem[]))
        if (!data || data.length < 1000) return todas
      }
    },
    async salvar(linhas) {
      const { error } = await supabase.from('mgmt_records')
        .upsert(linhas.map((l) => ({ organization_id: orgId, entity: l.entity, record_id: l.record_id, data: l.data })), { onConflict: 'organization_id,entity,record_id' })
      if (error) throw new Error(error.message)
    },
  }
}

const TZ = 'America/Sao_Paulo'
const diaSP = (ts: string) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ts))
const horaSP = (ts: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ts))
const isoSP = (data: string, hora: string) => `${data}T${hora.slice(0, 5)}:00-03:00` // Brasil sem horário de verão desde 2019
const somar = (data: string, dias: number) => { const d = new Date(data + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10) }
function erro(e: { message: string } | null) { if (e) throw new Error(e.message) }

const regiaoGravada = (a: AjusteGravado | null) => (!a ? undefined : a.outside ? { nome: '', tipo: null, ajuste: 0, fora: true }
  : { id: a.area_id, nome: a.name ?? '', tipo: a.type ?? null, ajuste: Number(a.value ?? 0), valor: Number(a.price ?? 0), servico: a.service_id })

/** Ligação da Gestão com as tabelas do app principal (mesmas regras de acesso do painel do dono). */
export function ponteSupabase(orgId: string): Ponte {
  return {
    async ler(): Promise<AppLeitura> {
      const hoje = diaSP(new Date().toISOString())
      const [pr, sv, cl, av, ag, rg] = await Promise.all([
        supabase.from('professionals').select('id, display_name, active').eq('organization_id', orgId).order('created_at'),
        supabase.from('services').select('id, name, price, duration_minutes, active, deleted_at').eq('organization_id', orgId).order('name'),
        supabase.from('clients').select('id, name, phone, email, address, number, neighborhood, city, notes, deleted_at').eq('organization_id', orgId).order('name').limit(5000),
        supabase.from('availability').select('weekday, start_time, end_time').eq('organization_id', orgId).eq('active', true),
        supabase.from('appointments').select('id, starts_at, duration_minutes, status, address, notes, client_id, service_id, professional_id, items, area_adjustment').eq('organization_id', orgId)
          .gte('starts_at', isoSP(somar(hoje, -180), '00:00')).lte('starts_at', isoSP(somar(hoje, 365), '23:59')).order('starts_at').limit(5000),
        supabase.from('organization_service_areas').select(REGIAO_COLS).eq('organization_id', orgId).order('city'),
      ])
      for (const r of [pr, sv, cl, av, ag, rg]) erro(r.error)
      type C = { id: string; name: string; phone: string | null; email: string | null; address: string | null; number: string | null; neighborhood: string | null; city: string | null; notes: string | null; deleted_at: string | null }
      return {
        profissionais: (pr.data ?? []).map((p) => ({ id: p.id, nome: p.display_name, ativo: p.active })),
        servicos: (sv.data ?? []).map((s) => ({ id: s.id, nome: s.name, preco: Number(s.price), duracao: s.duration_minutes, ativo: s.active && !s.deleted_at, excluido: !!s.deleted_at })),
        clientes: ((cl.data ?? []) as C[]).map((c) => ({
          id: c.id, nome: c.name, telefone: c.phone ?? '', email: c.email ?? '', observacoes: c.notes ?? '', excluido: !!c.deleted_at, bairro: c.neighborhood ?? '', cidade: c.city ?? '',
          endereco: [[c.address, c.number].filter(Boolean).join(', '), c.neighborhood, c.city].filter(Boolean).join(' · '),
        })),
        regioes: cobraPorRegiao((rg.data ?? []) as Regiao[]) ? (rg.data as Regiao[]) : [],
        disponibilidade: (av.data ?? []).map((a) => ({ dia: a.weekday, inicio: String(a.start_time).slice(0, 5), fim: String(a.end_time).slice(0, 5) })),
        agenda: (ag.data ?? []).filter((a) => !apptMerged(a)).map((a) => ({ id: a.id, data: diaSP(a.starts_at), hora: horaSP(a.starts_at), duracao: a.duration_minutes, servicoId: a.service_id, clienteId: a.client_id, profissionalId: a.professional_id, status: a.status, endereco: a.address ?? '', encaixe: ehEncaixe(a.notes), regiao: regiaoGravada(a.area_adjustment as AjusteGravado | null),
          itens: (a.items as ApptItem[] | null)?.map((i) => ({ servicoId: i.service_id, nome: i.name, tipo: i.type as ItemTipo, valor: Number(i.price) })) ?? null })),
      }
    },
    async criarCliente(c) {
      const { data, error } = await supabase.rpc('create_client_v1', { p_organization_id: orgId, p_name: c.nome, p_phone: c.telefone, p_email: c.email || null, p_address: c.endereco || null, p_number: null, p_neighborhood: null, p_city: null, p_notes: c.observacoes || null })
      erro(error)
      return (data as { id: string }).id
    },
    async salvarTelefone(id, telefone) {
      // update_client_v1 grava o cadastro inteiro: manda de volta os outros campos como estão no app
      const { data: c, error } = await supabase.from('clients').select('name, email, address, number, neighborhood, city, notes').eq('id', id).single()
      erro(error)
      const r = await supabase.rpc('update_client_v1', { p_client_id: id, p_name: c!.name, p_phone: telefone, p_email: c!.email, p_address: c!.address, p_number: c!.number, p_neighborhood: c!.neighborhood, p_city: c!.city, p_notes: c!.notes })
      erro(r.error)
    },
    async salvarServico(s) {
      const payload = { name: s.nome, price: s.preco, duration_minutes: s.duracao, active: s.ativo }
      if (s.appId) { const { error } = await supabase.from('services').update(payload).eq('id', s.appId); erro(error); return s.appId }
      const { data, error } = await supabase.from('services').insert({ ...payload, organization_id: orgId }).select('id').single()
      erro(error)
      return data!.id as string
    },
    async agendar(p) {
      const { data, error } = await supabase.rpc(p.regiaoId ? 'create_manual_appointment_v3' : 'create_manual_appointment_v2', { ...(p.regiaoId ? { p_area_id: p.regiaoId } : {}), p_organization_id: orgId, p_professional_id: p.profissionalId, p_client_id: p.clienteId, p_starts_at: isoSP(p.data, p.hora), p_service_ids: p.servicoIds, p_notes: null, p_fit_in: !!p.encaixe })
      erro(error)
      return ((data as { ids: string[] }).ids ?? []).map(String)
    },
    async atualizarAgendamento(id, p) {
      const upd: Record<string, string> = {}
      if (p.status) upd.status = p.status
      if (p.data && p.hora) upd.starts_at = isoSP(p.data, p.hora)
      const { error } = await supabase.from('appointments').update(upd).eq('id', id)
      erro(error)
    },
    async corrigirPelaComanda(ids, p) {
      const { error } = await supabase.rpc('update_appointment_from_comanda_v1', {
        p_appointment_ids: ids, p_client_id: p.clienteId ?? null, p_professional_id: p.profissionalId ?? null,
        p_starts_at: p.data && p.hora ? isoSP(p.data, p.hora) : null, p_set_area: p.regiaoId !== undefined, p_area_id: p.regiaoId || null,
      })
      erro(error)
    },
    async sincronizarItens(ids, itens, duracao) {
      const { error } = await supabase.rpc('sync_appointment_items_v1', {
        p_appointment_ids: ids, p_items: itens.map((i) => ({ service_id: i.servicoId, name: i.nome, type: i.tipo, price: i.valor })), p_duration_minutes: duracao > 0 ? duracao : null,
      })
      erro(error)
    },
  }
}
