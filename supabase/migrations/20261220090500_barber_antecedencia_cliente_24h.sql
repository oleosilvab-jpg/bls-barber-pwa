-- BLS Barber | Fase 2.1: antecedência mínima de 24 h para o CLIENTE (agendamento público).
-- ADITIVO no comportamento do profissional: agenda manual, Encaixe (create_manual_appointment_v1/v2), Barber PRO
-- e Barber Exclusive pelo painel continuam exatamente como hoje. A regra vale só para quem NÃO é da barbearia.
-- Proposta original: tópico "Integrar BLS Barber e BLS Barber Pro" (doc "Regra de disponibilidade: cliente x profissional").
-- Depende de 20261220090000_salon_1_segmento (coluna organizations.segment).
-- Desfazer: 20261220090500_barber_antecedencia_cliente_24h.down.sql

-- 1) Antecedência efetiva do cliente: barbearia = no mínimo 1440 min (24 h); o profissional pode aumentar em Ajustes.
--    Salão mantém a própria regra (valor de Ajustes, sem piso).
create or replace function private.client_booking_notice(p_organization_id uuid)
returns integer language sql stable security definer set search_path = ''
as $$
  select case when o.segment = 'barber' then greatest(1440, coalesce(s.min_booking_notice_minutes, 0))
              else coalesce(s.min_booking_notice_minutes, 0) end
  from public.organizations o
  left join public.app_settings s on s.organization_id = o.id
  where o.id = p_organization_id
  limit 1;
$$;
revoke execute on function private.client_booking_notice(uuid) from public, anon, authenticated;

-- 2) Gatilho de inserção: vale para TODOS os caminhos do cliente (app novo, app antigo do FlutterFlow).
--    Quem é da casa (gestor, admin BLS, barbeiro) continua liberado, como hoje.
--    Em barbearia, pedido de cliente é sempre gravado como pendente.
CREATE OR REPLACE FUNCTION private.guard_booking_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_notice int; v_segment text;
begin
  if auth.uid() is not null and (private.can_manage_org(new.organization_id) or private.is_org_member(new.organization_id)) then
    return new;
  end if;
  select o.segment into v_segment from public.organizations o where o.id = new.organization_id;
  v_notice := coalesce(private.client_booking_notice(new.organization_id), 0);
  if new.starts_at <= now() then raise exception 'Escolha um horário futuro.'; end if;
  if v_notice > 0 and new.starts_at < now() + make_interval(mins => v_notice) then
    raise exception 'Este horário precisa ser agendado com pelo menos % de antecedência.',
      case when v_notice % 1440 = 0 then (v_notice / 1440) || ' dia(s)' when v_notice % 60 = 0 then (v_notice / 60) || ' hora(s)' else v_notice || ' minutos' end;
  end if;
  if v_segment = 'barber' then
    new.status := 'pending';
  end if;
  return new;
end $function$
;

-- 3) Lista pública de horários: o servidor só devolve horários depois da antecedência (sem depender do app).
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
  v_notice integer;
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
  -- antecedência do cliente (24 h no mínimo nas barbearias); quem é da casa continua vendo tudo
  v_notice := case when private.is_org_member(v_org_id) then 0 else private.client_booking_notice(v_org_id) end;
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
      and c.starts_at >= now() + make_interval(mins => v_notice)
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
    'duration_minutes', v_duration, 'travel_buffer_minutes', v_travel, 'notice_minutes', v_notice, 'slots', v_slots);
end;
$function$
;

-- 4) Antecedência mostrada ao cliente = a efetiva (com o piso de 24 h nas barbearias).
CREATE OR REPLACE FUNCTION public.get_booking_notice_v1(p_organization_slug text)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.client_booking_notice(o.id)
  from public.organizations o where o.slug = lower(trim(p_organization_slug)) and o.status = 'active';
$function$
;

-- 5) Próximo horário possível para o cliente (até 60 dias). Pública e sem dado pessoal.
create or replace function public.get_next_public_slot_v1(
  p_organization_slug text, p_professional_id uuid, p_service_id uuid, p_from date default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_tz text; v_day date; v_j jsonb; i integer;
begin
  select coalesce(s.timezone, 'America/Sao_Paulo') into v_tz
  from public.organizations o left join public.app_settings s on s.organization_id = o.id
  where o.slug = lower(trim(coalesce(p_organization_slug, ''))) and o.status = 'active' limit 1;
  if v_tz is null then return null; end if;
  v_day := greatest(coalesce(p_from, (now() at time zone v_tz)::date), (now() at time zone v_tz)::date);
  for i in 0 .. 59 loop
    exit when v_day + i > (now() at time zone v_tz)::date + 90;
    v_j := public.get_public_available_slots(p_organization_slug, p_professional_id, p_service_id, v_day + i);
    if jsonb_array_length(coalesce(v_j -> 'slots', '[]'::jsonb)) > 0 then
      return jsonb_build_object('date', v_day + i, 'slot', v_j -> 'slots' -> 0, 'notice_minutes', v_j -> 'notice_minutes');
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function public.get_next_public_slot_v1(text, uuid, uuid, date) from public;
grant execute on function public.get_next_public_slot_v1(text, uuid, uuid, date) to anon, authenticated;
