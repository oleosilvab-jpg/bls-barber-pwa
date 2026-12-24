-- E-mails para o cliente: cadastro, pedido de horário e confirmação.
-- O banco só anota o que precisa sair numa fila; quem envia é a função enviar-emails, com o Gmail da BLS.
-- Gravar na fila nunca impede o agendamento: se algo falhar aqui, a reserva e a confirmação continuam valendo.
-- Só pedidos feitos pelo próprio cliente no app geram e-mail. Agenda manual, encaixe, importação e Salon ficam de fora.
-- Aditiva: não altera tabelas nem funções existentes. Desfazer: 20261224040000_emails_cliente.down.sql
create extension if not exists pg_net;
create extension if not exists pg_cron;

create table if not exists private.email_queue (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('cadastro', 'pedido', 'confirmado')),
  user_id uuid not null references auth.users(id) on delete cascade,
  appointment_id uuid references public.appointments(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'skipped', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique nulls not distinct (kind, user_id, appointment_id) -- cada e-mail sai uma vez só
);
create index if not exists email_queue_pending_idx on private.email_queue (next_attempt_at) where status in ('pending', 'sending');
create index if not exists email_queue_user_idx on private.email_queue (user_id);
create index if not exists email_queue_appointment_idx on private.email_queue (appointment_id);
alter table private.email_queue enable row level security;
revoke all on private.email_queue from public, anon, authenticated;

-- Senha entre o banco e a função, sorteada aqui e guardada no cofre do Supabase. Ninguém precisa copiá-la.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'bls_email_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'bls_email_token', 'Autoriza a função enviar-emails');
  end if;
end $$;

-- Acorda a função. A chamada só sai depois que a transação é gravada.
create or replace function private.wake_email_sender()
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://hpvpbjzennemulfusphg.supabase.co/functions/v1/enviar-emails',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-bls-token', (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'bls_email_token')),
    timeout_milliseconds := 30000);
end $$;
revoke execute on function private.wake_email_sender() from public, anon, authenticated;

create or replace function private.queue_booking_email()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  begin
    select c.auth_user_id into v_user from public.clients c where c.id = new.client_id;
    if v_user is null then return null; end if;
    if tg_op = 'INSERT' then
      if v_user is distinct from auth.uid() then return null; end if; -- pedido feito pelo próprio cliente
      insert into private.email_queue (kind, user_id, appointment_id) values ('pedido', v_user, new.id) on conflict do nothing;
    else
      if not exists (select 1 from public.booking_notifications b where b.appointment_id = new.id) then return null; end if;
      insert into private.email_queue (kind, user_id, appointment_id) values ('confirmado', v_user, new.id) on conflict do nothing;
    end if;
    if found then perform private.wake_email_sender(); end if;
  exception when others then
    raise warning 'E-mail do agendamento não entrou na fila: %', sqlerrm;
  end;
  return null;
end $$;
revoke execute on function private.queue_booking_email() from public, anon, authenticated;

drop trigger if exists queue_booking_request_email on public.appointments;
create trigger queue_booking_request_email after insert on public.appointments
for each row when (new.status = 'pending' and new.visit_id is null) execute function private.queue_booking_email();
drop trigger if exists queue_booking_confirmed_email on public.appointments;
create trigger queue_booking_confirmed_email after update of status on public.appointments
for each row when (old.status = 'pending' and new.status = 'approved' and new.visit_id is null) execute function private.queue_booking_email();

-- E-mail de cadastro: o app do cliente chama ao abrir. Vale só para conta ativada nas últimas 24 h e que não é de equipe.
create or replace function public.request_welcome_email_v1()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  if not exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at > now() - interval '24 hours')
     or exists (select 1 from public.organization_members m where m.user_id = auth.uid()) then return; end if;
  insert into private.email_queue (kind, user_id) values ('cadastro', auth.uid()) on conflict do nothing;
  if found then perform private.wake_email_sender(); end if;
end $$;
revoke execute on function public.request_welcome_email_v1() from public, anon;
grant execute on function public.request_welcome_email_v1() to authenticated;

-- Entrega à função os e-mails da vez, já com os dados atuais. Dois envios ao mesmo tempo nunca pegam o mesmo e-mail.
create or replace function public.claim_client_emails_v1(p_token text)
returns table (id uuid, kind text, email text, client_name text, organization_name text, service_name text, professional_name text, starts_at timestamptz, timezone text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_ids uuid[];
begin
  if p_token is null or p_token is distinct from (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'bls_email_token') then
    raise exception 'Acesso negado.' using errcode = '42501';
  end if;
  -- A função caiu no meio do envio: não dá para saber se saiu, então não repete.
  update private.email_queue q set status = 'failed', last_error = 'Envio interrompido' where q.status = 'sending' and q.claimed_at < now() - interval '10 minutes';
  -- Perdeu o sentido: pedido já respondido, horário cancelado ou passado, ou e-mail parado há mais de um dia.
  update private.email_queue q set status = 'skipped' where q.status = 'pending' and (
    q.created_at < now() - interval '24 hours'
    or q.appointment_id is not null and not exists (select 1 from public.appointments a where a.id = q.appointment_id and a.starts_at > now()
      and a.status = case q.kind when 'pedido' then 'pending' else 'approved' end));
  with vez as (
    select q.id from private.email_queue q where q.status = 'pending' and q.next_attempt_at <= now()
    order by q.created_at limit 10 for update skip locked
  ), pegos as (
    update private.email_queue q set status = 'sending', claimed_at = now(), attempts = q.attempts + 1 from vez where q.id = vez.id returning q.id
  ) select array_agg(p.id) into v_ids from pegos p;
  return query
    select q.id, q.kind, u.email::text, coalesce(c.name, pr.full_name, ''), o.name,
      coalesce((select string_agg(i.value ->> 'name', ' + ') from jsonb_array_elements(case when jsonb_typeof(a.items) = 'array' then a.items end) i), s.name),
      p.display_name, a.starts_at, coalesce(st.timezone, 'America/Sao_Paulo')
    from private.email_queue q
    join auth.users u on u.id = q.user_id
    left join public.profiles pr on pr.id = q.user_id
    left join public.appointments a on a.id = q.appointment_id
    left join public.clients c on c.id = a.client_id
    left join public.organizations o on o.id = a.organization_id
    left join public.services s on s.id = a.service_id
    left join public.professionals p on p.id = a.professional_id
    left join public.app_settings st on st.organization_id = a.organization_id
    where q.id = any (v_ids) order by q.created_at;
end $$;
revoke execute on function public.claim_client_emails_v1(text) from public, anon, authenticated;
grant execute on function public.claim_client_emails_v1(text) to service_role;

-- Resultado de cada envio. Falhou: tenta de novo em 5, 10, 15 e 20 minutos, e depois desiste.
create or replace function public.finish_client_email_v1(p_token text, p_id uuid, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null or p_token is distinct from (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'bls_email_token') then
    raise exception 'Acesso negado.' using errcode = '42501';
  end if;
  update private.email_queue q set
    status = case when p_error is null then 'sent' when q.attempts >= 5 then 'failed' else 'pending' end,
    sent_at = case when p_error is null then now() end,
    last_error = left(p_error, 300),
    next_attempt_at = now() + make_interval(mins => 5 * q.attempts)
  where q.id = p_id and q.status = 'sending';
end $$;
revoke execute on function public.finish_client_email_v1(text, uuid, text) from public, anon, authenticated;
grant execute on function public.finish_client_email_v1(text, uuid, text) to service_role;

-- A cada 5 minutos, só acorda a função se houver e-mail esperando.
select cron.schedule('bls-emails-cliente', '*/5 * * * *',
  $$select private.wake_email_sender() where exists (select 1 from private.email_queue where status in ('pending', 'sending') and next_attempt_at <= now())$$);
