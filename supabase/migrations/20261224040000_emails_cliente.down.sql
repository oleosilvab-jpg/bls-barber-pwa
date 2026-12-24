-- Desfaz 20261224040000_emails_cliente.sql. Apaga a fila de e-mails; agendamentos e contas não mudam.
-- As extensões pg_net e pg_cron ficam: outras partes podem passar a usá-las.
select cron.unschedule(jobid) from cron.job where jobname = 'bls-emails-cliente';
drop trigger if exists queue_booking_request_email on public.appointments;
drop trigger if exists queue_booking_confirmed_email on public.appointments;
drop function if exists private.queue_booking_email();
drop function if exists public.request_welcome_email_v1();
drop function if exists public.claim_client_emails_v1(text);
drop function if exists public.finish_client_email_v1(text, uuid, text);
drop function if exists private.wake_email_sender();
drop table if exists private.email_queue;
delete from vault.secrets where name = 'bls_email_token';
