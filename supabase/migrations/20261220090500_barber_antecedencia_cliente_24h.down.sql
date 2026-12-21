-- Desfaz 20261220090500_barber_antecedencia_cliente_24h.sql: volta os 3 corpos originais (cópia de produção) e remove o que é novo.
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

drop function if exists public.get_next_public_slot_v1(text, uuid, uuid, date);
drop function if exists private.client_booking_notice(uuid);
