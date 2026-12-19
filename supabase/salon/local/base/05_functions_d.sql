CREATE OR REPLACE FUNCTION public.request_access_renewal_v1(p_organization_id uuid, p_message text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_org_manager(p_organization_id) then
    raise exception 'Só o dono ou o administrador pode pedir a renovação.';
  end if;
  insert into public.organization_access_requests (organization_id, requested_by, message)
  values (p_organization_id, auth.uid(), nullif(left(trim(coalesce(p_message, '')), 500), ''))
  on conflict (organization_id) where status = 'open'
  do update set message = excluded.message, requested_by = excluded.requested_by, created_at = now();
end;
$function$
;
CREATE OR REPLACE FUNCTION public.resolve_organization_host_v1(p_hostname text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.slug
  from public.organization_domains d
  join public.organizations o on o.id = d.organization_id
  where d.hostname = lower(trim(p_hostname))
    and d.verified_at is not null
    and o.status = 'active'
    and private.is_bls_public_org(o.id)
    and (d.kind = 'subdomain' or private.org_has_feature(o.id, 'custom_domain'))
  limit 1;
$function$
;
CREATE OR REPLACE FUNCTION public.revoke_invite_v1(p_invite_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_org uuid;
begin
  select organization_id into v_org from public.organization_invites where id = p_invite_id;
  if v_org is null or not private.can_manage_org(v_org) then raise exception 'Convite não encontrado.'; end if;
  update public.organization_invites set revoked_at = now() where id = p_invite_id and accepted_at is null;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.search_public_organizations(p_query text DEFAULT ''::text)
 RETURNS TABLE(name text, slug text, organization_type text, city text, region text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.name, o.slug, o.organization_type, o.city, o.region
  from public.organizations o
  where o.status = 'active'
    and o.approval_status = 'approved'
    and o.listed
    and (coalesce(trim(p_query), '') = ''
         or o.name ilike '%' || trim(p_query) || '%'
         or o.city ilike '%' || trim(p_query) || '%'
         or o.region ilike '%' || trim(p_query) || '%')
  order by o.name
  limit 30;
$function$
;
CREATE OR REPLACE FUNCTION public.search_public_organizations_v2(p_query text DEFAULT ''::text, p_kind text DEFAULT 'all'::text)
 RETURNS TABLE(name text, slug text, organization_type text, account_kind text, city text, region text, areas text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select o.name, o.slug, o.organization_type, o.account_kind, o.city, o.region,
         (select array_agg(a.city || coalesce(' · ' || a.region, '') order by a.city, a.region)
            from public.organization_service_areas a where a.organization_id = o.id)
  from public.organizations o
  where o.status = 'active' and o.approval_status = 'approved' and o.listed
    and private.org_access_active(o.id)
    and (coalesce(p_kind, 'all') = 'all'
         or (p_kind = 'home' and o.account_kind = 'exclusive')
         or (p_kind = 'fixed' and o.account_kind <> 'exclusive'))
    and (coalesce(trim(p_query), '') = ''
         or o.name ilike '%' || trim(p_query) || '%'
         or o.city ilike '%' || trim(p_query) || '%'
         or o.region ilike '%' || trim(p_query) || '%'
         or exists (select 1 from public.organization_service_areas a
                     where a.organization_id = o.id
                       and (a.city ilike '%' || trim(p_query) || '%' or a.region ilike '%' || trim(p_query) || '%')))
  order by o.name
  limit 50;
$function$
;
CREATE OR REPLACE FUNCTION public.set_account_kind_v1(p_organization_id uuid, p_account_kind text, p_owner_attends boolean DEFAULT NULL::boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_current text;
begin
  if not private.can_manage_org(p_organization_id) then raise exception 'Somente o gestor pode mudar o tipo da conta.'; end if;
  select o.account_kind into v_current from public.organizations o where o.id = p_organization_id;
  if p_account_kind is distinct from v_current and not private.is_bls_admin() then
    raise exception 'A troca de categoria é feita pela central BLS. Fale com a central para mudar.';
  end if;
  if p_account_kind not in ('owner_barber', 'owner_team', 'exclusive') then raise exception 'Tipo de conta inválido.'; end if;
  if p_account_kind <> 'owner_team' and exists (
       select 1 from public.organization_members m where m.organization_id = p_organization_id
          and m.role = 'barber' and m.status = 'active') then
    raise exception 'Há barbeiros na equipe. Remova-os antes de mudar o tipo.';
  end if;
  update public.organizations
     set account_kind = p_account_kind,
         owner_attends = case when p_account_kind = 'owner_team' then coalesce(p_owner_attends, owner_attends) else true end,
         updated_at = now()
   where id = p_organization_id;
  update public.professionals p
     set active = (select o.owner_attends from public.organizations o where o.id = p_organization_id), updated_at = now()
   where p.organization_id = p_organization_id
     and p.user_id in (select m.user_id from public.organization_members m
                        where m.organization_id = p_organization_id and m.role = 'owner');
end;
$function$
;
CREATE OR REPLACE FUNCTION public.set_member_permissions_v1(p_member_id uuid, p_permissions jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_m public.organization_members; v_clean jsonb;
begin
  select * into v_m from public.organization_members where id = p_member_id;
  if v_m.id is null or not private.can_manage_org(v_m.organization_id) then raise exception 'Membro não encontrado.'; end if;
  if v_m.role <> 'barber' then raise exception 'O gestor já tem todas as permissões.'; end if;
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_clean
    from jsonb_each(coalesce(p_permissions, '{}'::jsonb)) e(k, v)
   where private.default_barber_permissions() ? k and jsonb_typeof(v) = 'boolean';
  update public.organization_members set permissions = permissions || v_clean where id = p_member_id;
  return private.default_barber_permissions() || (select permissions from public.organization_members where id = p_member_id);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.set_member_status_v1(p_member_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_m public.organization_members;
begin
  select * into v_m from public.organization_members where id = p_member_id;
  if v_m.id is null or not private.can_manage_org(v_m.organization_id) then raise exception 'Membro não encontrado.'; end if;
  if v_m.role <> 'barber' then raise exception 'Não é possível alterar o gestor por aqui.'; end if;
  if p_status not in ('active', 'suspended', 'removed') then raise exception 'Situação inválida.'; end if;
  update public.organization_members set status = p_status where id = p_member_id;
  update public.professionals set active = (p_status = 'active'), updated_at = now()
   where organization_id = v_m.organization_id
     and (user_id = v_m.user_id or invitation_membership_id = v_m.id);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.submit_authenticated_booking_request_v1(p_organization_slug text, p_professional_id uuid, p_name text, p_phone text, p_email text, p_service_id uuid, p_starts_at timestamp with time zone, p_address text, p_number text, p_neighborhood text, p_city text, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(appointment_id uuid, booking_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_auth_email text;
  v_org_id uuid;
  v_service public.services%rowtype;
  v_professional public.professionals%rowtype;
  v_client_id uuid;
  v_appointment_id uuid;
  v_end timestamptz;
  v_travel integer;
  v_timezone text;
  v_local_start timestamp;
  v_weekday integer;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Entre na sua conta para solicitar um agendamento.';
  END IF;

  IF nullif(trim(p_organization_slug), '') IS NULL
     OR length(trim(p_organization_slug)) > 100
     OR p_professional_id IS NULL
     OR nullif(trim(p_name), '') IS NULL
     OR nullif(trim(p_phone), '') IS NULL
     OR nullif(trim(p_address), '') IS NULL
     OR nullif(trim(p_neighborhood), '') IS NULL
     OR nullif(trim(p_city), '') IS NULL
     OR p_service_id IS NULL
     OR p_starts_at IS NULL THEN
    RAISE EXCEPTION 'Preencha os campos obrigatórios.';
  END IF;

  IF length(trim(p_name)) > 120
     OR length(trim(p_phone)) > 30
     OR length(coalesce(p_email, '')) > 254
     OR length(trim(p_address)) > 200
     OR length(coalesce(p_number, '')) > 30
     OR length(trim(p_neighborhood)) > 100
     OR length(trim(p_city)) > 100
     OR length(coalesce(p_notes, '')) > 1000 THEN
    RAISE EXCEPTION 'Um ou mais campos excedem o tamanho permitido.';
  END IF;

  SELECT u.email
    INTO v_auth_email
  FROM auth.users u
  WHERE u.id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Não foi possível validar sua conta. Entre novamente.';
  END IF;

  SELECT o.id
    INTO v_org_id
  FROM public.organizations o
  WHERE o.slug = lower(trim(p_organization_slug))
    AND o.status = 'active';

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Estabelecimento indisponível.';
  END IF;

  SELECT p.*
    INTO v_professional
  FROM public.professionals p
  WHERE p.id = p_professional_id
    AND p.organization_id = v_org_id
    AND p.active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profissional indisponível.';
  END IF;

  SELECT s.*
    INTO v_service
  FROM public.services s
  WHERE s.id = p_service_id
    AND s.organization_id = v_org_id
    AND s.active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Serviço indisponível.';
  END IF;

  SELECT coalesce(s.travel_minutes, 30),
         coalesce(s.timezone, 'America/Sao_Paulo')
    INTO v_travel, v_timezone
  FROM public.app_settings s
  WHERE s.organization_id = v_org_id
  LIMIT 1;

  v_travel := coalesce(v_travel, 30);
  v_timezone := coalesce(v_timezone, 'America/Sao_Paulo');
  v_end := p_starts_at + make_interval(mins => v_service.duration_minutes);
  v_local_start := p_starts_at AT TIME ZONE v_timezone;
  v_weekday := extract(dow FROM v_local_start)::integer;

  IF p_starts_at <= now() THEN
    RAISE EXCEPTION 'Escolha um horário futuro.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.availability a
    WHERE a.organization_id = v_org_id
      AND a.professional_id = p_professional_id
      AND a.weekday = v_weekday
      AND a.active = true
      AND v_local_start::time >= a.start_time
      AND (v_end AT TIME ZONE v_timezone)::time <= a.end_time
  ) THEN
    RAISE EXCEPTION 'Horário fora da disponibilidade.';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(v_org_id::text || ':' || p_professional_id::text, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.appointments a
    WHERE a.organization_id = v_org_id
      AND a.professional_id = p_professional_id
      AND a.status IN ('pending', 'approved')
      AND tstzrange(
        a.starts_at - make_interval(mins => v_travel),
        a.starts_at + make_interval(mins => a.duration_minutes + v_travel),
        '[)'
      ) && tstzrange(
        p_starts_at - make_interval(mins => v_travel),
        v_end + make_interval(mins => v_travel),
        '[)'
      )
  ) THEN
    RAISE EXCEPTION 'Este horário não está mais disponível.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.blocked_dates b
    WHERE b.organization_id = v_org_id
      AND (b.professional_id IS NULL OR b.professional_id = p_professional_id)
      AND tstzrange(b.starts_at, b.ends_at, '[)')
        && tstzrange(p_starts_at, v_end, '[)')
  ) THEN
    RAISE EXCEPTION 'Este período está bloqueado.';
  END IF;

  INSERT INTO public.profiles (id, full_name, phone)
  VALUES (v_user_id, trim(p_name), trim(p_phone))
  ON CONFLICT (id) DO UPDATE
  SET full_name = coalesce(
        nullif(trim(public.profiles.full_name), ''),
        EXCLUDED.full_name
      ),
      phone = EXCLUDED.phone,
      updated_at = now();

  INSERT INTO public.clients (
    organization_id,
    auth_user_id,
    name,
    phone,
    email,
    address,
    number,
    neighborhood,
    city,
    notes
  )
  VALUES (
    v_org_id,
    v_user_id,
    trim(p_name),
    trim(p_phone),
    coalesce(nullif(trim(coalesce(p_email, '')), ''), v_auth_email),
    trim(p_address),
    nullif(trim(coalesce(p_number, '')), ''),
    trim(p_neighborhood),
    trim(p_city),
    NULL
  )
  ON CONFLICT (organization_id, auth_user_id)
    WHERE auth_user_id IS NOT NULL
  DO UPDATE SET
    name = EXCLUDED.name,
    phone = EXCLUDED.phone,
    email = coalesce(EXCLUDED.email, public.clients.email),
    address = EXCLUDED.address,
    number = EXCLUDED.number,
    neighborhood = EXCLUDED.neighborhood,
    city = EXCLUDED.city
  RETURNING id INTO v_client_id;

  INSERT INTO public.appointments (
    organization_id,
    professional_id,
    client_id,
    service_id,
    starts_at,
    duration_minutes,
    status,
    address,
    notes
  )
  VALUES (
    v_org_id,
    p_professional_id,
    v_client_id,
    v_service.id,
    p_starts_at,
    v_service.duration_minutes,
    'pending',
    concat_ws(
      ', ',
      trim(p_address),
      nullif(trim(coalesce(p_number, '')), ''),
      trim(p_neighborhood),
      trim(p_city)
    ),
    nullif(trim(coalesce(p_notes, '')), '')
  )
  RETURNING id INTO v_appointment_id;

  RETURN QUERY SELECT v_appointment_id, 'pending'::text;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.submit_authenticated_booking_request_v2(p_organization_slug text, p_professional_id uuid, p_name text, p_phone text, p_email text, p_service_id uuid, p_starts_at timestamp with time zone, p_address text, p_number text, p_neighborhood text, p_city text, p_idempotency_key uuid, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(appointment_id uuid, booking_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_org_id uuid;
  v_fingerprint text;
  v_existing_fingerprint text;
  v_existing_appointment_id uuid;
  v_result_appointment_id uuid;
  v_result_status text;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Entre na sua conta para solicitar um agendamento.';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'Chave de segurança da solicitação não informada. Tente novamente.';
  END IF;

  SELECT o.id
    INTO v_org_id
  FROM public.organizations o
  WHERE o.slug = lower(trim(p_organization_slug))
    AND o.status = 'active';

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Estabelecimento indisponível.';
  END IF;

  v_fingerprint := md5(
    jsonb_build_array(
      p_organization_slug,
      p_professional_id,
      p_name,
      p_phone,
      p_email,
      p_service_id,
      p_starts_at,
      p_address,
      p_number,
      p_neighborhood,
      p_city,
      p_notes
    )::text
  );

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      v_user_id::text || ':' || v_org_id::text || ':' || p_idempotency_key::text,
      0
    )
  );

  SELECT b.request_fingerprint, b.appointment_id
    INTO v_existing_fingerprint, v_existing_appointment_id
  FROM private.booking_idempotency b
  WHERE b.user_id = v_user_id
    AND b.organization_id = v_org_id
    AND b.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing_fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'Esta chave já foi utilizada em outra solicitação. Gere uma nova chave.';
    END IF;

    SELECT a.status
      INTO v_result_status
    FROM public.appointments a
    WHERE a.id = v_existing_appointment_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'A solicitação anterior não está mais disponível. Gere uma nova chave.';
    END IF;

    RETURN QUERY
      SELECT v_existing_appointment_id, v_result_status;
    RETURN;
  END IF;

  SELECT x.appointment_id, x.booking_status
    INTO v_result_appointment_id, v_result_status
  FROM public.submit_authenticated_booking_request_v1(
    p_organization_slug,
    p_professional_id,
    p_name,
    p_phone,
    p_email,
    p_service_id,
    p_starts_at,
    p_address,
    p_number,
    p_neighborhood,
    p_city,
    p_notes
  ) AS x;

  INSERT INTO private.booking_idempotency (
    user_id,
    organization_id,
    idempotency_key,
    request_fingerprint,
    appointment_id
  )
  VALUES (
    v_user_id,
    v_org_id,
    p_idempotency_key,
    v_fingerprint,
    v_result_appointment_id
  );

  RETURN QUERY
    SELECT v_result_appointment_id, v_result_status;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.submit_booking_request(p_name text, p_phone text, p_email text, p_service_id uuid, p_starts_at timestamp with time zone, p_address text, p_number text, p_neighborhood text, p_city text, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(appointment_id uuid, booking_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_service public.services%rowtype;
  v_org_id uuid;
  v_professional_id uuid;
  v_professional_count integer;
  v_client_id uuid;
  v_appointment_id uuid;
  v_end timestamptz;
  v_travel integer;
  v_local_start timestamp;
  v_weekday integer;
begin
  if nullif(trim(p_name), '') is null
     or nullif(trim(p_phone), '') is null
     or nullif(trim(p_address), '') is null
     or nullif(trim(p_neighborhood), '') is null
     or nullif(trim(p_city), '') is null
     or p_service_id is null
     or p_starts_at is null then
    raise exception 'Preencha os campos obrigatórios.';
  end if;

  if length(trim(p_name)) > 120 or length(trim(p_phone)) > 30
     or length(coalesce(p_email,'')) > 254
     or length(trim(p_address)) > 200
     or length(coalesce(p_number,'')) > 30
     or length(trim(p_neighborhood)) > 100
     or length(trim(p_city)) > 100
     or length(coalesce(p_notes,'')) > 1000 then
    raise exception 'Um ou mais campos excedem o tamanho permitido.';
  end if;

  select s.* into v_service
  from public.services s
  join public.organizations o on o.id = s.organization_id
  where s.id = p_service_id
    and s.active = true
    and o.status = 'active'
    and o.slug = 'bls-barber-pro-leo-silva';

  if not found then
    raise exception 'Serviço indisponível.';
  end if;

  v_org_id := v_service.organization_id;

  select count(*) into v_professional_count
  from public.professionals p
  where p.organization_id = v_org_id and p.active = true;

  if v_professional_count <> 1 then
    raise exception 'A agenda deste estabelecimento está em atualização. Tente novamente mais tarde.';
  end if;

  select p.id into v_professional_id
  from public.professionals p
  where p.organization_id = v_org_id and p.active = true
  limit 1;

  select s.travel_minutes into v_travel
  from public.app_settings s
  where s.organization_id = v_org_id
  limit 1;

  v_travel := coalesce(v_travel, 30);
  v_end := p_starts_at + make_interval(mins => v_service.duration_minutes);
  v_local_start := p_starts_at at time zone 'America/Sao_Paulo';
  v_weekday := extract(dow from v_local_start)::integer;

  if p_starts_at <= now() then
    raise exception 'Escolha um horário futuro.';
  end if;

  if not exists (
    select 1 from public.availability a
    where a.organization_id = v_org_id
      and a.professional_id = v_professional_id
      and a.weekday = v_weekday
      and a.active = true
      and v_local_start::time >= a.start_time
      and (v_end at time zone 'America/Sao_Paulo')::time <= a.end_time
  ) then
    raise exception 'Horário fora da disponibilidade.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org_id::text || ':' || v_professional_id::text, 0));

  if exists (
    select 1 from public.appointments a
    where a.organization_id = v_org_id
      and a.professional_id = v_professional_id
      and a.status in ('pending','approved')
      and tstzrange(
        a.starts_at - make_interval(mins => v_travel),
        a.starts_at + make_interval(mins => a.duration_minutes + v_travel),
        '[)'
      ) && tstzrange(
        p_starts_at - make_interval(mins => v_travel),
        v_end + make_interval(mins => v_travel),
        '[)'
      )
  ) then
    raise exception 'Este horário não está mais disponível.';
  end if;

  if exists (
    select 1 from public.blocked_dates b
    where b.organization_id = v_org_id
      and (b.professional_id is null or b.professional_id = v_professional_id)
      and tstzrange(b.starts_at, b.ends_at, '[)')
        && tstzrange(p_starts_at, v_end, '[)')
  ) then
    raise exception 'Este período está bloqueado.';
  end if;

  insert into public.clients (
    organization_id, name, phone, email, address, number, neighborhood, city, notes
  )
  values (
    v_org_id, trim(p_name), trim(p_phone),
    nullif(trim(coalesce(p_email,'')), ''),
    trim(p_address), nullif(trim(coalesce(p_number,'')), ''),
    trim(p_neighborhood), trim(p_city), null
  )
  returning id into v_client_id;

  insert into public.appointments (
    organization_id, professional_id, client_id, service_id, starts_at,
    duration_minutes, status, address, notes
  )
  values (
    v_org_id, v_professional_id, v_client_id, v_service.id, p_starts_at,
    v_service.duration_minutes, 'pending',
    concat_ws(', ', trim(p_address), nullif(trim(coalesce(p_number,'')), ''),
      trim(p_neighborhood), trim(p_city)),
    nullif(trim(coalesce(p_notes,'')), '')
  )
  returning id into v_appointment_id;

  return query select v_appointment_id, 'pending'::text;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.submit_booking_request_v2(p_organization_slug text, p_professional_id uuid, p_name text, p_phone text, p_email text, p_service_id uuid, p_starts_at timestamp with time zone, p_address text, p_number text, p_neighborhood text, p_city text, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(appointment_id uuid, booking_status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org_id uuid;
  v_service public.services%rowtype;
  v_professional public.professionals%rowtype;
  v_client_id uuid;
  v_appointment_id uuid;
  v_end timestamptz;
  v_travel integer;
  v_timezone text;
  v_local_start timestamp;
  v_weekday integer;
begin
  if nullif(trim(p_organization_slug), '') is null
     or length(trim(p_organization_slug)) > 100
     or p_professional_id is null
     or nullif(trim(p_name), '') is null
     or nullif(trim(p_phone), '') is null
     or nullif(trim(p_address), '') is null
     or nullif(trim(p_neighborhood), '') is null
     or nullif(trim(p_city), '') is null
     or p_service_id is null
     or p_starts_at is null then
    raise exception 'Preencha os campos obrigatórios.';
  end if;

  if length(trim(p_name)) > 120 or length(trim(p_phone)) > 30
     or length(coalesce(p_email,'')) > 254
     or length(trim(p_address)) > 200
     or length(coalesce(p_number,'')) > 30
     or length(trim(p_neighborhood)) > 100
     or length(trim(p_city)) > 100
     or length(coalesce(p_notes,'')) > 1000 then
    raise exception 'Um ou mais campos excedem o tamanho permitido.';
  end if;

  select o.id into v_org_id
  from public.organizations o
  where o.slug = lower(trim(p_organization_slug))
    and o.status = 'active';

  if v_org_id is null then
    raise exception 'Estabelecimento indisponível.';
  end if;

  select p.* into v_professional
  from public.professionals p
  where p.id = p_professional_id
    and p.organization_id = v_org_id
    and p.active = true;

  if not found then
    raise exception 'Profissional indisponível.';
  end if;

  select s.* into v_service
  from public.services s
  where s.id = p_service_id
    and s.organization_id = v_org_id
    and s.active = true;

  if not found then
    raise exception 'Serviço indisponível.';
  end if;

  select coalesce(s.travel_minutes, 30), coalesce(s.timezone, 'America/Sao_Paulo')
    into v_travel, v_timezone
  from public.app_settings s
  where s.organization_id = v_org_id
  limit 1;

  v_travel := coalesce(v_travel, 30);
  v_timezone := coalesce(v_timezone, 'America/Sao_Paulo');
  v_end := p_starts_at + make_interval(mins => v_service.duration_minutes);
  v_local_start := p_starts_at at time zone v_timezone;
  v_weekday := extract(dow from v_local_start)::integer;

  if p_starts_at <= now() then
    raise exception 'Escolha um horário futuro.';
  end if;

  if not exists (
    select 1 from public.availability a
    where a.organization_id = v_org_id
      and a.professional_id = p_professional_id
      and a.weekday = v_weekday
      and a.active = true
      and v_local_start::time >= a.start_time
      and (v_end at time zone v_timezone)::time <= a.end_time
  ) then
    raise exception 'Horário fora da disponibilidade.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org_id::text || ':' || p_professional_id::text, 0));

  if exists (
    select 1 from public.appointments a
    where a.organization_id = v_org_id
      and a.professional_id = p_professional_id
      and a.status in ('pending','approved')
      and tstzrange(
        a.starts_at - make_interval(mins => v_travel),
        a.starts_at + make_interval(mins => a.duration_minutes + v_travel),
        '[)'
      ) && tstzrange(
        p_starts_at - make_interval(mins => v_travel),
        v_end + make_interval(mins => v_travel),
        '[)'
      )
  ) then
    raise exception 'Este horário não está mais disponível.';
  end if;

  if exists (
    select 1 from public.blocked_dates b
    where b.organization_id = v_org_id
      and (b.professional_id is null or b.professional_id = p_professional_id)
      and tstzrange(b.starts_at, b.ends_at, '[)')
        && tstzrange(p_starts_at, v_end, '[)')
  ) then
    raise exception 'Este período está bloqueado.';
  end if;

  insert into public.clients (
    organization_id, name, phone, email, address, number, neighborhood, city, notes
  )
  values (
    v_org_id, trim(p_name), trim(p_phone),
    nullif(trim(coalesce(p_email,'')), ''),
    trim(p_address), nullif(trim(coalesce(p_number,'')), ''),
    trim(p_neighborhood), trim(p_city), null
  )
  returning id into v_client_id;

  insert into public.appointments (
    organization_id, professional_id, client_id, service_id, starts_at,
    duration_minutes, status, address, notes
  )
  values (
    v_org_id, p_professional_id, v_client_id, v_service.id, p_starts_at,
    v_service.duration_minutes, 'pending',
    concat_ws(', ', trim(p_address), nullif(trim(coalesce(p_number,'')), ''),
      trim(p_neighborhood), trim(p_city)),
    nullif(trim(coalesce(p_notes,'')), '')
  )
  returning id into v_appointment_id;

  return query select v_appointment_id, 'pending'::text;
end;
$function$
;
