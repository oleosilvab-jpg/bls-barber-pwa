-- Aviso para o cliente: a barbearia confirmou, recusou ou cancelou o horário que ele pediu pelo app.
-- Um aviso por agendamento; se a situação muda de novo, o mesmo aviso volta como não lido.
-- Fica fora de booking_notifications porque lá estão as leituras da equipe, que o cliente não pode ver.
-- Só vale para pedidos feitos no app (os que têm aviso em booking_notifications). Horário que a equipe marca na mão não avisa.
-- Depende de 20261224010000_notificacoes_agendamentos. Aditiva. Desfazer: 20261224030000_aviso_resposta_cliente.down.sql

create table if not exists public.client_booking_notices (
  appointment_id uuid primary key references public.appointments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('approved', 'rejected', 'cancelled')),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists client_booking_notices_unread_idx on public.client_booking_notices (user_id) where read_at is null;

-- O cliente vê só os próprios avisos e só pode marcar como lido.
alter table public.client_booking_notices enable row level security;
revoke all on public.client_booking_notices from public, anon, authenticated;
grant select, update (read_at) on public.client_booking_notices to authenticated;
create policy "Client reads own booking notices" on public.client_booking_notices for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Client marks own booking notices" on public.client_booking_notices for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create or replace function private.notify_client_booking_answer()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.client_booking_notices (appointment_id, user_id, status)
  select new.id, c.auth_user_id, new.status
    from public.clients c
   where c.id = new.client_id and c.auth_user_id is not null
     and exists (select 1 from public.booking_notifications b where b.appointment_id = new.id)
  on conflict (appointment_id) do update set status = excluded.status, created_at = now(), read_at = null;
  return null;
end $$;
revoke execute on function private.notify_client_booking_answer() from public, anon, authenticated;

-- Reabrir comanda (concluído volta a confirmado) e linha juntada em outra comanda (items = []) não avisam.
create trigger notify_client_booking_answer after update of status on public.appointments
for each row when (old.status in ('pending', 'approved') and new.status is distinct from old.status
  and new.status in ('approved', 'rejected', 'cancelled') and new.items is distinct from '[]'::jsonb)
execute function private.notify_client_booking_answer();

alter publication supabase_realtime add table public.client_booking_notices;
