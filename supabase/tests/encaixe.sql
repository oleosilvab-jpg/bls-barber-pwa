-- Encaixe na agenda do profissional: lança um atendimento mesmo em horário já ocupado ou bloqueado (folga).
-- Função nova (v2) com o parâmetro p_fit_in; a v1 fica intacta (a Gestão e a agenda continuam usando o mesmo contrato).
create or replace function public.create_manual_appointment_v2(p_organization_id uuid, p_professional_id uuid, p_client_id uuid,
  p_starts_at timestamptz, p_service_ids uuid[], p_notes text default null, p_fit_in boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_client public.clients%rowtype; v_org public.organizations%rowtype; v_service public.services%rowtype;
  v_start timestamptz := p_starts_at; v_end timestamptz; v_ids uuid[] := '{}'; v_id uuid; v_sid uuid;
  v_tz text; v_address text; v_notes text;
begin
  if not coalesce(p_fit_in, false) then
    return public.create_manual_appointment_v1(p_organization_id, p_professional_id, p_client_id, p_starts_at, p_service_ids, p_notes);
  end if;
  if not (private.can_manage_org(p_organization_id) or private.barber_can_manage(p_organization_id, p_professional_id)) then
    raise exception 'Sem permissão para agendar nesta agenda.';
  end if;
  if p_starts_at is null or coalesce(array_length(p_service_ids, 1), 0) = 0 then raise exception 'Escolha o horário e pelo menos um serviço.'; end if;
  if array_length(p_service_ids, 1) > 10 then raise exception 'No máximo 10 serviços por agendamento.'; end if;
  select * into v_org from public.organizations where id = p_organization_id;
  select * into v_client from public.clients where id = p_client_id and organization_id = p_organization_id;
  if v_client.id is null then raise exception 'Cliente não encontrado nesta barbearia.'; end if;
  if not exists (select 1 from public.professionals where id = p_professional_id and organization_id = p_organization_id and active) then
    raise exception 'Profissional indisponível.';
  end if;
  select coalesce(s.timezone, 'America/Sao_Paulo') into v_tz from public.app_settings s where s.organization_id = p_organization_id limit 1;
  v_address := case when v_org.organization_type = 'solo'
    then coalesce(nullif(concat_ws(', ', v_client.address, v_client.number, v_client.neighborhood, v_client.city), ''), 'Endereço a combinar')
    else coalesce(nullif(trim(coalesce(v_org.address, '')), ''), 'Na barbearia') end;
  v_notes := 'Encaixe' || coalesce(' · ' || nullif(trim(coalesce(p_notes, '')), ''), '');
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || p_professional_id::text, 0));
  foreach v_sid in array p_service_ids loop
    select * into v_service from public.services where id = v_sid and organization_id = p_organization_id and active;
    if v_service.id is null then raise exception 'Serviço indisponível.'; end if;
    v_end := v_start + make_interval(mins => v_service.duration_minutes);
    insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address, notes)
    values (p_organization_id, p_professional_id, v_client.id, v_service.id, v_start, v_service.duration_minutes, 'approved', v_address, v_notes)
    returning id into v_id;
    v_ids := v_ids || v_id;
    v_start := v_end;
  end loop;
  return jsonb_build_object('ids', to_jsonb(v_ids), 'ends_at', v_start);
end $function$;
revoke execute on function public.create_manual_appointment_v2(uuid, uuid, uuid, timestamptz, uuid[], text, boolean) from public, anon;
grant execute on function public.create_manual_appointment_v2(uuid, uuid, uuid, timestamptz, uuid[], text, boolean) to authenticated;
do $$ declare r text := ''; ok boolean; j jsonb; v_org uuid := '28e35774-5ea2-4414-857c-209afdecb3b3';
  v_pro uuid := 'dc6c562d-0894-40a9-a0c0-bde1f248ab06'; v_cli uuid := 'd9ac2ac5-545d-4a4b-abd3-7f09e8af88e1'; v_srv uuid[] := array['6dd4d7b3-20a0-4e6c-b086-c92f1038776d']::uuid[]; begin
  perform set_config('request.jwt.claims', json_build_object('sub','8e967dde-d3d0-4895-a399-820320ff9d65','role','authenticated')::text, true); execute 'set local role authenticated';
  begin perform public.create_manual_appointment_v2(v_org, v_pro, v_cli, '2026-12-21T14:30:00-03:00', v_srv, null, false); ok := false; exception when others then ok := sqlerrm ~ 'ocupado'; end;
  r := r || 'sem encaixe recusa sobreposto: ' || ok;
  j := public.create_manual_appointment_v2(v_org, v_pro, v_cli, '2026-12-21T14:30:00-03:00', v_srv, 'teste', true);
  r := r || ' | encaixe aceito: ' || (jsonb_array_length(j->'ids') = 1) || ' notas: ' || (select notes from public.appointments where id = (j->'ids'->>0)::uuid);
  execute 'reset role';
  insert into public.blocked_dates(organization_id, professional_id, starts_at, ends_at) values (v_org, null, '2026-12-29T10:00:00-03:00', '2026-12-29T20:00:00-03:00');
  perform set_config('request.jwt.claims', json_build_object('sub','8e967dde-d3d0-4895-a399-820320ff9d65','role','authenticated')::text, true); execute 'set local role authenticated';
  begin perform public.create_manual_appointment_v2(v_org, v_pro, v_cli, '2026-12-29T15:00:00-03:00', v_srv, null, true); ok := true; exception when others then ok := false; r := r || '(' || sqlerrm || ')'; end;
  r := r || ' | encaixe em folga aceito: ' || ok;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role','authenticated')::text, true); execute 'set local role authenticated';
  begin perform public.create_manual_appointment_v2(v_org, v_pro, v_cli, '2026-12-29T17:00:00-03:00', v_srv, null, true); ok := false; exception when others then ok := sqlerrm ~ 'permissão'; end;
  r := r || ' | estranho recusado: ' || ok;
  execute 'reset role';
  raise exception 'RESULTADO: %', r; end $$;
