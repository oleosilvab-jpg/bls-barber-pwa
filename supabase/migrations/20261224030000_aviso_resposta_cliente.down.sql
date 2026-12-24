-- Desfaz 20261224030000_aviso_resposta_cliente.sql. Apaga os avisos dos clientes; os agendamentos não mudam.
drop trigger if exists notify_client_booking_answer on public.appointments;
drop table if exists public.client_booking_notices;
drop function if exists private.notify_client_booking_answer();
