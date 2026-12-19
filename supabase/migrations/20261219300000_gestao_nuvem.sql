-- Gestão salva no Supabase: cada registro da Gestão (cliente, comanda, despesa, agenda da gestão, config...)
-- é uma linha identificada por (barbearia, entidade, id). Atualiza sempre pelo ID, nunca cria duplicado,
-- não permite apagar e guarda cada versão anterior no histórico (auditoria).
create table if not exists public.mgmt_records (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  entity text not null check (entity ~ '^[a-zA-Z]{2,40}$'),
  record_id text not null check (length(record_id) between 1 and 120),
  data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (organization_id, entity, record_id)
);
create index if not exists mgmt_records_org_updated on public.mgmt_records (organization_id, updated_at);

create table if not exists private.mgmt_records_history (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  entity text not null,
  record_id text not null,
  data jsonb not null,
  changed_at timestamptz not null default now(),
  changed_by uuid
);
create index if not exists mgmt_records_history_rec on private.mgmt_records_history (organization_id, entity, record_id, changed_at);

create or replace function private.mgmt_records_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.organization_id <> old.organization_id or new.entity <> old.entity or new.record_id <> old.record_id then
      raise exception 'Não é permitido mudar a barbearia ou o ID de um registro.';
    end if;
    if new.data is not distinct from old.data then return null; end if; -- nada mudou: não grava
    insert into private.mgmt_records_history (organization_id, entity, record_id, data, changed_at, changed_by)
    values (old.organization_id, old.entity, old.record_id, old.data, old.updated_at, old.updated_by);
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

drop trigger if exists mgmt_records_touch on public.mgmt_records;
create trigger mgmt_records_touch before insert or update on public.mgmt_records
for each row execute function private.mgmt_records_touch();

alter table public.mgmt_records enable row level security;
revoke all on public.mgmt_records from anon, authenticated;
grant select, insert, update on public.mgmt_records to authenticated;
revoke all on private.mgmt_records_history from anon, authenticated;

drop policy if exists "Managers read gestão" on public.mgmt_records;
create policy "Managers read gestão" on public.mgmt_records for select to authenticated
  using ((select private.can_manage_org(organization_id)));
drop policy if exists "Managers insert gestão" on public.mgmt_records;
create policy "Managers insert gestão" on public.mgmt_records for insert to authenticated
  with check ((select private.can_manage_org(organization_id)));
drop policy if exists "Managers update gestão" on public.mgmt_records;
create policy "Managers update gestão" on public.mgmt_records for update to authenticated
  using ((select private.can_manage_org(organization_id)))
  with check ((select private.can_manage_org(organization_id)));
