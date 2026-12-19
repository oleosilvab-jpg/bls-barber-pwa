-- BLS Salon PRO | Migração 4 de 5: agenda com ocupação garantida pelo banco.
-- ADITIVO. Cria visitas (atendimento com vários serviços/profissionais), recursos (cadeira, lavatório, maca...)
-- e uma tabela privada de ocupação com EXCLUSION CONSTRAINT: o próprio Postgres recusa dois blocos
-- sobrepostos para o mesmo profissional ou o mesmo recurso, mesmo com duas pessoas clicando ao mesmo tempo.
--
-- Compatibilidade com o Barber:
--   * Agendamentos do Barber geram 1 bloco [início, início + duração), sem deslocamento. As funções do Barber
--     já recusam qualquer sobreposição nesse intervalo (e ainda somam o deslocamento), então o banco nunca
--     recusa um horário que o Barber aceita hoje. Em produção: 5 agendamentos, 0 sobreposições (19/12/2026).
--   * Nenhuma função, política ou trigger existente é alterada. Só entram triggers novos.
-- Desfazer: 20261220090300_salon_4_agenda.down.sql

create extension if not exists btree_gist with schema extensions;

-- 1) Configurações novas da agenda (padrões = comportamento atual)
alter table public.app_settings
  add column if not exists slot_interval_minutes integer not null default 15,
  add column if not exists max_advance_days integer not null default 90,
  add column if not exists cancellation_notice_minutes integer not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'app_settings_salon_agenda_check') then
    alter table public.app_settings add constraint app_settings_salon_agenda_check check (
      slot_interval_minutes in (5, 10, 15, 20, 30, 60)
      and max_advance_days between 1 and 365
      and cancellation_notice_minutes between 0 and 20160);
  end if;
end $$;

-- 2) Visitas: um atendimento do cliente com 1 ou mais serviços, em sequência ou ao mesmo tempo
create table if not exists public.visits (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  client_id uuid not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled', 'completed')),
  mode text not null check (mode in ('sequence', 'parallel')),
  source text not null check (source in ('online', 'manual')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  total_price numeric(10, 2) not null default 0,
  notes text check (notes is null or char_length(notes) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint visits_id_org_unique unique (id, organization_id),
  constraint visits_client_org_fkey foreign key (client_id, organization_id)
    references public.clients (id, organization_id) on delete restrict,
  constraint visits_period_check check (ends_at > starts_at)
);
create index if not exists visits_org_start_idx on public.visits (organization_id, starts_at);
create index if not exists visits_client_idx on public.visits (client_id);

-- 3) Colunas novas em appointments (padrões neutros para o Barber)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'appointments_id_org_unique') then
    alter table public.appointments add constraint appointments_id_org_unique unique (id, organization_id);
  end if;
end $$;
alter table public.appointments
  add column if not exists visit_id uuid,
  add column if not exists sequence_index smallint,
  add column if not exists buffer_before_minutes integer not null default 0,
  add column if not exists buffer_after_minutes integer not null default 0,
  add column if not exists processing_offset_minutes integer,
  add column if not exists processing_minutes integer not null default 0,
  add column if not exists price numeric(10, 2);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'appointments_visit_org_fkey') then
    alter table public.appointments add constraint appointments_visit_org_fkey
      foreign key (visit_id, organization_id) references public.visits (id, organization_id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'appointments_salon_times_check') then
    alter table public.appointments add constraint appointments_salon_times_check check (
      buffer_before_minutes between 0 and 120 and buffer_after_minutes between 0 and 120
      and (processing_minutes = 0 and processing_offset_minutes is null
           or processing_minutes > 0 and processing_offset_minutes > 0
              and processing_offset_minutes + processing_minutes < duration_minutes));
  end if;
end $$;
create index if not exists appointments_visit_idx on public.appointments (visit_id) where visit_id is not null;

-- 4) Recursos físicos e o que cada serviço precisa
create table if not exists public.resources (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  name text not null check (char_length(trim(name)) between 2 and 60),
  kind text not null check (kind ~ '^[a-z0-9_]{2,30}$'),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  constraint resources_id_org_unique unique (id, organization_id)
);
create index if not exists resources_org_kind_idx on public.resources (organization_id, kind) where active;

create table if not exists public.service_resources (
  service_id uuid not null,
  organization_id uuid not null references public.organizations (id) on delete restrict,
  resource_kind text not null check (resource_kind ~ '^[a-z0-9_]{2,30}$'),
  primary key (service_id, resource_kind),
  constraint service_resources_service_org_fkey foreign key (service_id, organization_id)
    references public.services (id, organization_id) on delete cascade
);

create table if not exists public.appointment_resources (
  appointment_id uuid not null,
  organization_id uuid not null,
  resource_id uuid not null,
  primary key (appointment_id, resource_id),
  constraint appointment_resources_appointment_org_fkey foreign key (appointment_id, organization_id)
    references public.appointments (id, organization_id) on delete cascade,
  constraint appointment_resources_resource_org_fkey foreign key (resource_id, organization_id)
    references public.resources (id, organization_id) on delete restrict
);
create index if not exists appointment_resources_resource_idx on public.appointment_resources (resource_id);

-- 5) Ocupação (privada). Só existem blocos de agendamentos ativos (pending/approved).
create table if not exists private.occupancy_blocks (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  professional_id uuid,
  resource_id uuid,
  period tstzrange not null,
  constraint occupancy_blocks_one_target check ((professional_id is null) <> (resource_id is null)),
  constraint occupancy_blocks_not_empty check (not isempty(period)),
  constraint occupancy_blocks_professional_excl exclude using gist (professional_id with =, period with &&)
    where (professional_id is not null),
  constraint occupancy_blocks_resource_excl exclude using gist (resource_id with =, period with &&)
    where (resource_id is not null)
);
create index if not exists occupancy_blocks_appointment_idx on private.occupancy_blocks (appointment_id);
revoke all on private.occupancy_blocks from public, anon, authenticated;
alter table private.occupancy_blocks enable row level security;

-- Intervalos que o profissional fica ocupado: com pausa (química agindo) vira 2 blocos e ele fica livre no meio.
create or replace function private.salon_professional_ranges(
  p_starts_at timestamptz, p_duration integer, p_buffer_before integer, p_buffer_after integer,
  p_processing_offset integer, p_processing integer)
returns tstzrange[] language sql immutable set search_path = ''
as $$
  select case when coalesce(p_processing, 0) > 0 then array[
      tstzrange(p_starts_at - make_interval(mins => p_buffer_before), p_starts_at + make_interval(mins => p_processing_offset), '[)'),
      tstzrange(p_starts_at + make_interval(mins => p_processing_offset + p_processing),
                p_starts_at + make_interval(mins => p_duration + p_buffer_after), '[)')]
    else array[tstzrange(p_starts_at - make_interval(mins => p_buffer_before),
                         p_starts_at + make_interval(mins => p_duration + p_buffer_after), '[)')] end;
$$;
-- Intervalo em que os recursos ficam presos: o atendimento inteiro, com preparo e limpeza.
create or replace function private.salon_resource_range(
  p_starts_at timestamptz, p_duration integer, p_buffer_before integer, p_buffer_after integer)
returns tstzrange language sql immutable set search_path = ''
as $$
  select tstzrange(p_starts_at - make_interval(mins => p_buffer_before),
                   p_starts_at + make_interval(mins => p_duration + p_buffer_after), '[)');
$$;

create or replace function private.sync_occupancy(p_appointment_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare a public.appointments;
begin
  delete from private.occupancy_blocks where appointment_id = p_appointment_id;
  select * into a from public.appointments where id = p_appointment_id;
  if not found or a.status not in ('pending', 'approved') then return; end if;
  insert into private.occupancy_blocks (organization_id, appointment_id, professional_id, period)
  select a.organization_id, a.id, a.professional_id, r
  from unnest(private.salon_professional_ranges(a.starts_at, a.duration_minutes, a.buffer_before_minutes,
                a.buffer_after_minutes, a.processing_offset_minutes, a.processing_minutes)) r;
  insert into private.occupancy_blocks (organization_id, appointment_id, resource_id, period)
  select a.organization_id, a.id, ar.resource_id,
         private.salon_resource_range(a.starts_at, a.duration_minutes, a.buffer_before_minutes, a.buffer_after_minutes)
  from public.appointment_resources ar where ar.appointment_id = a.id;
end;
$$;

create or replace function private.sync_occupancy_trigger()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if tg_table_name = 'appointment_resources' then perform private.sync_occupancy(old.appointment_id); end if;
    return old;
  end if;
  if tg_table_name = 'appointment_resources' then
    perform private.sync_occupancy(new.appointment_id);
  else
    perform private.sync_occupancy(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists sync_occupancy on public.appointments;
create trigger sync_occupancy after insert or update of starts_at, status, duration_minutes, professional_id,
  buffer_before_minutes, buffer_after_minutes, processing_offset_minutes, processing_minutes
  on public.appointments for each row execute function private.sync_occupancy_trigger();
drop trigger if exists sync_occupancy on public.appointment_resources;
create trigger sync_occupancy after insert or delete on public.appointment_resources
  for each row execute function private.sync_occupancy_trigger();

-- 6) Regras do Salon nos agendamentos
--    * Em salão, todo agendamento pertence a uma visita: as funções antigas do Barber não conseguem agendar em salão.
--    * Visita só existe em salão.
--    * Item de visita não é remarcado pela tela do Barber (remarcação do Salon fica para a próxima fase).
create or replace function private.guard_salon_appointment()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_segment text;
begin
  select o.segment into v_segment from public.organizations o where o.id = new.organization_id;
  if tg_op = 'INSERT' then
    if v_segment = 'salon' and new.visit_id is null then
      raise exception 'Agendamentos do salão são feitos pelo app do Salon.' using errcode = '42501';
    end if;
    if v_segment <> 'salon' and new.visit_id is not null then
      raise exception 'Visitas existem apenas em salões.' using errcode = '42501';
    end if;
  else
    if new.visit_id is distinct from old.visit_id or new.price is distinct from old.price
       or new.sequence_index is distinct from old.sequence_index
       or new.buffer_before_minutes is distinct from old.buffer_before_minutes
       or new.buffer_after_minutes is distinct from old.buffer_after_minutes
       or new.processing_offset_minutes is distinct from old.processing_offset_minutes
       or new.processing_minutes is distinct from old.processing_minutes then
      raise exception 'Os dados estruturais do agendamento não podem ser alterados.' using errcode = '42501';
    end if;
    if old.visit_id is not null and new.starts_at is distinct from old.starts_at then
      raise exception 'Remarque este atendimento pelo app do Salon.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_salon_appointment on public.appointments;
create trigger guard_salon_appointment before insert or update on public.appointments
  for each row execute function private.guard_salon_appointment();

-- Status da visita acompanha os itens
create or replace function private.refresh_visit_status()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_status text;
begin
  if new.visit_id is null or new.status is not distinct from old.status then return new; end if;
  select case
      when bool_and(a.status in ('cancelled', 'rejected')) then
        case when bool_or(a.status = 'cancelled') then 'cancelled' else 'rejected' end
      when bool_or(a.status = 'pending') then 'pending'
      when bool_and(a.status in ('completed', 'cancelled', 'rejected')) then 'completed'
      else 'approved' end
    into v_status
  from public.appointments a where a.visit_id = new.visit_id;
  update public.visits set status = v_status, updated_at = now()
   where id = new.visit_id and status is distinct from v_status;
  return new;
end;
$$;
drop trigger if exists refresh_visit_status on public.appointments;
create trigger refresh_visit_status after update of status on public.appointments
  for each row execute function private.refresh_visit_status();

revoke execute on function private.sync_occupancy(uuid), private.sync_occupancy_trigger(),
  private.guard_salon_appointment(), private.refresh_visit_status(),
  private.salon_professional_ranges(timestamptz, integer, integer, integer, integer, integer),
  private.salon_resource_range(timestamptz, integer, integer, integer) from public, anon, authenticated;

-- 7) Ocupação dos agendamentos que já existem (Barber: 1 bloco sem deslocamento)
do $$ begin
  if exists (
    select 1 from public.appointments a join public.appointments b
      on a.professional_id = b.professional_id and a.id < b.id
     and a.status in ('pending', 'approved') and b.status in ('pending', 'approved')
     and tstzrange(a.starts_at, a.starts_at + make_interval(mins => a.duration_minutes), '[)')
      && tstzrange(b.starts_at, b.starts_at + make_interval(mins => b.duration_minutes), '[)')) then
    raise exception 'Existem agendamentos sobrepostos. Resolva-os antes de aplicar esta migração.';
  end if;
end $$;
do $$ begin
  perform private.sync_occupancy(a.id) from public.appointments a where a.status in ('pending', 'approved');
end $$;

-- 8) Segurança das tabelas novas: sem acesso para anon; escrita só pelo gestor (recursos) ou pelas funções do Salon.
revoke all on public.visits, public.resources, public.service_resources, public.appointment_resources from anon, authenticated;
grant select on public.visits, public.appointment_resources to authenticated;
grant select, insert, update, delete on public.resources, public.service_resources to authenticated;
alter table public.visits enable row level security;
alter table public.resources enable row level security;
alter table public.service_resources enable row level security;
alter table public.appointment_resources enable row level security;

drop policy if exists "Managers read visits" on public.visits;
create policy "Managers read visits" on public.visits for select to authenticated
  using (private.is_org_manager(organization_id) or private.is_bls_admin());
drop policy if exists "Professionals read visits with own appointments" on public.visits;
create policy "Professionals read visits with own appointments" on public.visits for select to authenticated
  using (exists (select 1 from public.appointments a where a.visit_id = visits.id
                  and private.is_own_professional_appointment(a.organization_id, a.professional_id)));
-- o cliente não lê a tabela clients (regra do Barber), então a conferência é feita por uma função privada
create or replace function private.is_own_client(p_client_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.clients c where c.id = p_client_id and c.auth_user_id = auth.uid());
$$;
revoke execute on function private.is_own_client(uuid) from public, anon;
grant execute on function private.is_own_client(uuid) to authenticated;
drop policy if exists "Clients read own visits" on public.visits;
create policy "Clients read own visits" on public.visits for select to authenticated
  using (private.is_own_client(client_id));

drop policy if exists "Managers manage resources" on public.resources;
create policy "Managers manage resources" on public.resources for all to authenticated
  using (private.is_org_manager(organization_id)) with check (private.is_org_manager(organization_id));
drop policy if exists "Members read resources" on public.resources;
create policy "Members read resources" on public.resources for select to authenticated
  using (private.is_org_member(organization_id));

drop policy if exists "Managers manage service resources" on public.service_resources;
create policy "Managers manage service resources" on public.service_resources for all to authenticated
  using (private.is_org_manager(organization_id)) with check (private.is_org_manager(organization_id));
drop policy if exists "Members read service resources" on public.service_resources;
create policy "Members read service resources" on public.service_resources for select to authenticated
  using (private.is_org_member(organization_id));

drop policy if exists "Members read appointment resources" on public.appointment_resources;
create policy "Members read appointment resources" on public.appointment_resources for select to authenticated
  using (private.is_org_member(organization_id));
