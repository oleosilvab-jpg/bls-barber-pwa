CREATE OR REPLACE FUNCTION public.create_manual_appointment_v1(p_organization_id uuid, p_professional_id uuid, p_client_id uuid, p_starts_at timestamp with time zone, p_service_ids uuid[], p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  select * into v_org from public.organizations where id = p_organization_id;
  select * into v_client from public.clients where id = p_client_id and organization_id = p_organization_id;
  if v_client.id is null then raise exception 'Cliente não encontrado nesta barbearia.'; end if;
  if not exists (select 1 from public.professionals where id = p_professional_id and organization_id = p_organization_id and active) then
    raise exception 'Profissional indisponível.';
  end if;
  select coalesce(s.travel_minutes, 30), coalesce(s.timezone, 'America/Sao_Paulo') into v_travel, v_tz
    from public.app_settings s where s.organization_id = p_organization_id limit 1;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo');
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
                  and tstzrange(a.starts_at, a.starts_at + make_interval(mins => a.duration_minutes), '[)')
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
end $function$
;
CREATE OR REPLACE FUNCTION public.get_booking_notice_v1(p_organization_slug text)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select s.min_booking_notice_minutes from public.app_settings s where s.organization_id = o.id limit 1), 0)
  from public.organizations o where o.slug = lower(trim(p_organization_slug)) and o.status = 'active';
$function$
;
CREATE OR REPLACE FUNCTION public.get_invite_v1(p_token text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'organization_name', o.name, 'organization_slug', o.slug, 'display_name', i.display_name,
    'email_required', i.email is not null,
    'valid', i.accepted_at is null and i.revoked_at is null and i.expires_at > now() and o.status = 'active')
  from public.organization_invites i
  join public.organizations o on o.id = i.organization_id
  where i.token = p_token;
$function$
;
CREATE OR REPLACE FUNCTION public.get_my_booking_history_v1(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(appointment_id uuid, organization_id uuid, organization_name text, professional_id uuid, professional_name text, service_id uuid, service_name text, starts_at timestamp with time zone, duration_minutes integer, booking_status text, address text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_limit integer;
  v_offset integer;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Entre na sua conta para consultar seu histórico.';
  END IF;

  v_limit := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset := greatest(coalesce(p_offset, 0), 0);

  RETURN QUERY
  SELECT
    a.id,
    a.organization_id,
    o.name,
    a.professional_id,
    p.display_name,
    a.service_id,
    s.name,
    a.starts_at,
    a.duration_minutes,
    a.status,
    a.address,
    a.created_at
  FROM public.clients c
  JOIN public.appointments a
    ON a.client_id = c.id
   AND a.organization_id = c.organization_id
  JOIN public.organizations o
    ON o.id = a.organization_id
  LEFT JOIN public.professionals p
    ON p.id = a.professional_id
   AND p.organization_id = a.organization_id
  LEFT JOIN public.services s
    ON s.id = a.service_id
   AND s.organization_id = a.organization_id
  WHERE c.auth_user_id = v_user_id
  ORDER BY a.starts_at DESC, a.created_at DESC, a.id DESC
  LIMIT v_limit
  OFFSET v_offset;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_my_organizations_v1()
 RETURNS TABLE(organization_id uuid, name text, slug text, organization_type text, role text, professional_id uuid, approval_status text, listed boolean, status text, barbers_manage_own_appointments boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.id, o.name, o.slug, o.organization_type, m.role,
         (select p.id from public.professionals p
           where p.organization_id = o.id and p.user_id = m.user_id limit 1),
         o.approval_status, o.listed, o.status,
         coalesce((select s.barbers_manage_own_appointments from public.app_settings s
                    where s.organization_id = o.id limit 1), true)
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = auth.uid() and m.status = 'active'
  order by (m.role = 'owner') desc, o.name;
$function$
;
CREATE OR REPLACE FUNCTION public.get_my_organizations_v2()
 RETURNS TABLE(organization_id uuid, name text, slug text, organization_type text, account_kind text, owner_attends boolean, role text, professional_id uuid, approval_status text, listed boolean, status text, barbers_manage_own_appointments boolean, permissions jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.id, o.name, o.slug, o.organization_type, o.account_kind, o.owner_attends, m.role,
         (select p.id from public.professionals p
           where p.organization_id = o.id and p.user_id = m.user_id limit 1),
         o.approval_status, o.listed, o.status,
         coalesce((select s.barbers_manage_own_appointments from public.app_settings s
                    where s.organization_id = o.id limit 1), true),
         private.my_permissions(o.id)
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = auth.uid() and m.status = 'active'
  order by (m.role = 'owner') desc, o.name;
$function$
;
CREATE OR REPLACE FUNCTION public.get_my_price_v1(p_organization_id uuid)
 RETURNS TABLE(tier_code text, tier_name text, price_cents integer, team_size integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_org_manager(p_organization_id) then raise exception 'Somente o gestor vê a mensalidade.'; end if;
  return query select * from private.org_price(p_organization_id);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.get_my_subscription_v1(p_organization_id uuid)
 RETURNS TABLE(plan_code text, plan_name text, status text, current_period_end timestamp with time zone, access_active boolean, days_left integer, pending_request boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.plan_code, p.name, s.status, s.current_period_end,
         private.org_access_active(s.organization_id),
         case when s.current_period_end is null then null
              else greatest(0, ceil(extract(epoch from (s.current_period_end - now())) / 86400))::int end,
         exists (select 1 from public.organization_access_requests r
                 where r.organization_id = s.organization_id and r.status = 'open')
  from public.organization_subscriptions s
  join public.plans p on p.code = s.plan_code
  where s.organization_id = p_organization_id
    and private.is_org_member(p_organization_id);
$function$
;
CREATE OR REPLACE FUNCTION public.get_public_available_slots(p_organization_slug text, p_professional_id uuid, p_service_id uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org_id uuid;
  v_duration integer;
  v_timezone text;
  v_travel integer;
  v_slots jsonb;
begin
  if p_organization_slug is null or length(trim(p_organization_slug)) not between 1 and 120
     or p_professional_id is null or p_service_id is null or p_date is null then
    raise exception 'Informe barbearia, profissional, serviço e data.' using errcode = '22023';
  end if;
  select o.id into v_org_id
  from public.organizations o
  where o.slug = lower(trim(p_organization_slug)) and o.status = 'active'
    and private.is_org_bookable(o.id)
  limit 1;
  if v_org_id is null then
    return jsonb_build_object('date', p_date, 'slots', '[]'::jsonb);
  end if;
  if not exists (
    select 1 from public.professionals p
    where p.id = p_professional_id and p.organization_id = v_org_id and p.active = true
  ) then
    return jsonb_build_object('date', p_date, 'slots', '[]'::jsonb);
  end if;
  select s.duration_minutes into v_duration
  from public.services s
  where s.id = p_service_id and s.organization_id = v_org_id and s.active = true;
  if v_duration is null or v_duration <= 0 then
    return jsonb_build_object('date', p_date, 'slots', '[]'::jsonb);
  end if;
  select coalesce(cfg.timezone, 'America/Sao_Paulo'), coalesce(cfg.travel_minutes, 30)
    into v_timezone, v_travel
  from public.app_settings cfg
  where cfg.organization_id = v_org_id
  limit 1;
  v_timezone := coalesce(v_timezone, 'America/Sao_Paulo');
  v_travel := coalesce(v_travel, 30);
  if p_date < (now() at time zone v_timezone)::date
     or p_date > (now() at time zone v_timezone)::date + 90 then
    raise exception 'A consulta permite datas de hoje até os próximos 90 dias.' using errcode = '22023';
  end if;
  with candidate_slots as (
    select distinct gs.local_start,
           gs.local_start at time zone v_timezone as starts_at,
           (gs.local_start at time zone v_timezone) + make_interval(mins => v_duration) as ends_at
    from public.availability a
    cross join lateral generate_series(
      (p_date + a.start_time),
      (p_date + a.end_time) - make_interval(mins => v_duration),
      interval '15 minutes'
    ) as gs(local_start)
    where a.organization_id = v_org_id
      and a.professional_id = p_professional_id
      and a.weekday = extract(dow from p_date)::integer
      and a.active = true
      and a.end_time > a.start_time
  ), eligible_slots as (
    select c.*
    from candidate_slots c
    where c.starts_at > now()
      and not exists (
        select 1 from public.appointments ap
        where ap.organization_id = v_org_id
          and ap.professional_id = p_professional_id
          and ap.status in ('pending','approved')
          and tstzrange(ap.starts_at - make_interval(mins => v_travel),
                        ap.starts_at + make_interval(mins => ap.duration_minutes + v_travel), '[)')
              && tstzrange(c.starts_at - make_interval(mins => v_travel),
                           c.ends_at + make_interval(mins => v_travel), '[)')
      )
      and not exists (
        select 1 from public.blocked_dates b
        where b.organization_id = v_org_id
          and (b.professional_id is null or b.professional_id = p_professional_id)
          and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(c.starts_at, c.ends_at, '[)')
      )
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('starts_at', e.starts_at, 'ends_at', e.ends_at,
                       'local_time', to_char(e.local_start, 'HH24:MI'))
    order by e.starts_at
  ), '[]'::jsonb)
  into v_slots
  from eligible_slots e;
  return jsonb_build_object('date', p_date, 'timezone', v_timezone,
    'duration_minutes', v_duration, 'travel_buffer_minutes', v_travel, 'slots', v_slots);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.get_public_booking_catalog(p_organization_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'organization', jsonb_build_object(
      'name', o.name,
      'slug', o.slug,
      'organization_type', o.organization_type
    ),
    'professionals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'display_name', p.display_name, 'professional_type', p.professional_type
      ) order by p.display_name)
      from public.professionals p
      where p.organization_id = o.id and p.active = true
    ), '[]'::jsonb),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'price', s.price, 'duration_minutes', s.duration_minutes
      ) order by s.name)
      from public.services s
      where s.organization_id = o.id and s.active = true
    ), '[]'::jsonb),
    'branding', (
      select jsonb_build_object(
        'display_name', b.display_name,
        'logo_path', b.logo_path,
        'primary_color', b.primary_color,
        'secondary_color', b.secondary_color,
        'hide_bls_branding', private.org_has_feature(o.id, 'hide_bls_branding')
      )
      from public.organization_branding b
      where b.organization_id = o.id and private.org_has_feature(o.id, 'custom_branding')
    )
  )
  from public.organizations o
  where o.slug = lower(trim(p_organization_slug))
    and o.status = 'active'
    and private.is_org_bookable(o.id)
  limit 1;
$function$
;
CREATE OR REPLACE FUNCTION public.get_public_org_status_v1(p_organization_slug text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('name', o.name, 'available', private.org_access_active(o.id))
  from public.organizations o
  where o.slug = lower(trim(p_organization_slug)) and o.status = 'active' and o.approval_status = 'approved';
$function$
;
CREATE OR REPLACE FUNCTION public.is_slug_available(p_slug text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(p_slug, '') ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     and length(p_slug) between 3 and 50
     and not private.slug_is_reserved(p_slug)
     and not exists (select 1 from public.organizations o where o.slug = p_slug);
$function$
;
CREATE OR REPLACE FUNCTION public.list_team_v1(p_organization_id uuid)
 RETURNS TABLE(kind text, id uuid, user_id uuid, role text, status text, display_name text, email text, phone text, professional_id uuid, permissions jsonb, created_at timestamp with time zone, expires_at timestamp with time zone, token text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.can_manage_org(p_organization_id) then raise exception 'Somente o gestor vê a equipe.'; end if;
  return query
    select 'member'::text, m.id, m.user_id, m.role, m.status,
           coalesce(pr.display_name, p.full_name), coalesce(u.email::text, m.invite_email), p.phone, pr.id,
           case when m.role in ('owner', 'admin') then null
                else private.default_barber_permissions() || m.permissions end,
           coalesce(m.joined_at, m.created_at), null::timestamptz, null::text
    from public.organization_members m
    left join auth.users u on u.id = m.user_id
    left join public.profiles p on p.id = m.user_id
    left join lateral (select x.id, x.display_name from public.professionals x
                       where x.organization_id = m.organization_id
                         and (x.user_id = m.user_id or x.invitation_membership_id = m.id)
                       order by x.active desc limit 1) pr on true
    where m.organization_id = p_organization_id and m.status <> 'removed'
    union all
    select 'invite', i.id, null, i.role, 'invited', i.display_name, i.email, null, null,
           private.default_barber_permissions() || i.permissions, i.created_at, i.expires_at, i.token
    from public.organization_invites i
    where i.organization_id = p_organization_id and i.accepted_at is null and i.revoked_at is null and i.expires_at > now();
end;
$function$
;
CREATE OR REPLACE FUNCTION public.register_organization_v1(p_name text, p_organization_type text, p_city text, p_region text, p_display_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_name text := trim(coalesce(p_name, ''));
  v_type text := coalesce(p_organization_type, '');
  v_city text := nullif(trim(coalesce(p_city, '')), '');
  v_region text := nullif(trim(coalesce(p_region, '')), '');
  v_display text := trim(coalesce(p_display_name, ''));
  v_base text; v_slug text; v_org uuid; v_n int := 1;
begin
  if v_uid is null then raise exception 'É necessário entrar na sua conta.'; end if;
  select lower(u.email) into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then raise exception 'Confirme seu e-mail antes de cadastrar a barbearia.'; end if;
  if length(v_name) < 3 or length(v_name) > 80 then raise exception 'Informe o nome da barbearia (3 a 80 letras).'; end if;
  if v_type not in ('solo', 'barbershop') then raise exception 'Escolha o tipo de atendimento.'; end if;
  if v_city is null or length(v_city) > 80 then raise exception 'Informe a cidade.'; end if;
  if length(coalesce(v_region, '')) > 80 then raise exception 'Bairro ou região muito longo.'; end if;
  if length(v_display) < 2 or length(v_display) > 120 then raise exception 'Informe seu nome como profissional.'; end if;
  if exists (select 1 from public.organization_members m
             where m.user_id = v_uid and m.role = 'owner' and m.status in ('active', 'suspended')) then
    raise exception 'Esta conta já tem uma barbearia cadastrada.';
  end if;
  v_base := trim(both '-' from regexp_replace(lower(translate(v_name,
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn')), '[^a-z0-9]+', '-', 'g'));
  if length(v_base) < 3 then v_base := 'barbearia'; end if;
  v_base := trim(both '-' from left(v_base, 46));
  v_slug := v_base;
  while exists (select 1 from public.organizations o where o.slug = v_slug)
        or private.slug_is_reserved(v_slug) loop
    v_n := v_n + 1;
    v_slug := v_base || '-' || v_n;
  end loop;
  insert into public.organizations (name, slug, organization_type, owner_email, status, city, region, listed, created_by)
  values (v_name, v_slug, v_type, v_email, 'active', v_city, v_region, false, v_uid)
  returning id into v_org;
  insert into public.organization_members (organization_id, user_id, role, status, joined_at)
  values (v_org, v_uid, 'owner', 'active', now());
  insert into public.professionals (organization_id, user_id, display_name, professional_type, active)
  values (v_org, v_uid, v_display, 'barber', true);
  insert into public.app_settings (organization_id) values (v_org);
  return jsonb_build_object('id', v_org, 'slug', v_slug);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.register_organization_v2(p_name text, p_account_kind text, p_city text, p_region text, p_display_name text, p_owner_attends boolean DEFAULT true, p_areas jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_j jsonb; v_org uuid; v_area jsonb;
begin
  if p_account_kind not in ('owner_barber', 'owner_team', 'exclusive') then raise exception 'Escolha o tipo de conta.'; end if;
  v_j := public.register_organization_v1(p_name, case when p_account_kind = 'exclusive' then 'solo' else 'barbershop' end,
                                         p_city, p_region, p_display_name);
  v_org := (v_j ->> 'id')::uuid;
  update public.organizations
     set account_kind = p_account_kind,
         owner_attends = case when p_account_kind = 'owner_team' then coalesce(p_owner_attends, true) else true end
   where id = v_org;
  if p_account_kind = 'owner_team' and not coalesce(p_owner_attends, true) then
    update public.professionals set active = false where organization_id = v_org and user_id = auth.uid();
  end if;
  if p_account_kind = 'exclusive' then
    insert into public.organization_service_areas (organization_id, city, region)
    values (v_org, trim(p_city), nullif(trim(coalesce(p_region, '')), ''))
    on conflict do nothing;
    for v_area in select * from jsonb_array_elements(coalesce(p_areas, '[]'::jsonb)) loop
      if length(trim(coalesce(v_area ->> 'city', ''))) >= 2 then
        insert into public.organization_service_areas (organization_id, city, region)
        values (v_org, trim(v_area ->> 'city'), nullif(trim(coalesce(v_area ->> 'region', '')), ''))
        on conflict do nothing;
      end if;
    end loop;
  end if;
  return v_j || jsonb_build_object('account_kind', p_account_kind);
end;
$function$
;
