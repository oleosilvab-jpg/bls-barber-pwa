-- Exclusive: põe, troca ou tira a região de um horário já marcado (por exemplo, quando a cidade do cliente é preenchida depois).
-- Só o profissional muda, com um toque; nada é recalculado sozinho. Desfazer: 20261224060000_regiao_em_horario_marcado.down.sql
create or replace function public.set_appointment_area_v1(p_appointment_id uuid, p_area_id uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_a public.appointments%rowtype; v_ids uuid[]; v_id uuid;
begin
  select * into v_a from public.appointments where id = p_appointment_id for update;
  if v_a.id is null or not (private.can_manage_org(v_a.organization_id) or private.barber_can_manage(v_a.organization_id, v_a.professional_id)) then
    raise exception 'Sem permissão para mudar este agendamento.' using errcode = '42501';
  end if;
  if v_a.visit_id is not null or v_a.status not in ('pending', 'approved') then raise exception 'Só dá para mudar a região de horários em aberto.'; end if;
  if p_area_id is not null and not exists (select 1 from public.organization_service_areas where id = p_area_id and organization_id = v_a.organization_id) then
    raise exception 'Região não encontrada. Atualize a tela e escolha de novo.';
  end if;
  -- os serviços do mesmo atendimento são gravados juntos, um por linha
  v_ids := array(select id from public.appointments where organization_id = v_a.organization_id and professional_id = v_a.professional_id
                   and client_id is not distinct from v_a.client_id and created_at = v_a.created_at and status in ('pending', 'approved')
                   and items is distinct from '[]'::jsonb order by starts_at, id for update);
  -- com comanda, o valor já é o da comanda
  if exists (select 1 from public.appointments where id = any(v_ids) and items is not null
               and (jsonb_array_length(items) <> 1 or (items -> 0 ->> 'price')::numeric is distinct from (area_adjustment ->> 'price')::numeric))
     or exists (select 1 from public.mgmt_records c where c.organization_id = v_a.organization_id and c.entity = 'comandas' and c.data ->> 'status' <> 'cancelada'
                  and (c.data ->> 'agendamentoId' = any(v_ids::text[])
                       or exists (select 1 from public.mgmt_records g where g.organization_id = v_a.organization_id and g.entity = 'agenda'
                                    and g.record_id = c.data ->> 'agendamentoId' and g.data -> 'appIds' ?| v_ids::text[]))) then
    raise exception 'Este horário já tem comanda. Mude o valor na comanda.';
  end if;
  foreach v_id in array v_ids loop
    perform set_config('bls.comanda_na_agenda', v_id::text, true);
    update public.appointments set items = null, area_adjustment = null where id = v_id;
  end loop;
  perform set_config('bls.comanda_na_agenda', '', true);
  if p_area_id is not null then perform private.apply_area_adjustment(v_ids, p_area_id); end if;
end $$;
revoke execute on function public.set_appointment_area_v1(uuid, uuid) from public, anon;
grant execute on function public.set_appointment_area_v1(uuid, uuid) to authenticated;
