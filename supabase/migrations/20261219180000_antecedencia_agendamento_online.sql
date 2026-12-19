-- Antecedência mínima para o agendamento online (definida pelo profissional em Ajustes) e agenda livre
-- para o profissional (pode lançar qualquer horário, inclusive já passado, para controle).
-- As funções de agendamento do cliente não são alteradas: a regra entra por um gatilho novo na inserção.

alter table public.app_settings
  add column if not exists min_booking_notice_minutes integer not null default 0
  check (min_booking_notice_minutes between 0 and 20160);
grant update (min_booking_notice_minutes) on public.app_settings to authenticated;

-- Cliente (ou visitante): só horários futuros e respeitando a antecedência. Gestor, admin BLS e barbeiros
-- da própria barbearia não passam por essa regra (lançam pela agenda do painel).
create or replace function private.guard_booking_notice()
returns trigger language plpgsql security definer set search_path = '' as $$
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
end $$;
drop trigger if exists guard_booking_notice on public.appointments;
create trigger guard_booking_notice before insert on public.appointments for each row execute function private.guard_booking_notice();

-- Antecedência que o app do cliente usa para esconder horários próximos demais (só esse número, nada privado).
create or replace function public.get_booking_notice_v1(p_organization_slug text)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select s.min_booking_notice_minutes from public.app_settings s where s.organization_id = o.id limit 1), 0)
  from public.organizations o where o.slug = lower(trim(p_organization_slug)) and o.status = 'active';
$$;
grant execute on function public.get_booking_notice_v1(text) to anon, authenticated;

-- Agenda do profissional: sem a trava de "data passada" (ele pode registrar um atendimento já feito).
do $$
declare v_def text := pg_get_functiondef('public.create_manual_appointment_v1(uuid, uuid, uuid, timestamptz, uuid[], text)'::regprocedure);
begin
  if position('Não é possível agendar em datas passadas' in v_def) = 0 then raise exception 'Trava não encontrada'; end if;
  v_def := replace(v_def, $x$  if p_starts_at < now() - interval '1 day' then raise exception 'Não é possível agendar em datas passadas.'; end if;
$x$, '');
  if position('Não é possível agendar em datas passadas' in v_def) > 0 then raise exception 'Trava não removida'; end if;
  execute v_def;
end $$;
