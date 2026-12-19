-- BLS Salon PRO | Migração 5 de 5: funções (RPC) do Salon.
-- ADITIVO. Só cria funções NOVAS; nenhuma função do Barber é alterada.
-- Regras de segurança seguidas em todas:
--   * SECURITY DEFINER com search_path vazio; autorização sempre por auth.uid() e helpers privados,
--     nunca por ids ou papéis enviados pelo app.
--   * Todo horário é recalculado no servidor (o app só sugere; o banco decide).
--   * EXECUTE retirado de PUBLIC/anon e liberado só para quem precisa.
-- Desfazer: 20261220090400_salon_5_rpcs.down.sql

-- ---------------------------------------------------------------------------------------------
-- Núcleo: tenta encaixar uma lista de serviços a partir de um horário.
-- p_items: [{"service_id": uuid, "professional_id": uuid|null}] (1 a 6 itens; null = qualquer profissional)
-- p_mode : 'sequence' (um depois do outro) | 'parallel' (todos ao mesmo tempo, profissionais diferentes)
-- Devolve a lista planejada (jsonb) ou null quando não cabe.
-- ---------------------------------------------------------------------------------------------
create or replace function private.salon_check_items(p_items jsonb, p_mode text)
returns void language plpgsql immutable set search_path = ''
as $$
declare v jsonb;
begin
  if p_mode is null or p_mode not in ('sequence', 'parallel') then
    raise exception 'Modo inválido. Use sequence ou parallel.' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 6 then
    raise exception 'Escolha de 1 a 6 serviços.' using errcode = '22023';
  end if;
  for v in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v) <> 'object'
       or coalesce(v ->> 'service_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or (v ? 'professional_id' and jsonb_typeof(v -> 'professional_id') <> 'null'
           and coalesce(v ->> 'professional_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      raise exception 'Serviço ou profissional inválido.' using errcode = '22023';
    end if;
  end loop;
end;
$$;

create or replace function private.salon_plan(
  p_organization_id uuid, p_starts_at timestamptz, p_items jsonb, p_mode text, p_online boolean)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tz text;
  i integer;
  v_item jsonb;
  v_svc public.services;
  v_want uuid;
  v_cand uuid;
  v_ok boolean;
  v_found boolean;
  v_start timestamptz;
  v_end timestamptz;
  v_local timestamp;
  v_cursor timestamptz := p_starts_at;
  v_prev_prof uuid;
  v_prev_after integer := 0;
  v_ranges tstzrange[];
  v_rrange tstzrange;
  v_kind text;
  v_res uuid;
  v_res_ids uuid[];
  v_plan_prof uuid[] := '{}';
  v_plan_prange tstzrange[] := '{}';
  v_plan_res uuid[] := '{}';
  v_plan_rrange tstzrange[] := '{}';
  v_used uuid[] := '{}';
  v_out jsonb := '[]'::jsonb;
begin
  perform private.salon_check_items(p_items, p_mode);
  select coalesce(s.timezone, 'America/Sao_Paulo') into v_tz from public.app_settings s where s.organization_id = p_organization_id;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo');

  for i in 0 .. jsonb_array_length(p_items) - 1 loop
    v_item := p_items -> i;
    v_want := nullif(v_item ->> 'professional_id', '')::uuid;
    select * into v_svc from public.services s
     where s.id = (v_item ->> 'service_id')::uuid and s.organization_id = p_organization_id
       and s.active = true and (not p_online or s.online_booking);
    if not found then raise exception 'Serviço indisponível.' using errcode = '22023'; end if;

    v_found := false;
    for v_cand in
      select p.id from public.professionals p
      where p.organization_id = p_organization_id and p.active = true and p.professional_type = 'professional'
        and (v_want is null or p.id = v_want)
        and (not exists (select 1 from public.service_professionals sp where sp.service_id = v_svc.id)
             or exists (select 1 from public.service_professionals sp where sp.service_id = v_svc.id and sp.professional_id = p.id))
        and (p_mode = 'sequence' or not (p.id = any (v_used)))
      -- em sequência, prefere quem pode começar logo (outra pessoa não precisa esperar a limpeza da anterior)
      order by (p.id is not distinct from v_prev_prof), p.display_name, p.id
    loop
      if p_mode = 'parallel' then
        v_start := p_starts_at;
      elsif v_cand = v_prev_prof then
        -- mesmo profissional em seguida: respeita a limpeza do anterior e o preparo do próximo
        v_start := v_cursor + make_interval(mins => v_prev_after + v_svc.buffer_before_minutes);
      else
        v_start := v_cursor;
      end if;
      v_end := v_start + make_interval(mins => v_svc.duration_minutes);
      v_local := v_start at time zone v_tz;
      v_ok := true;

      -- dentro do expediente do profissional (mesmo dia)
      if not exists (
        select 1 from public.availability a
        where a.organization_id = p_organization_id and a.professional_id = v_cand and a.active = true
          and a.weekday = extract(dow from v_local)::integer
          and v_local::time >= a.start_time
          and (v_end at time zone v_tz)::date = v_local::date
          and (v_end at time zone v_tz)::time <= a.end_time) then
        v_ok := false;
      end if;
      -- fora de folgas e bloqueios
      if v_ok and exists (
        select 1 from public.blocked_dates b
        where b.organization_id = p_organization_id and (b.professional_id is null or b.professional_id = v_cand)
          and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(v_start, v_end, '[)')) then
        v_ok := false;
      end if;
      -- profissional livre (agenda gravada + o que já foi planejado nesta visita)
      if v_ok then
        v_ranges := private.salon_professional_ranges(v_start, v_svc.duration_minutes, v_svc.buffer_before_minutes,
                      v_svc.buffer_after_minutes, v_svc.processing_offset_minutes, v_svc.processing_minutes);
        if exists (select 1 from private.occupancy_blocks b, unnest(v_ranges) r
                    where b.professional_id = v_cand and b.period && r)
           or exists (select 1 from unnest(v_plan_prof, v_plan_prange) x(prof, rg), unnest(v_ranges) r
                       where x.prof = v_cand and x.rg && r) then
          v_ok := false;
        end if;
      end if;
      -- recursos necessários (um de cada tipo exigido pelo serviço)
      v_res_ids := '{}';
      if v_ok then
        v_rrange := private.salon_resource_range(v_start, v_svc.duration_minutes, v_svc.buffer_before_minutes, v_svc.buffer_after_minutes);
        for v_kind in select sr.resource_kind from public.service_resources sr where sr.service_id = v_svc.id order by 1 loop
          select r.id into v_res from public.resources r
          where r.organization_id = p_organization_id and r.kind = v_kind and r.active = true
            and not (r.id = any (v_res_ids))
            and not exists (select 1 from private.occupancy_blocks b where b.resource_id = r.id and b.period && v_rrange)
            and not exists (select 1 from unnest(v_plan_res, v_plan_rrange) x(res, rg) where x.res = r.id and x.rg && v_rrange)
          order by r.sort_order, r.name, r.id
          limit 1;
          if v_res is null then v_ok := false; exit; end if;
          v_res_ids := v_res_ids || v_res;
          v_res := null;
        end loop;
      end if;

      if v_ok then
        v_found := true;
        v_plan_prof := v_plan_prof || array_fill(v_cand, array[cardinality(v_ranges)]);
        v_plan_prange := v_plan_prange || v_ranges;
        if cardinality(v_res_ids) > 0 then
          v_plan_res := v_plan_res || v_res_ids;
          v_plan_rrange := v_plan_rrange || array_fill(v_rrange, array[cardinality(v_res_ids)]);
        end if;
        v_out := v_out || jsonb_build_object(
          'sequence_index', i, 'service_id', v_svc.id, 'service_name', v_svc.name, 'professional_id', v_cand,
          'starts_at', v_start, 'ends_at', v_end, 'duration_minutes', v_svc.duration_minutes,
          'buffer_before_minutes', v_svc.buffer_before_minutes, 'buffer_after_minutes', v_svc.buffer_after_minutes,
          'processing_offset_minutes', v_svc.processing_offset_minutes, 'processing_minutes', v_svc.processing_minutes,
          'price', v_svc.price, 'resource_ids', to_jsonb(v_res_ids));
        exit;
      end if;
    end loop;

    if not v_found then return null; end if;
    v_used := v_used || v_cand;
    v_prev_prof := v_cand;
    v_prev_after := v_svc.buffer_after_minutes;
    if p_mode = 'sequence' then v_cursor := v_end; end if;
  end loop;
  return v_out;
end;
$$;

-- Grava a visita planejada. Chamada só pelas funções públicas abaixo (já autorizadas e com trava).
create or replace function private.salon_write_visit(
  p_organization_id uuid, p_client_id uuid, p_plan jsonb, p_mode text, p_source text, p_status text, p_notes text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_visit uuid; v_appt uuid; v_item jsonb; v_res text; v_address text;
begin
  select coalesce(nullif(trim(o.address), ''), 'No salão') into v_address from public.organizations o where o.id = p_organization_id;
  insert into public.visits (organization_id, client_id, status, mode, source, starts_at, ends_at, total_price, notes, created_by)
  select p_organization_id, p_client_id, p_status, p_mode, p_source,
         min((x ->> 'starts_at')::timestamptz), max((x ->> 'ends_at')::timestamptz),
         coalesce(sum((x ->> 'price')::numeric), 0), nullif(trim(coalesce(p_notes, '')), ''), auth.uid()
  from jsonb_array_elements(p_plan) x
  returning id into v_visit;
  for v_item in select * from jsonb_array_elements(p_plan) loop
    insert into public.appointments (organization_id, professional_id, client_id, service_id, starts_at, duration_minutes,
      status, address, notes, visit_id, sequence_index, buffer_before_minutes, buffer_after_minutes,
      processing_offset_minutes, processing_minutes, price)
    values (p_organization_id, (v_item ->> 'professional_id')::uuid, p_client_id, (v_item ->> 'service_id')::uuid,
      (v_item ->> 'starts_at')::timestamptz, (v_item ->> 'duration_minutes')::integer, p_status, v_address,
      nullif(trim(coalesce(p_notes, '')), ''), v_visit, (v_item ->> 'sequence_index')::smallint,
      (v_item ->> 'buffer_before_minutes')::integer, (v_item ->> 'buffer_after_minutes')::integer,
      (v_item ->> 'processing_offset_minutes')::integer, (v_item ->> 'processing_minutes')::integer,
      (v_item ->> 'price')::numeric)
    returning id into v_appt;
    for v_res in select * from jsonb_array_elements_text(v_item -> 'resource_ids') loop
      insert into public.appointment_resources (appointment_id, organization_id, resource_id)
      values (v_appt, p_organization_id, v_res::uuid);
    end loop;
  end loop;
  return v_visit;
exception when exclusion_violation then
  raise exception 'Esse horário acabou de ser ocupado. Escolha outro.' using errcode = '23P01';
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Cadastro do salão (uma conta pode ser dona de 1 salão; não interfere no cadastro de barbearia)
-- ---------------------------------------------------------------------------------------------
create or replace function public.register_salon_v1(
  p_name text, p_city text, p_region text, p_display_name text, p_owner_attends boolean default true)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid(); v_email text;
  v_name text := trim(coalesce(p_name, ''));
  v_city text := nullif(trim(coalesce(p_city, '')), '');
  v_region text := nullif(trim(coalesce(p_region, '')), '');
  v_display text := trim(coalesce(p_display_name, ''));
  v_base text; v_slug text; v_org uuid; v_n integer := 1;
begin
  if v_uid is null then raise exception 'É necessário entrar na sua conta.'; end if;
  select lower(u.email) into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'Confirme seu e-mail antes de cadastrar o salão.'; end if;
  if length(v_name) < 3 or length(v_name) > 80 then raise exception 'Informe o nome do salão (3 a 80 letras).'; end if;
  if v_city is null or length(v_city) > 80 then raise exception 'Informe a cidade.'; end if;
  if length(coalesce(v_region, '')) > 80 then raise exception 'Bairro ou região muito longo.'; end if;
  if length(v_display) < 2 or length(v_display) > 120 then raise exception 'Informe seu nome como profissional.'; end if;
  if exists (select 1 from public.organization_members m join public.organizations o on o.id = m.organization_id
             where m.user_id = v_uid and m.role = 'owner' and m.status in ('active', 'suspended') and o.segment = 'salon') then
    raise exception 'Esta conta já tem um salão cadastrado.';
  end if;
  v_base := trim(both '-' from regexp_replace(lower(translate(v_name,
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn')), '[^a-z0-9]+', '-', 'g'));
  if length(v_base) < 3 then v_base := 'salao'; end if;
  v_base := trim(both '-' from left(v_base, 46));
  v_slug := v_base;
  while exists (select 1 from public.organizations o where o.slug = v_slug) or private.slug_is_reserved(v_slug) loop
    v_n := v_n + 1;
    v_slug := v_base || '-' || v_n;
  end loop;
  insert into public.organizations (name, slug, organization_type, account_kind, owner_email, status, city, region,
                                    listed, created_by, segment, owner_attends)
  values (v_name, v_slug, 'barbershop', 'owner_team', v_email, 'active', v_city, v_region,
          false, v_uid, 'salon', coalesce(p_owner_attends, true))
  returning id into v_org;
  insert into public.organization_members (organization_id, user_id, role, status, joined_at)
  values (v_org, v_uid, 'owner', 'active', now());
  insert into public.professionals (organization_id, user_id, display_name, professional_type, active)
  values (v_org, v_uid, v_display, 'professional', coalesce(p_owner_attends, true));
  -- salão não tem deslocamento; resto no padrão (aprovação manual ligada)
  insert into public.app_settings (organization_id, travel_minutes) values (v_org, 0);
  return jsonb_build_object('id', v_org, 'slug', v_slug, 'segment', 'salon');
end;
$$;

-- Minhas organizações em todos os produtos (o app do Barber continua usando v1/v2, que só mostram barbearias)
create or replace function public.get_my_organizations_v3()
returns table(organization_id uuid, name text, slug text, segment text, account_kind text, owner_attends boolean,
              role text, professional_id uuid, approval_status text, listed boolean, status text, permissions jsonb)
language sql stable security definer set search_path = ''
as $$
  select o.id, o.name, o.slug, o.segment, o.account_kind, o.owner_attends, m.role,
         (select p.id from public.professionals p where p.organization_id = o.id and p.user_id = m.user_id limit 1),
         o.approval_status, o.listed, o.status,
         case when o.segment = 'salon' and m.role = 'professional' then
           private.salon_default_permissions()
           || (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(m.permissions) e(k, v)
                where private.salon_default_permissions() ? k and jsonb_typeof(v) = 'boolean')
         else private.my_permissions(o.id) end
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = auth.uid() and m.status = 'active'
  order by o.segment, (m.role = 'owner') desc, o.name;
$$;

-- ---------------------------------------------------------------------------------------------
-- Vitrine pública do Salon
-- ---------------------------------------------------------------------------------------------
create or replace function public.search_salons_v1(p_query text default '')
returns table(name text, slug text, city text, region text)
language sql stable security definer set search_path = ''
as $$
  select o.name, o.slug, o.city, o.region
  from public.organizations o
  where o.segment = 'salon' and o.status = 'active' and o.approval_status = 'approved' and o.listed
    and private.org_access_active(o.id)
    and (coalesce(trim(p_query), '') = '' or o.name ilike '%' || trim(p_query) || '%'
         or o.city ilike '%' || trim(p_query) || '%' or o.region ilike '%' || trim(p_query) || '%')
  order by o.name
  limit 50;
$$;

create or replace function public.get_salon_catalog_v1(p_organization_slug text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'organization', jsonb_build_object('name', o.name, 'slug', o.slug, 'city', o.city, 'region', o.region,
                                       'address', o.address, 'phone', o.phone),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.sort_order, c.name)
                             from public.service_categories c where c.organization_id = o.id and c.active), '[]'::jsonb),
    'services', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'description', s.description, 'category_id', s.category_id,
        'price', s.price, 'duration_minutes', s.duration_minutes,
        'professional_ids', (select coalesce(jsonb_agg(sp.professional_id), '[]'::jsonb)
                               from public.service_professionals sp where sp.service_id = s.id))
        order by s.sort_order, s.name)
      from public.services s where s.organization_id = o.id and s.active and s.online_booking), '[]'::jsonb),
    'professionals', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'display_name', p.display_name,
        'specialties', to_jsonb(p.specialties)) order by p.display_name)
      from public.professionals p where p.organization_id = o.id and p.active and p.professional_type = 'professional'), '[]'::jsonb))
  from public.organizations o
  where o.slug = lower(trim(p_organization_slug)) and o.segment = 'salon' and o.status = 'active'
    and private.is_org_bookable(o.id)
  limit 1;
$$;

create or replace function public.get_salon_available_slots_v1(
  p_organization_slug text, p_date date, p_items jsonb, p_mode text default 'sequence')
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_org uuid; v_tz text; v_step integer; v_days integer; v_notice integer;
  v_today date; v_local timestamp; v_start timestamptz; v_plan jsonb; v_slots jsonb := '[]'::jsonb;
  v_from time; v_to time;
begin
  if p_organization_slug is null or p_date is null then
    raise exception 'Informe o salão e a data.' using errcode = '22023';
  end if;
  perform private.salon_check_items(p_items, p_mode);
  select o.id into v_org from public.organizations o
   where o.slug = lower(trim(p_organization_slug)) and o.segment = 'salon' and o.status = 'active'
     and private.is_org_bookable(o.id);
  if v_org is null then return jsonb_build_object('date', p_date, 'slots', '[]'::jsonb); end if;
  select coalesce(s.timezone, 'America/Sao_Paulo'), coalesce(s.slot_interval_minutes, 15),
         coalesce(s.max_advance_days, 90), coalesce(s.min_booking_notice_minutes, 0)
    into v_tz, v_step, v_days, v_notice
  from public.app_settings s where s.organization_id = v_org;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo'); v_step := coalesce(v_step, 15);
  v_days := coalesce(v_days, 90); v_notice := coalesce(v_notice, 0);
  v_today := (now() at time zone v_tz)::date;
  if p_date < v_today or p_date > v_today + v_days then
    raise exception 'Escolha uma data de hoje até % dias à frente.', v_days using errcode = '22023';
  end if;
  select min(a.start_time), max(a.end_time) into v_from, v_to
  from public.availability a
  where a.organization_id = v_org and a.active and a.weekday = extract(dow from p_date)::integer and a.end_time > a.start_time;
  if v_from is null then return jsonb_build_object('date', p_date, 'timezone', v_tz, 'slots', '[]'::jsonb); end if;
  for v_local in select gs from generate_series(p_date + v_from, p_date + v_to, make_interval(mins => v_step)) gs loop
    v_start := v_local at time zone v_tz;
    continue when v_start <= now() + make_interval(mins => v_notice);
    v_plan := private.salon_plan(v_org, v_start, p_items, p_mode, true);
    if v_plan is not null then
      v_slots := v_slots || jsonb_build_object(
        'starts_at', v_start, 'local_time', to_char(v_local, 'HH24:MI'),
        'ends_at', (select max((x ->> 'ends_at')::timestamptz) from jsonb_array_elements(v_plan) x),
        'items', (select jsonb_agg(jsonb_build_object('service_id', x -> 'service_id', 'professional_id', x -> 'professional_id',
                                                      'starts_at', x -> 'starts_at', 'ends_at', x -> 'ends_at'))
                    from jsonb_array_elements(v_plan) x));
    end if;
  end loop;
  return jsonb_build_object('date', p_date, 'timezone', v_tz, 'mode', p_mode, 'slots', v_slots);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Pedido online do cliente (respeita "aprovação manual" do salão e chave de idempotência)
-- ---------------------------------------------------------------------------------------------
create or replace function public.submit_salon_visit_v1(
  p_organization_slug text, p_starts_at timestamptz, p_items jsonb, p_mode text,
  p_name text, p_phone text, p_idempotency_key uuid, p_notes text default null)
returns table(visit_id uuid, visit_status text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid(); v_org uuid; v_fp text; v_prev record; v_days integer; v_notice integer;
  v_approval boolean; v_status text; v_plan jsonb; v_client uuid; v_email text; v_visit uuid; v_first uuid;
begin
  if v_uid is null then raise exception 'Entre na sua conta para agendar.'; end if;
  if p_idempotency_key is null then raise exception 'Chave de segurança da solicitação não informada. Tente novamente.'; end if;
  if length(trim(coalesce(p_name, ''))) not between 2 and 120 then raise exception 'Informe seu nome.'; end if;
  if length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) not between 10 and 13 then raise exception 'Informe um telefone válido.'; end if;
  if p_notes is not null and length(p_notes) > 500 then raise exception 'Observação muito longa.'; end if;
  perform private.salon_check_items(p_items, p_mode);
  select o.id into v_org from public.organizations o
   where o.slug = lower(trim(coalesce(p_organization_slug, ''))) and o.segment = 'salon' and o.status = 'active'
     and private.is_org_bookable(o.id);
  if v_org is null then raise exception 'Salão indisponível.'; end if;

  v_fp := md5(jsonb_build_array(p_organization_slug, p_starts_at, p_items, p_mode, p_name, p_phone, p_notes)::text);
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || v_org::text || ':' || p_idempotency_key::text, 0));
  select b.request_fingerprint, a.visit_id as vid into v_prev
  from private.booking_idempotency b join public.appointments a on a.id = b.appointment_id
  where b.user_id = v_uid and b.organization_id = v_org and b.idempotency_key = p_idempotency_key;
  if found then
    if v_prev.request_fingerprint <> v_fp then raise exception 'Esta chave já foi utilizada em outra solicitação. Gere uma nova chave.'; end if;
    return query select v.id, v.status from public.visits v where v.id = v_prev.vid;
    return;
  end if;

  select coalesce(s.max_advance_days, 90), coalesce(s.min_booking_notice_minutes, 0), coalesce(s.approval_required, true)
    into v_days, v_notice, v_approval from public.app_settings s where s.organization_id = v_org;
  v_days := coalesce(v_days, 90); v_notice := coalesce(v_notice, 0); v_approval := coalesce(v_approval, true);
  if p_starts_at is null or p_starts_at <= now() + make_interval(mins => v_notice) then
    raise exception 'Escolha um horário futuro, respeitando a antecedência do salão.';
  end if;
  if p_starts_at > now() + make_interval(days => v_days + 1) then raise exception 'Data além do limite de agendamento do salão.'; end if;

  -- uma visita por vez por salão: o encaixe com vários profissionais e recursos é decidido sem corrida
  perform pg_advisory_xact_lock(hashtextextended('salon:' || v_org::text, 0));
  v_plan := private.salon_plan(v_org, p_starts_at, p_items, p_mode, true);
  if v_plan is null then raise exception 'Esse horário não está mais disponível. Escolha outro.' using errcode = '23P01'; end if;

  select c.id into v_client from public.clients c where c.organization_id = v_org and c.auth_user_id = v_uid
   order by c.created_at limit 1;
  if v_client is null then
    select lower(u.email) into v_email from auth.users u where u.id = v_uid;
    insert into public.clients (organization_id, auth_user_id, name, phone, email)
    values (v_org, v_uid, trim(p_name), regexp_replace(p_phone, '\D', '', 'g'), v_email)
    returning id into v_client;
  end if;

  v_status := case when v_approval then 'pending' else 'approved' end;
  v_visit := private.salon_write_visit(v_org, v_client, v_plan, p_mode, 'online', v_status, p_notes);
  select a.id into v_first from public.appointments a where a.visit_id = v_visit order by a.sequence_index limit 1;
  insert into private.booking_idempotency (user_id, organization_id, idempotency_key, request_fingerprint, appointment_id)
  values (v_uid, v_org, p_idempotency_key, v_fp, v_first);
  return query select v_visit, v_status;
end;
$$;

create or replace function public.get_my_salon_visits_v1()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'visit_id', v.id, 'status', v.status, 'mode', v.mode, 'starts_at', v.starts_at, 'ends_at', v.ends_at,
    'total_price', v.total_price, 'salon', jsonb_build_object('name', o.name, 'slug', o.slug),
    'items', (select jsonb_agg(jsonb_build_object('service', s.name, 'professional', p.display_name,
                     'starts_at', a.starts_at, 'duration_minutes', a.duration_minutes, 'status', a.status)
                     order by a.sequence_index)
              from public.appointments a
              join public.services s on s.id = a.service_id
              join public.professionals p on p.id = a.professional_id
              where a.visit_id = v.id))
    order by v.starts_at desc), '[]'::jsonb)
  from public.visits v
  join public.clients c on c.id = v.client_id and c.organization_id = v.organization_id
  join public.organizations o on o.id = v.organization_id
  where c.auth_user_id = auth.uid() and auth.uid() is not null;
$$;

-- ---------------------------------------------------------------------------------------------
-- Painel do salão: clientes e agendamento manual
-- ---------------------------------------------------------------------------------------------
create or replace function public.create_salon_client_v1(
  p_organization_id uuid, p_name text, p_phone text, p_email text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_prof uuid; v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); v_id uuid; v_existing boolean := false;
begin
  if not exists (select 1 from public.organizations o where o.id = p_organization_id and o.segment = 'salon' and o.status = 'active') then
    raise exception 'Salão indisponível.' using errcode = '42501';
  end if;
  if not private.is_org_manager(p_organization_id) then
    if not private.salon_member_can(p_organization_id, 'manage_own_clients') then
      raise exception 'Sem permissão para cadastrar clientes.' using errcode = '42501';
    end if;
    v_prof := private.my_professional_id(p_organization_id);
    if v_prof is null then raise exception 'Sem permissão para cadastrar clientes.' using errcode = '42501'; end if;
  end if;
  if length(trim(coalesce(p_name, ''))) not between 2 and 120 then raise exception 'Informe o nome do cliente.'; end if;
  if length(v_phone) not between 10 and 13 then raise exception 'Informe um telefone válido.'; end if;
  select c.id into v_id from public.clients c where c.organization_id = p_organization_id and c.phone = v_phone limit 1;
  if v_id is null then
    insert into public.clients (organization_id, name, phone, email, registered_by_professional_id)
    values (p_organization_id, trim(p_name), v_phone, nullif(lower(trim(coalesce(p_email, ''))), ''), v_prof)
    returning id into v_id;
  else
    v_existing := true;
  end if;
  return jsonb_build_object('id', v_id, 'existing', v_existing);
end;
$$;

create or replace function public.create_salon_manual_visit_v1(
  p_organization_id uuid, p_client_id uuid, p_starts_at timestamptz, p_items jsonb,
  p_mode text default 'sequence', p_notes text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_prof uuid; v_plan jsonb; v_visit uuid; v_item jsonb;
begin
  perform private.salon_check_items(p_items, p_mode);
  if p_starts_at is null then raise exception 'Informe o horário.'; end if;
  if not exists (select 1 from public.organizations o where o.id = p_organization_id and o.segment = 'salon' and o.status = 'active') then
    raise exception 'Salão indisponível.' using errcode = '42501';
  end if;
  if not private.is_org_manager(p_organization_id) then
    -- profissional: só na própria agenda, com permissão, e com cliente que é dele
    v_prof := private.my_professional_id(p_organization_id);
    if v_prof is null or not private.salon_member_can(p_organization_id, 'manage_own_appointments') then
      raise exception 'Sem permissão para agendar.' using errcode = '42501';
    end if;
    for v_item in select * from jsonb_array_elements(p_items) loop
      if nullif(v_item ->> 'professional_id', '')::uuid is distinct from v_prof then
        raise exception 'Você só pode agendar na sua própria agenda.' using errcode = '42501';
      end if;
    end loop;
    if not exists (select 1 from public.clients c where c.id = p_client_id and c.organization_id = p_organization_id
                    and (c.registered_by_professional_id = v_prof
                         or exists (select 1 from public.appointments a where a.client_id = c.id and a.professional_id = v_prof))) then
      raise exception 'Cliente não encontrado.' using errcode = '42501';
    end if;
  elsif not exists (select 1 from public.clients c where c.id = p_client_id and c.organization_id = p_organization_id) then
    raise exception 'Cliente não encontrado.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('salon:' || p_organization_id::text, 0));
  v_plan := private.salon_plan(p_organization_id, p_starts_at, p_items, p_mode, false);
  if v_plan is null then raise exception 'Esse horário não está disponível.' using errcode = '23P01'; end if;
  v_visit := private.salon_write_visit(p_organization_id, p_client_id, v_plan, p_mode, 'manual', 'approved', p_notes);
  return jsonb_build_object('visit_id', v_visit, 'status', 'approved', 'items', v_plan);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Equipe do salão: convite com papel 'professional' (o convite do Barber continua criando 'barber')
-- ---------------------------------------------------------------------------------------------
create or replace function public.create_salon_invite_v1(
  p_organization_id uuid, p_display_name text, p_email text default null, p_permissions jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_inv public.organization_invites; v_perm jsonb;
begin
  if not private.can_manage_org(p_organization_id) then raise exception 'Somente o gestor pode convidar profissionais.' using errcode = '42501'; end if;
  if not exists (select 1 from public.organizations o where o.id = p_organization_id and o.segment = 'salon') then
    raise exception 'Este convite é apenas para salões.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_display_name, ''))) < 2 then raise exception 'Informe o nome do profissional.'; end if;
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_perm
  from jsonb_each(case when jsonb_typeof(p_permissions) = 'object' then p_permissions else '{}'::jsonb end) e(k, v)
  where private.salon_default_permissions() ? k and jsonb_typeof(v) = 'boolean';
  insert into public.organization_invites (organization_id, display_name, email, role, permissions)
  values (p_organization_id, trim(p_display_name), nullif(lower(trim(coalesce(p_email, ''))), ''), 'professional', v_perm)
  returning * into v_inv;
  return jsonb_build_object('id', v_inv.id, 'token', v_inv.token, 'expires_at', v_inv.expires_at);
end;
$$;

-- Igual ao accept_invite_v1, mas usa o papel do convite ('barber' continua idêntico; 'professional' para salão).
create or replace function public.accept_invite_v2(p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid(); v_email text; v_inv public.organization_invites; v_name text; v_member uuid;
begin
  if v_uid is null then raise exception 'Entre na sua conta para aceitar o convite.'; end if;
  select lower(email) into v_email from auth.users where id = v_uid and email_confirmed_at is not null;
  if v_email is null then raise exception 'Confirme seu e-mail antes de aceitar o convite.'; end if;
  select * into v_inv from public.organization_invites where token = p_token for update;
  if v_inv.id is null or v_inv.revoked_at is not null or v_inv.expires_at <= now() then
    raise exception 'Convite inválido ou vencido. Peça um novo link ao gestor.'; end if;
  if v_inv.accepted_at is not null then raise exception 'Este convite já foi usado.'; end if;
  if v_inv.email is not null and v_inv.email <> v_email then raise exception 'Este convite foi feito para outro e-mail.'; end if;
  if exists (select 1 from public.organization_members m where m.organization_id = v_inv.organization_id
             and m.user_id = v_uid and m.status in ('active', 'suspended')) then
    raise exception 'Você já faz parte desta equipe.'; end if;
  insert into public.organization_members (organization_id, user_id, role, status, invited_by, invited_at, joined_at, permissions)
  values (v_inv.organization_id, v_uid, v_inv.role, 'active', v_inv.created_by, v_inv.created_at, now(), v_inv.permissions)
  returning id into v_member;
  select coalesce(nullif(trim(p.full_name), ''), v_inv.display_name) into v_name from public.profiles p where p.id = v_uid;
  insert into public.professionals (organization_id, user_id, display_name, professional_type, active, invitation_membership_id)
  values (v_inv.organization_id, v_uid, coalesce(v_name, v_inv.display_name), v_inv.role, true, v_member);
  update public.organization_invites set accepted_by = v_uid, accepted_at = now() where id = v_inv.id;
  return jsonb_build_object('organization_id', v_inv.organization_id, 'member_id', v_member, 'role', v_inv.role);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Permissões de execução
-- ---------------------------------------------------------------------------------------------
revoke execute on function private.salon_check_items(jsonb, text),
  private.salon_plan(uuid, timestamptz, jsonb, text, boolean),
  private.salon_write_visit(uuid, uuid, jsonb, text, text, text, text) from public, anon, authenticated;

revoke execute on function public.register_salon_v1(text, text, text, text, boolean),
  public.get_my_organizations_v3(), public.search_salons_v1(text), public.get_salon_catalog_v1(text),
  public.get_salon_available_slots_v1(text, date, jsonb, text),
  public.submit_salon_visit_v1(text, timestamptz, jsonb, text, text, text, uuid, text),
  public.get_my_salon_visits_v1(), public.create_salon_client_v1(uuid, text, text, text),
  public.create_salon_manual_visit_v1(uuid, uuid, timestamptz, jsonb, text, text),
  public.create_salon_invite_v1(uuid, text, text, jsonb), public.accept_invite_v2(text)
  from public, anon, authenticated;

grant execute on function public.search_salons_v1(text), public.get_salon_catalog_v1(text),
  public.get_salon_available_slots_v1(text, date, jsonb, text) to anon, authenticated;
grant execute on function public.register_salon_v1(text, text, text, text, boolean),
  public.get_my_organizations_v3(),
  public.submit_salon_visit_v1(text, timestamptz, jsonb, text, text, text, uuid, text),
  public.get_my_salon_visits_v1(), public.create_salon_client_v1(uuid, text, text, text),
  public.create_salon_manual_visit_v1(uuid, uuid, timestamptz, jsonb, text, text),
  public.create_salon_invite_v1(uuid, text, text, jsonb), public.accept_invite_v2(text) to authenticated;
