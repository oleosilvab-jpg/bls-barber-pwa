drop trigger if exists guard_booking_notice on public.appointments;
drop function if exists private.guard_booking_notice();
drop function if exists public.get_booking_notice_v1(text);
-- A coluna min_booking_notice_minutes fica (sem apagar dados). Para remover: alter table public.app_settings drop column min_booking_notice_minutes;
-- Para voltar a trava de data passada, reaplique supabase/migrations/20261219170000_agenda_manual_clientes.sql.
