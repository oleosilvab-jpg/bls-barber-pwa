-- Desfaz 20261224010000_notificacoes_agendamentos.sql. Apaga os avisos e as leituras; os agendamentos não mudam.
drop trigger if exists notify_booking_request on public.appointments;
drop trigger if exists resolve_booking_request on public.appointments;
drop function if exists public.mark_booking_notifications_read_v1(uuid, uuid[]);
drop table if exists public.booking_notifications; -- sai também do tempo real
drop function if exists private.notify_booking_request();
