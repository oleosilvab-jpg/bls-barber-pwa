-- Central de notificações: um aviso por pedido de agendamento feito pelo cliente no app.
-- O aviso guarda só a ligação com o agendamento e quem já leu. Cliente, serviço, data, horário e situação continuam
-- vindo de public.appointments, com as permissões que já valem lá.
-- Nasce na mesma transação do agendamento: se a reserva não for gravada, o aviso também não é.
-- Agendamento manual, encaixe e importação entram já confirmados e não avisam. Atendimentos do Salon (visit_id) ficam de fora.
-- Aditiva: não altera tabelas nem funções existentes. Desfazer: 20261224010000_notificacoes_agendamentos.down.sql

create table if not exists public.booking_notifications (
  appointment_id uuid primary key references public.appointments(id) on delete cascade, -- um aviso por agendamento
  organization_id uuid not null references public.organizations(id) on delete cascade,
  professional_id uuid not null references public.professionals(id) on delete cascade,
  read_by uuid[] not null default '{}',  -- cada pessoa da equipe tem a própria leitura
  resolved_at timestamptz,               -- pedido já aprovado, recusado ou cancelado: sai do contador de todos
  created_at timestamptz not null default now()
);
create index if not exists booking_notifications_org_idx on public.booking_notifications (organization_id, created_at desc);
create index if not exists booking_notifications_professional_idx on public.booking_notifications (professional_id);

-- Dono e gestor veem os avisos da barbearia; o barbeiro, só os da própria agenda.
alter table public.booking_notifications enable row level security;
revoke all on public.booking_notifications from public, anon, authenticated;
grant select on public.booking_notifications to authenticated;
drop policy if exists "Team reads booking notifications" on public.booking_notifications;
create policy "Team reads booking notifications" on public.booking_notifications for select to authenticated
  using (private.is_org_manager(organization_id) or private.is_own_professional_appointment(organization_id, professional_id));

create or replace function private.notify_booking_request()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.booking_notifications (appointment_id, organization_id, professional_id)
    values (new.id, new.organization_id, new.professional_id) on conflict do nothing;
  else
    update public.booking_notifications set resolved_at = now() where appointment_id = new.id and resolved_at is null;
  end if;
  return null;
end $$;
revoke execute on function private.notify_booking_request() from public, anon, authenticated;

drop trigger if exists notify_booking_request on public.appointments;
create trigger notify_booking_request after insert on public.appointments
for each row when (new.status = 'pending' and new.visit_id is null) execute function private.notify_booking_request();
drop trigger if exists resolve_booking_request on public.appointments;
create trigger resolve_booking_request after update of status on public.appointments
for each row when (old.status = 'pending' and new.status <> 'pending') execute function private.notify_booking_request();

-- Marca como lido só para quem chamou. Sem lista, marca todos os que a pessoa pode ver nesta barbearia.
create or replace function public.mark_booking_notifications_read_v1(p_organization_id uuid, p_appointment_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  update public.booking_notifications b set read_by = b.read_by || auth.uid()
   where b.organization_id = p_organization_id
     and (p_appointment_ids is null or b.appointment_id = any (p_appointment_ids))
     and not (auth.uid() = any (b.read_by))
     and (private.is_org_manager(b.organization_id) or private.is_own_professional_appointment(b.organization_id, b.professional_id));
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.mark_booking_notifications_read_v1(uuid, uuid[]) from public, anon;
grant execute on function public.mark_booking_notifications_read_v1(uuid, uuid[]) to authenticated;

-- Histórico: pedidos que os clientes já fizeram pelo app antes desta versão.
insert into public.booking_notifications (appointment_id, organization_id, professional_id, resolved_at, created_at)
select a.id, a.organization_id, a.professional_id, case when a.status <> 'pending' then now() end, a.created_at
from public.appointments a
where a.visit_id is null and (a.status = 'pending' or exists (select 1 from private.booking_idempotency i where i.appointment_id = a.id))
on conflict do nothing;

-- Tempo real: o Supabase entrega cada mudança só para quem a política acima deixa ler.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'booking_notifications') then
    alter publication supabase_realtime add table public.booking_notifications;
  end if;
end $$;
