-- Desfaz 20261220090300_salon_4_agenda.sql
-- Recusa se já houver visitas, recursos ou configurações de agenda fora do padrão (dados reais do Salon).
do $$ begin
  if exists (select 1 from public.visits) or exists (select 1 from public.resources)
     or exists (select 1 from public.service_resources)
     or exists (select 1 from public.app_settings
                 where slot_interval_minutes <> 15 or max_advance_days <> 90 or cancellation_notice_minutes <> 0) then
    raise exception 'Há dados da agenda do Salon. Exporte-os antes de desfazer esta migração.';
  end if;
end $$;

drop trigger if exists refresh_visit_status on public.appointments;
drop trigger if exists guard_salon_appointment on public.appointments;
drop trigger if exists sync_occupancy on public.appointments;
drop table if exists public.appointment_resources;
drop table if exists private.occupancy_blocks;
drop function if exists private.refresh_visit_status();
drop function if exists private.guard_salon_appointment();
drop function if exists private.sync_occupancy_trigger();
drop function if exists private.sync_occupancy(uuid);
drop function if exists private.salon_professional_ranges(timestamptz, integer, integer, integer, integer, integer);
drop function if exists private.salon_resource_range(timestamptz, integer, integer, integer);
drop table if exists public.service_resources;
drop table if exists public.resources;

alter table public.appointments drop constraint if exists appointments_visit_org_fkey;
alter table public.appointments drop constraint if exists appointments_salon_times_check;
drop table if exists public.visits;
drop function if exists private.is_own_client(uuid);
drop index if exists public.appointments_visit_idx;
alter table public.appointments
  drop column if exists visit_id,
  drop column if exists sequence_index,
  drop column if exists buffer_before_minutes,
  drop column if exists buffer_after_minutes,
  drop column if exists processing_offset_minutes,
  drop column if exists processing_minutes,
  drop column if exists price;
alter table public.appointments drop constraint if exists appointments_id_org_unique;

alter table public.app_settings drop constraint if exists app_settings_salon_agenda_check;
alter table public.app_settings
  drop column if exists slot_interval_minutes,
  drop column if exists max_advance_days,
  drop column if exists cancellation_notice_minutes;

-- btree_gist não existia em produção antes desta migração (conferido em 19/12/2026).
drop extension if exists btree_gist;
