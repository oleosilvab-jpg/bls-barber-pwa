-- BLS | Fase 2: aprovação de barbearias e barbeiro gerenciando os próprios agendamentos
-- ADITIVO. Não apaga tabelas, colunas, funções nem dados. Contratos das RPCs de agendamento preservados.
-- Desfazer: supabase/migrations/20261218200000_fase2_aprovacao_e_barbeiro.down.sql

-- 1) Aprovação pela BLS, separada da vitrine (listed)
alter table public.organizations
  add column if not exists approval_status text not null default 'pending',
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid references auth.users(id) on delete set null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'organizations_approval_status_check') then
    alter table public.organizations add constraint organizations_approval_status_check
      check (approval_status in ('pending', 'approved', 'rejected'));
  end if;
end $$;

-- Barbearias que já estavam publicadas continuam publicadas
update public.organizations
   set approval_status = 'approved', approved_at = coalesce(listed_at, created_at)
 where listed and approval_status = 'pending';

-- 2) Regra pública generalizada (antes: slug fixo bls-barber-pro-leo-silva). Mesma assinatura.
create or replace function private.is_bls_public_org(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = p_organization_id
      and o.status = 'active'
      and o.approval_status = 'approved'
  );
$$;

-- Pode receber agendamento: aprovada, ou o próprio time da barbearia (para testar antes da aprovação)
create or replace function private.is_org_bookable(p_organization_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_bls_public_org(p_organization_id) or private.is_org_member(p_organization_id);
$$;
revoke execute on function private.is_org_bookable(uuid) from public, anon, authenticated;

-- 3) Nenhum agendamento novo em barbearia não aprovada, qualquer que seja a RPC usada
create or replace function private.guard_appointment_insert()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_org_bookable(new.organization_id) then
    raise exception 'Estabelecimento indisponível.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.guard_appointment_insert() from public, anon, authenticated;

drop trigger if exists guard_appointment_insert on public.appointments;
create trigger guard_appointment_insert before insert on public.appointments
  for each row execute function private.guard_appointment_insert();

-- 4) Catálogo e horários: só barbearia aprovada (ou o próprio time). Mesmo retorno.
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
    and private.is_org_bookable(o.id)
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
$function$;

-- 5) Busca do BLS Barber: aprovada E listada (mesma assinatura e retorno)
create or replace function public.search_public_organizations(p_query text default '')
returns table (name text, slug text, organization_type text, city text, region text)
language sql stable security definer set search_path = ''
as $$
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
$$;

-- 6) Admin BLS. A função atual continua com o mesmo contrato: publicar também aprova.
create or replace function public.admin_set_organization_listing_v1(p_organization_id uuid, p_listed boolean, p_status text default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_status is not null and p_status not in ('active', 'suspended') then raise exception 'Status inválido.'; end if;
  update public.organizations o
     set listed = p_listed,
         listed_at = case when p_listed then now() else null end,
         approval_status = case when p_listed then 'approved' else o.approval_status end,
         approved_at = case when p_listed and o.approval_status <> 'approved' then now() else o.approved_at end,
         approved_by = case when p_listed and o.approval_status <> 'approved' then auth.uid() else o.approved_by end,
         status = coalesce(p_status, o.status),
         updated_at = now()
   where o.id = p_organization_id;
  if not found then raise exception 'Barbearia não encontrada.'; end if;
end;
$$;

-- Aprovação independente da vitrine (ex.: White Label sem aparecer na busca)
create or replace function public.admin_set_organization_approval_v1(p_organization_id uuid, p_approval_status text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  if p_approval_status not in ('pending', 'approved', 'rejected') then raise exception 'Situação inválida.'; end if;
  update public.organizations o
     set approval_status = p_approval_status,
         approved_at = case when p_approval_status = 'approved' then now() else null end,
         approved_by = case when p_approval_status = 'approved' then auth.uid() else null end,
         listed = case when p_approval_status = 'approved' then o.listed else false end,
         listed_at = case when p_approval_status = 'approved' then o.listed_at else null end,
         updated_at = now()
   where o.id = p_organization_id;
  if not found then raise exception 'Barbearia não encontrada.'; end if;
end;
$$;
revoke execute on function public.admin_set_organization_approval_v1(uuid, text) from public, anon;
grant execute on function public.admin_set_organization_approval_v1(uuid, text) to authenticated;

create or replace function public.admin_list_organizations_v2()
returns table (id uuid, name text, slug text, organization_type text, city text, region text,
               owner_email text, status text, approval_status text, listed boolean, created_at timestamptz,
               services_count bigint, hours_count bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_bls_admin() then raise exception 'Acesso restrito ao admin da BLS.'; end if;
  return query
    select o.id, o.name, o.slug, o.organization_type, o.city, o.region, o.owner_email, o.status,
           o.approval_status, o.listed, o.created_at,
           (select count(*) from public.services s where s.organization_id = o.id and s.active),
           (select count(*) from public.availability a where a.organization_id = o.id and a.active)
    from public.organizations o
    order by (o.approval_status = 'pending') desc, o.created_at desc;
end;
$$;
revoke execute on function public.admin_list_organizations_v2() from public, anon;
grant execute on function public.admin_list_organizations_v2() to authenticated;

-- Dono/admin enxerga a situação da própria barbearia (o SELECT de organizations já é só dos membros)
-- (approval_status é lido pela política existente "Members can read their organizations")

-- 7) Barbeiro aprova, recusa, conclui ou cancela os próprios agendamentos (configurável)
alter table public.app_settings
  add column if not exists barbers_manage_own_appointments boolean not null default true;
grant insert (barbers_manage_own_appointments), update (barbers_manage_own_appointments)
  on public.app_settings to authenticated;

create or replace function private.is_own_professional_appointment(p_organization_id uuid, p_professional_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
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
$$;
revoke execute on function private.is_own_professional_appointment(uuid, uuid) from public, anon;
grant execute on function private.is_own_professional_appointment(uuid, uuid) to authenticated;

create or replace function private.barber_can_manage(p_organization_id uuid, p_professional_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_own_professional_appointment(p_organization_id, p_professional_id)
     and coalesce((select s.barbers_manage_own_appointments from public.app_settings s
                   where s.organization_id = p_organization_id limit 1), true);
$$;
revoke execute on function private.barber_can_manage(uuid, uuid) from public, anon;
grant execute on function private.barber_can_manage(uuid, uuid) to authenticated;

drop policy if exists "Barbers update own appointment status" on public.appointments;
create policy "Barbers update own appointment status"
  on public.appointments for update to authenticated
  using (private.barber_can_manage(organization_id, professional_id))
  with check (private.barber_can_manage(organization_id, professional_id));

-- Gatilho de gestão: mesmo comportamento para dono/admin; barbeiro só muda status do próprio agendamento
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
  v_is_manager boolean;
BEGIN
  v_is_manager := auth.uid() IS NOT NULL AND private.is_org_manager(OLD.organization_id);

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
$function$;

-- 8) Contexto do app Pro: minhas barbearias e meu papel (sem dados de clientes)
create or replace function public.get_my_organizations_v1()
returns table (organization_id uuid, name text, slug text, organization_type text, role text,
               professional_id uuid, approval_status text, listed boolean, status text,
               barbers_manage_own_appointments boolean)
language sql stable security definer set search_path = ''
as $$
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
$$;
revoke execute on function public.get_my_organizations_v1() from public, anon;
grant execute on function public.get_my_organizations_v1() to authenticated;
