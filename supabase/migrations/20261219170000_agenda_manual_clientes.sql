-- Painel Pro/Exclusive: cadastro de cliente pelo profissional e agendamento feito pela própria agenda
-- (um ou mais serviços em sequência). Funções novas; nada existente é alterado.
-- Quem pode: gestor da barbearia ou admin BLS (private.can_manage_org) e o barbeiro na própria agenda,
-- se o gestor liberou (private.barber_can_manage).

create or replace function public.create_client_v1(
  p_organization_id uuid, p_name text, p_phone text, p_email text default null,
  p_address text default null, p_number text default null, p_neighborhood text default null, p_city text default null, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); v_existing boolean := false;
begin
  if not (private.can_manage_org(p_organization_id) or exists (
      select 1 from public.professionals pr where pr.organization_id = p_organization_id and pr.user_id = auth.uid()
         and private.barber_can_manage(p_organization_id, pr.id))) then
    raise exception 'Sem permissão para cadastrar clientes nesta barbearia.';
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Informe o nome do cliente.'; end if;
  if length(v_digits) < 10 then raise exception 'Informe o telefone com DDD.'; end if;
  if length(trim(p_name)) > 120 or length(coalesce(p_email, '')) > 254 or length(coalesce(p_address, '')) > 200
     or length(coalesce(p_notes, '')) > 1000 then raise exception 'Um ou mais campos excedem o tamanho permitido.'; end if;
  -- Mesmo telefone na mesma barbearia: reaproveita o cadastro.
  select c.id into v_id from public.clients c
   where c.organization_id = p_organization_id and regexp_replace(c.phone, '\D', '', 'g') = v_digits
   order by c.created_at limit 1;
  if v_id is not null then
    v_existing := true;
  else
    insert into public.clients (organization_id, name, phone, email, address, number, neighborhood, city, notes)
    values (p_organization_id, trim(p_name), trim(p_phone), nullif(lower(trim(coalesce(p_email, ''))), ''),
            nullif(trim(coalesce(p_address, '')), ''), nullif(trim(coalesce(p_number, '')), ''),
            nullif(trim(coalesce(p_neighborhood, '')), ''), nullif(trim(coalesce(p_city, '')), ''), nullif(trim(coalesce(p_notes, '')), ''))
    returning id into v_id;
  end if;
  return jsonb_build_object('id', v_id, 'existing', v_existing);
end $$;
revoke all on function public.create_client_v1(uuid, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.create_client_v1(uuid, text, text, text, text, text, text, text, text) to authenticated;

create or replace function public.create_manual_appointment_v1(
  p_organization_id uuid, p_professional_id uuid, p_client_id uuid, p_starts_at timestamptz, p_service_ids uuid[], p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_client public.clients%rowtype; v_org public.organizations%rowtype; v_service public.services%rowtype;
  v_start timestamptz := p_starts_at; v_end timestamptz; v_ids uuid[] := '{}'; v_id uuid; v_sid uuid;
  v_travel int; v_tz text; v_address text;
begin
  if not (private.can_manage_org(p_organization_id) or private.barber_can_manage(p_organization_id, p_professional_id)) then
    raise exception 'Sem permissão para agendar nesta agenda.';
  end if;
  if p_starts_at is null or coalesce(array_length(p_service_ids, 1), 0) = 0 then raise exception 'Escolha o horário e pelo menos um serviço.'; end if;
  if array_length(p_service_ids, 1) > 10 then raise exception 'No máximo 10 serviços por agendamento.'; end if;
  if p_starts_at < now() - interval '1 day' then raise exception 'Não é possível agendar em datas passadas.'; end if;
  select * into v_org from public.organizations where id = p_organization_id;
  select * into v_client from public.clients where id = p_client_id and organization_id = p_organization_id;
  if v_client.id is null then raise exception 'Cliente não encontrado nesta barbearia.'; end if;
  if not exists (select 1 from public.professionals where id = p_professional_id and organization_id = p_organization_id and active) then
    raise exception 'Profissional indisponível.';
  end if;
  select coalesce(s.travel_minutes, 30), coalesce(s.timezone, 'America/Sao_Paulo') into v_travel, v_tz
    from public.app_settings s where s.organization_id = p_organization_id limit 1;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo');
  -- Deslocamento só conta para quem atende a domicílio.
  v_travel := case when v_org.organization_type = 'solo' then coalesce(v_travel, 30) else 0 end;
  v_address := case when v_org.organization_type = 'solo'
    then coalesce(nullif(concat_ws(', ', v_client.address, v_client.number, v_client.neighborhood, v_client.city), ''), 'Endereço a combinar')
    else coalesce(nullif(trim(coalesce(v_org.address, '')), ''), 'Na barbearia') end;

  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || p_professional_id::text, 0));

  foreach v_sid in array p_service_ids loop
    select * into v_service from public.services where id = v_sid and organization_id = p_organization_id and active;
    if v_service.id is null then raise exception 'Serviço indisponível.'; end if;
    v_end := v_start + make_interval(mins => v_service.duration_minutes);
    if exists (select 1 from public.appointments a
                where a.organization_id = p_organization_id and a.professional_id = p_professional_id
                  and a.status in ('pending', 'approved') and a.id <> all(v_ids)
                  and tstzrange(a.starts_at - make_interval(mins => v_travel), a.starts_at + make_interval(mins => a.duration_minutes + v_travel), '[)')
                   && tstzrange(v_start, v_end, '[)')) then
      raise exception 'O horário das % já está ocupado.', to_char(v_start at time zone v_tz, 'HH24:MI');
    end if;
    if exists (select 1 from public.blocked_dates b
                where b.organization_id = p_organization_id and (b.professional_id is null or b.professional_id = p_professional_id)
                  and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(v_start, v_end, '[)')) then
      raise exception 'O horário das % está bloqueado (folga).', to_char(v_start at time zone v_tz, 'HH24:MI');
    end if;
    insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes, status, address, notes)
    values (p_organization_id, p_professional_id, v_client.id, v_service.id, v_start, v_service.duration_minutes, 'approved', v_address,
            nullif(trim(coalesce(p_notes, '')), ''))
    returning id into v_id;
    v_ids := v_ids || v_id;
    v_start := v_end;
  end loop;
  return jsonb_build_object('ids', to_jsonb(v_ids), 'ends_at', v_start);
end $$;
revoke all on function public.create_manual_appointment_v1(uuid, uuid, uuid, timestamptz, uuid[], text) from public, anon;
grant execute on function public.create_manual_appointment_v1(uuid, uuid, uuid, timestamptz, uuid[], text) to authenticated;
