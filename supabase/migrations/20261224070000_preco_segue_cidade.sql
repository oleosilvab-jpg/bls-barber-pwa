-- Exclusive: quando o profissional salva a cidade ou o bairro no cadastro e isso muda a região do cliente,
-- os horários em aberto dele (de hoje em diante) passam para o preço da região nova.
-- Não muda: concluídos, cancelados, com comanda ou valor mudado à mão, e quem está numa região escolhida à mão.
-- Desfazer: 20261224070000_preco_segue_cidade.down.sql
create or replace function private.reprice_client_appointments(p_client uuid, p_org uuid, p_old uuid, p_new uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_id uuid; v_n integer := 0; v_new uuid := p_new;
begin
  if p_old is not distinct from p_new or not private.org_adjusts_by_area(p_org) then return 0; end if;
  -- região sem ajuste é preço normal
  if not exists (select 1 from public.organization_service_areas where id = p_new and adjustment_type is not null) then v_new := null; end if;
  for v_id in
    select distinct on (a.professional_id, a.created_at) a.id from public.appointments a
     where a.organization_id = p_org and a.client_id = p_client and a.visit_id is null and a.status in ('pending', 'approved')
       and a.starts_at >= (date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')
       and a.items is distinct from '[]'::jsonb
       and (a.area_adjustment ->> 'area_id' is null and v_new is not null or a.area_adjustment ->> 'area_id' = p_old::text)
     order by a.professional_id, a.created_at, a.starts_at
  loop
    begin
      perform public.set_appointment_area_v1(v_id, v_new);
      v_n := v_n + 1;
    exception when raise_exception then
      if sqlerrm not like 'Este horário já tem comanda%' then raise; end if; -- o valor da comanda fica como está
    end;
  end loop;
  return v_n;
end $$;
revoke execute on function private.reprice_client_appointments(uuid, uuid, uuid, uuid) from public, anon, authenticated;

-- update_client_v1: depois de gravar, atualiza os horários. O resto da função continua igual.
do $$
declare
  v_def text := pg_get_functiondef('public.update_client_v1(uuid,text,text,text,text,text,text,text,text)'::regprocedure);
  v_fim text := $x$  return jsonb_build_object('id', v_client.id);
$x$;
begin
  if position('reprice_client_appointments' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_fim, ''))) <> length(v_fim) then raise exception 'Fim de update_client_v1 não encontrado'; end if;
  execute replace(v_def, v_fim, $x$  return jsonb_build_object('id', v_client.id, 'repriced', private.reprice_client_appointments(v_client.id, v_client.organization_id,
    private.match_service_area(v_client.organization_id, v_client.neighborhood, v_client.city), private.match_service_area(v_client.organization_id, p_neighborhood, p_city)));
$x$);
end $$;
