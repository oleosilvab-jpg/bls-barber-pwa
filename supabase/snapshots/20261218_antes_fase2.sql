-- Corpos das funções ANTES da Fase 2 (copiados do banco em 2026-12-18), usados pelo DESFAZER.

create or replace function private.is_bls_public_org(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = p_organization_id
      and o.slug = 'bls-barber-pro-leo-silva'
      and o.status = 'active'
  );
$$;

create or replace function public.get_public_booking_catalog(p_organization_slug text)
returns jsonb language sql stable security definer set search_path = ''
as $$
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
    ), '[]'::jsonb)
  )
  from public.organizations o
  where o.slug = lower(trim(p_organization_slug))
    and o.status = 'active'
  limit 1;
$$;

create or replace function public.get_public_available_slots(p_organization_slug text, p_professional_id uuid, p_service_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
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
$function$;

create or replace function public.search_public_organizations(p_query text default '')
returns table (name text, slug text, organization_type text, city text, region text)
language sql stable security definer set search_path = ''
as $$
  select o.name, o.slug, o.organization_type, o.city, o.region
  from public.organizations o
  where o.status = 'active'
    and o.listed
    and (coalesce(trim(p_query), '') = ''
         or o.name ilike '%' || trim(p_query) || '%'
         or o.city ilike '%' || trim(p_query) || '%'
         or o.region ilike '%' || trim(p_query) || '%')
  order by o.name
  limit 30;
$$;

create or replace function public.admin_set_organization_listing_v1(p_organization_id uuid, p_listed boolean, p_status text default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_status is not null and p_status not in ('active', 'suspended') then raise exception 'Status inválido.'; end if;
  update public.organizations o
     set listed = p_listed,
         listed_at = case when p_listed then now() else null end,
         status = coalesce(p_status, o.status),
         updated_at = now()
   where o.id = p_organization_id;
  if not found then raise exception 'Barbearia não encontrada.'; end if;
end;
$$;

create or replace function private.guard_appointment_management()
returns trigger language plpgsql security definer set search_path = ''
as $function$
DECLARE
  v_timezone text;
  v_travel integer;
  v_local_start timestamp;
  v_end timestamptz;
  v_end_local_time time;
  v_weekday integer;
BEGIN
  IF auth.uid() IS NULL
     OR NOT private.is_org_manager(OLD.organization_id) THEN
    RAISE EXCEPTION 'Somente o proprietário ou administrador pode gerenciar este agendamento.'
      USING ERRCODE = '42501';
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
$function$;
