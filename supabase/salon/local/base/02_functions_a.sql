CREATE OR REPLACE FUNCTION private.activate_verified_org_membership()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_member record;
begin
  if new.email_confirmed_at is not null
     and old.email_confirmed_at is null
     and new.email is not null then
    for v_member in
      update public.organization_members m
         set user_id = new.id,
             invite_email = null,
             status = 'active',
             joined_at = now()
       where lower(m.invite_email) = lower(new.email)
         and m.status = 'invited'
         and m.user_id is null
      returning m.id, m.organization_id, m.role
    loop
      if v_member.role = 'barber' then
        update public.professionals p
           set user_id = new.id,
               active = true,
               updated_at = now()
         where p.invitation_membership_id = v_member.id
           and p.organization_id = v_member.organization_id;
      elsif v_member.role = 'owner' then
        update public.professionals p
           set user_id = new.id, updated_at = now()
         where p.user_id is null
           and exists (
             select 1 from public.organizations o
             where o.id = p.organization_id
               and lower(o.owner_email) = lower(new.email)
           );
      end if;
    end loop;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.barber_can_manage(p_organization_id uuid, p_professional_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.is_own_professional_appointment(p_organization_id, p_professional_id)
     and coalesce((select s.barbers_manage_own_appointments from public.app_settings s
                   where s.organization_id = p_organization_id limit 1), true)
     and private.member_can(p_organization_id, 'manage_own_appointments');
$function$
;
CREATE OR REPLACE FUNCTION private.can_manage_org(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.is_org_manager(p_organization_id) or private.is_bls_admin();
$function$
;
CREATE OR REPLACE FUNCTION private.can_manage_org_logo(p_object_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.organizations o
    where o.id::text = split_part(p_object_name, '/', 1)
      and private.is_org_manager(o.id)
      and private.org_has_feature(o.id, 'custom_branding')
  );
$function$
;
CREATE OR REPLACE FUNCTION private.create_default_subscription()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.organization_subscriptions (organization_id, plan_code, status, current_period_end)
  values (new.id, 'standard', 'trial', now() + interval '30 days')
  on conflict (organization_id) do nothing;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.default_barber_permissions()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('manage_own_appointments', true, 'block_own_hours', true, 'edit_own_hours', false,
    'view_own_commissions', true, 'view_own_sales', true, 'view_clients', true);
$function$
;
CREATE OR REPLACE FUNCTION private.guard_appointment_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.is_org_bookable(new.organization_id) then
    raise exception 'Estabelecimento indisponível.' using errcode = '42501';
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.guard_appointment_management()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_timezone text;
  v_travel integer;
  v_local_start timestamp;
  v_end timestamptz;
  v_end_local_time time;
  v_weekday integer;
  v_is_manager boolean;
BEGIN
  v_is_manager := auth.uid() IS NOT NULL AND private.can_manage_org(OLD.organization_id);
  IF NOT v_is_manager THEN
    IF auth.uid() IS NULL
       OR NOT private.barber_can_manage(OLD.organization_id, OLD.professional_id) THEN
      RAISE EXCEPTION 'Somente o proprietário ou administrador pode gerenciar este agendamento.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN
      RAISE EXCEPTION 'Somente o proprietário ou administrador pode remarcar este agendamento.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.professional_id IS DISTINCT FROM OLD.professional_id
     OR NEW.client_id IS DISTINCT FROM OLD.client_id
     OR NEW.service_id IS DISTINCT FROM OLD.service_id
     OR NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes
     OR NEW.address IS DISTINCT FROM OLD.address
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Os dados estruturais do agendamento não podem ser alterados por esta operação.'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'pending' AND NEW.status IN ('approved','rejected','cancelled'))
      OR (OLD.status = 'approved' AND NEW.status IN ('cancelled','completed'))
    ) THEN
      RAISE EXCEPTION 'Transição de status não permitida: % -> %.', OLD.status, NEW.status
        USING ERRCODE = '22023';
    END IF;
  END IF;
  IF NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN
    IF NEW.status NOT IN ('pending','approved') THEN
      RAISE EXCEPTION 'Só é possível reagendar solicitações pendentes ou confirmadas.'
        USING ERRCODE = '22023';
    END IF;
    IF NEW.starts_at <= now() THEN
      RAISE EXCEPTION 'O novo horário precisa estar no futuro.'
        USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(
      hashtextextended(OLD.organization_id::text || ':' || OLD.professional_id::text, 0)
    );
    SELECT COALESCE(s.timezone, 'America/Sao_Paulo'),
           COALESCE(s.travel_minutes, 30)
      INTO v_timezone, v_travel
    FROM public.app_settings s
    WHERE s.organization_id = OLD.organization_id
    LIMIT 1;
    v_timezone := COALESCE(v_timezone, 'America/Sao_Paulo');
    v_travel := COALESCE(v_travel, 30);
    v_end := NEW.starts_at + make_interval(mins => OLD.duration_minutes);
    v_local_start := NEW.starts_at AT TIME ZONE v_timezone;
    v_end_local_time := (v_end AT TIME ZONE v_timezone)::time;
    v_weekday := EXTRACT(DOW FROM v_local_start)::integer;
    IF NOT EXISTS (
      SELECT 1
      FROM public.availability a
      WHERE a.organization_id = OLD.organization_id
        AND a.professional_id = OLD.professional_id
        AND a.weekday = v_weekday
        AND a.active = true
        AND v_local_start::time >= a.start_time
        AND v_end_local_time <= a.end_time
    ) THEN
      RAISE EXCEPTION 'O novo horário está fora da disponibilidade do profissional.'
        USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.appointments a
      WHERE a.id <> OLD.id
        AND a.organization_id = OLD.organization_id
        AND a.professional_id = OLD.professional_id
        AND a.status IN ('pending','approved')
        AND tstzrange(
          a.starts_at - make_interval(mins => v_travel),
          a.starts_at + make_interval(mins => a.duration_minutes + v_travel),
          '[)'
        ) && tstzrange(
          NEW.starts_at - make_interval(mins => v_travel),
          v_end + make_interval(mins => v_travel),
          '[)'
        )
    ) THEN
      RAISE EXCEPTION 'O novo horário conflita com outro agendamento ou intervalo de deslocamento.'
        USING ERRCODE = '23P01';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.blocked_dates b
      WHERE b.organization_id = OLD.organization_id
        AND (b.professional_id IS NULL OR b.professional_id = OLD.professional_id)
        AND tstzrange(b.starts_at, b.ends_at, '[)')
          && tstzrange(NEW.starts_at, v_end, '[)')
    ) THEN
      RAISE EXCEPTION 'O novo horário está dentro de um período bloqueado.'
        USING ERRCODE = '23P01';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION private.guard_booking_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_notice int;
begin
  if auth.uid() is not null and (private.can_manage_org(new.organization_id) or private.is_org_member(new.organization_id)) then
    return new;
  end if;
  select coalesce(s.min_booking_notice_minutes, 0) into v_notice from public.app_settings s where s.organization_id = new.organization_id limit 1;
  if new.starts_at <= now() then raise exception 'Escolha um horário futuro.'; end if;
  if coalesce(v_notice, 0) > 0 and new.starts_at < now() + make_interval(mins => v_notice) then
    raise exception 'Este horário precisa ser agendado com pelo menos % de antecedência.',
      case when v_notice % 1440 = 0 then (v_notice / 1440) || ' dia(s)' when v_notice % 60 = 0 then (v_notice / 60) || ' hora(s)' else v_notice || ' minutos' end;
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION private.guard_organization_slug()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' or new.slug is distinct from old.slug then
    if private.slug_is_reserved(new.slug) then
      raise exception 'Este endereço é reservado. Escolha outro nome.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.handle_new_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.profiles (
    id,
    full_name,
    phone
  )
  VALUES (
    NEW.id,
    COALESCE(
      NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(TRIM(NEW.raw_user_meta_data ->> 'name'), ''),
      NULLIF(
        TRIM(
          CONCAT_WS(
            ' ',
            NEW.raw_user_meta_data ->> 'given_name',
            NEW.raw_user_meta_data ->> 'family_name'
          )
        ),
        ''
      )
    ),
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'phone'), '')
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION private.is_bls_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from auth.users u
    join private.admin_allowlist a
      on a.email = lower(u.email)
     and a.enabled = true
    where u.id = (select auth.uid())
      and u.email_confirmed_at is not null
  );
$function$
;
CREATE OR REPLACE FUNCTION private.is_bls_public_org(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.organizations o
    where o.id = p_organization_id
      and o.status = 'active'
      and o.approval_status = 'approved'
  );
$function$
;
CREATE OR REPLACE FUNCTION private.is_org_bookable(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (private.is_bls_public_org(p_organization_id) and private.org_access_active(p_organization_id))
      or private.is_org_member(p_organization_id);
$function$
;
CREATE OR REPLACE FUNCTION private.is_org_manager(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select auth.uid() is not null and exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_organization_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.role in ('owner', 'admin')
      and o.status = 'active'
  );
$function$
;
CREATE OR REPLACE FUNCTION private.is_org_member(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select auth.uid() is not null and exists (
    select 1
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_organization_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and o.status = 'active'
  );
$function$
;
CREATE OR REPLACE FUNCTION private.is_own_professional_appointment(p_organization_id uuid, p_professional_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select auth.uid() is not null and exists (
    select 1
    from public.organization_members m
    join public.professionals p on p.organization_id = m.organization_id and p.user_id = m.user_id
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_organization_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and p.id = p_professional_id
      and p.active = true
      and o.status = 'active'
  );
$function$
;
CREATE OR REPLACE FUNCTION private.log_appointment_management()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN
    INSERT INTO public.appointment_change_history (
      appointment_id, organization_id, changed_by,
      previous_status, new_status, previous_starts_at, new_starts_at
    )
    VALUES (
      NEW.id, NEW.organization_id, auth.uid(),
      OLD.status, NEW.status, OLD.starts_at, NEW.starts_at
    );
  END IF;
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION private.member_can(p_organization_id uuid, p_permission text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((private.my_permissions(p_organization_id) ->> p_permission)::boolean, false);
$function$
;
CREATE OR REPLACE FUNCTION private.mgmt_records_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' then
    if new.organization_id <> old.organization_id or new.entity <> old.entity or new.record_id <> old.record_id then
      raise exception 'Não é permitido mudar a barbearia ou o ID de um registro.';
    end if;
    if new.data is not distinct from old.data then return null; end if; -- nada mudou: não grava
    insert into private.mgmt_records_history (organization_id, entity, record_id, data, changed_at, changed_by)
    values (old.organization_id, old.entity, old.record_id, old.data, old.updated_at, old.updated_by);
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION private.my_permissions(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when m.role in ('owner', 'admin') then
      (select jsonb_object_agg(k, true) from jsonb_object_keys(private.default_barber_permissions()) k)
      || jsonb_build_object('manage_team', true)
    else private.default_barber_permissions()
         || (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
               from jsonb_each(m.permissions) e(k, v)
              where private.default_barber_permissions() ? k and jsonb_typeof(v) = 'boolean')
         || jsonb_build_object('manage_team', false)
  end
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.organization_id = p_organization_id and m.user_id = auth.uid()
    and m.status = 'active' and o.status = 'active'
  limit 1;
$function$
;
CREATE OR REPLACE FUNCTION private.org_access_active(p_organization_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.organization_subscriptions s
    where s.organization_id = p_organization_id
      and s.status in ('trial', 'active')
      and (s.current_period_end is null or s.current_period_end > now())
  );
$function$
;
CREATE OR REPLACE FUNCTION private.org_has_feature(p_organization_id uuid, p_feature text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.org_access_active(p_organization_id) and exists (
    select 1 from public.organization_subscriptions s
    join public.plans p on p.code = s.plan_code
    where s.organization_id = p_organization_id
      and p_feature = any (p.features)
  );
$function$
;
CREATE OR REPLACE FUNCTION private.org_price(p_organization_id uuid)
 RETURNS TABLE(tier_code text, tier_name text, price_cents integer, team_size integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with o as (
    select org.account_kind, s.plan_code,
           (select count(*)::int from public.organization_members m
             where m.organization_id = org.id and m.role = 'barber' and m.status = 'active') as barbers
    from public.organizations org
    left join public.organization_subscriptions s on s.organization_id = org.id
    where org.id = p_organization_id
  )
  select case when o.plan_code = 'white_label' then 'white_label' else t.code end,
         case when o.plan_code = 'white_label' then 'White Label · sem limite de profissionais' else t.name end,
         case when o.plan_code = 'white_label' then (select pl.price_cents from public.plans pl where pl.code = 'white_label')
              else t.price_cents end,
         o.barbers
  from o
  left join lateral (
    select pt.* from public.price_tiers pt
     where (o.account_kind <> 'owner_team' and pt.code = 'individual')
        or (o.account_kind = 'owner_team' and pt.code <> 'individual'
            and (pt.max_barbers is null or o.barbers <= pt.max_barbers))
     order by pt.sort_order limit 1
  ) t on true;
$function$
;
CREATE OR REPLACE FUNCTION private.slug_is_reserved(p_slug text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select exists (select 1 from private.reserved_slugs r where r.slug = lower(trim(p_slug))); $function$
;
CREATE OR REPLACE FUNCTION private.sync_account_kind()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.account_kind is null then
    new.account_kind := case when new.organization_type = 'solo' then 'exclusive' else 'owner_barber' end;
  elsif tg_op = 'UPDATE' and new.organization_type is distinct from old.organization_type
        and new.account_kind is not distinct from old.account_kind then
    new.account_kind := case when new.organization_type = 'solo' then 'exclusive'
                             when old.account_kind = 'exclusive' then 'owner_barber' else old.account_kind end;
  end if;
  new.organization_type := case when new.account_kind = 'exclusive' then 'solo' else 'barbershop' end;
  return new;
end;
$function$
;
