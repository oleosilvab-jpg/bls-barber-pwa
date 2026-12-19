-- Migrações aplicadas em produção depois da cópia (19/12/2026): copiadas do main, na mesma ordem.
-- Logo do estabelecimento no cabeçalho do BLS Barber Pro / Exclusive (todos os planos).
-- Aditivo: coluna nova em organizations, regra de upload só para arquivos "<org>/header-*" no bucket público org-logos
-- (o White Label continua com as regras próprias) e RPC para gravar o caminho.
alter table public.organizations add column if not exists logo_path text
  check (logo_path is null or char_length(logo_path) <= 200);

create or replace function private.can_manage_org_header_logo(p_object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select split_part(p_object_name, '/', 2) like 'header-%'
     and exists (select 1 from public.organizations o
                  where o.id::text = split_part(p_object_name, '/', 1) and private.can_manage_org(o.id));
$$;
revoke execute on function private.can_manage_org_header_logo(text) from public, anon;
grant execute on function private.can_manage_org_header_logo(text) to authenticated;

create policy "Org managers upload header logo" on storage.objects for insert to authenticated
  with check (bucket_id = 'org-logos' and private.can_manage_org_header_logo(name));
create policy "Org managers delete header logo" on storage.objects for delete to authenticated
  using (bucket_id = 'org-logos' and private.can_manage_org_header_logo(name));

create or replace function public.set_org_logo_v1(p_organization_id uuid, p_logo_path text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_org(p_organization_id) then raise exception 'Somente o gestor pode trocar a logo.'; end if;
  if p_logo_path is not null and (split_part(p_logo_path, '/', 1) <> p_organization_id::text
                                  or split_part(p_logo_path, '/', 2) not like 'header-%') then
    raise exception 'Arquivo de logo inválido.';
  end if;
  update public.organizations set logo_path = p_logo_path, updated_at = now() where id = p_organization_id;
end $$;
revoke execute on function public.set_org_logo_v1(uuid, text) from public, anon;
grant execute on function public.set_org_logo_v1(uuid, text) to authenticated;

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
