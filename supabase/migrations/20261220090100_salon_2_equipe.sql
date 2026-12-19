-- BLS Salon PRO | Migração 2 de 5: equipe, papéis e permissões do Salon.
-- ADITIVO. Nenhum papel existente é convertido: 'owner', 'admin' e 'barber' continuam exatamente como estão.
-- O Salon ganha o papel 'professional'. As políticas atuais do Barber NÃO são alteradas: o acesso do
-- profissional de salão vem de políticas NOVAS (permissivas), que só valem para role = 'professional'.
-- Desfazer: 20261220090100_salon_2_equipe.down.sql

-- 1) Novos valores permitidos (amplia as listas; nenhum valor antigo deixa de valer)
alter table public.organization_members drop constraint organization_members_role_check;
alter table public.organization_members add constraint organization_members_role_check
  check (role in ('owner', 'admin', 'barber', 'professional'));

alter table public.organization_invites drop constraint organization_invites_role_check;
alter table public.organization_invites add constraint organization_invites_role_check
  check (role in ('barber', 'professional'));

alter table public.professionals drop constraint professionals_professional_type_check;
alter table public.professionals add constraint professionals_professional_type_check
  check (professional_type in ('barber', 'manager', 'professional'));

alter table public.professionals
  add column if not exists specialties text[] not null default '{}';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'professionals_specialties_check') then
    alter table public.professionals add constraint professionals_specialties_check
      check (cardinality(specialties) <= 20);
  end if;
end $$;

-- Cliente cadastrado por um profissional (para "meus clientes" no painel do profissional do Salon)
alter table public.clients add column if not exists registered_by_professional_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'clients_registered_by_professional_fkey') then
    alter table public.clients add constraint clients_registered_by_professional_fkey
      foreign key (registered_by_professional_id, organization_id)
      references public.professionals (id, organization_id) on delete set null (registered_by_professional_id);
  end if;
end $$;
create index if not exists clients_registered_by_professional_idx
  on public.clients (organization_id, registered_by_professional_id) where registered_by_professional_id is not null;

-- 2) Papel certo para cada produto: 'barber' só em barbearia, 'professional' só em salão.
--    Impede, por exemplo, que um convite do Salon aceito pelo app do Barber crie um 'barber' dentro de um salão.
create or replace function private.guard_member_role_segment()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_segment text;
begin
  select o.segment into v_segment from public.organizations o where o.id = new.organization_id;
  if tg_table_name = 'professionals' then
    if (new.professional_type = 'barber' and v_segment = 'salon')
       or (new.professional_type = 'professional' and v_segment = 'barber') then
      raise exception 'Tipo de profissional incompatível com o estabelecimento.' using errcode = '23514';
    end if;
  elsif (new.role = 'barber' and v_segment = 'salon')
     or (new.role = 'professional' and v_segment = 'barber') then
    raise exception 'Papel incompatível com o estabelecimento.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.guard_member_role_segment() from public, anon, authenticated;

drop trigger if exists guard_member_role_segment on public.organization_members;
create trigger guard_member_role_segment before insert or update of role, organization_id on public.organization_members
  for each row execute function private.guard_member_role_segment();
drop trigger if exists guard_member_role_segment on public.organization_invites;
create trigger guard_member_role_segment before insert or update of role, organization_id on public.organization_invites
  for each row execute function private.guard_member_role_segment();
drop trigger if exists guard_member_role_segment on public.professionals;
create trigger guard_member_role_segment before insert or update of professional_type, organization_id on public.professionals
  for each row execute function private.guard_member_role_segment();

-- 3) Permissões do profissional de salão.
--    As chaves do Barber (default_barber_permissions) continuam valendo para os dois produtos, porque
--    private.my_permissions trata qualquer papel que não seja owner/admin da mesma forma.
--    As chaves exclusivas do Salon ficam aqui e são lidas por private.salon_member_can.
create or replace function private.salon_default_permissions()
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'manage_own_appointments', true, 'block_own_hours', true, 'edit_own_hours', false,
    'view_clients', true, 'manage_own_clients', true, 'view_own_reports', true,
    'view_own_commissions', true, 'view_own_sales', true);
$$;

create or replace function private.salon_member_can(p_organization_id uuid, p_permission text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select case
      when m.role in ('owner', 'admin') then true
      when m.role = 'professional' then coalesce((
        (private.salon_default_permissions()
         || (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(m.permissions) e(k, v)
              where private.salon_default_permissions() ? k and jsonb_typeof(v) = 'boolean')) ->> p_permission)::boolean, false)
      else false end
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_organization_id and m.user_id = auth.uid()
      and m.status = 'active' and o.status = 'active' and o.segment = 'salon'
    limit 1), false);
$$;
revoke execute on function private.salon_default_permissions() from public, anon;
revoke execute on function private.salon_member_can(uuid, text) from public, anon;
grant execute on function private.salon_default_permissions() to authenticated;
grant execute on function private.salon_member_can(uuid, text) to authenticated;

-- Id do profissional ligado à conta logada nesta organização (ou null).
create or replace function private.my_professional_id(p_organization_id uuid)
returns uuid language sql stable security definer set search_path = ''
as $$
  select p.id from public.professionals p
  join public.organization_members m on m.organization_id = p.organization_id and m.user_id = p.user_id
  where p.organization_id = p_organization_id and p.user_id = auth.uid() and p.active and m.status = 'active'
  limit 1;
$$;
revoke execute on function private.my_professional_id(uuid) from public, anon;
grant execute on function private.my_professional_id(uuid) to authenticated;

-- 4) Políticas NOVAS para o profissional de salão (as do Barber ficam intactas).
drop policy if exists "Salon professionals read own appointments" on public.appointments;
create policy "Salon professionals read own appointments" on public.appointments
  for select to authenticated
  using (exists (
    select 1 from public.organization_members m
    join public.professionals p on p.organization_id = m.organization_id and p.user_id = m.user_id
    where m.organization_id = appointments.organization_id and m.user_id = (select auth.uid())
      and m.status = 'active' and m.role = 'professional'
      and p.id = appointments.professional_id and p.active = true));

drop policy if exists "Salon professionals read own clients" on public.clients;
create policy "Salon professionals read own clients" on public.clients
  for select to authenticated
  using (exists (
    select 1 from public.organization_members m
    join public.professionals p on p.organization_id = m.organization_id and p.user_id = m.user_id
    where m.organization_id = clients.organization_id and m.user_id = (select auth.uid())
      and m.status = 'active' and m.role = 'professional' and p.active = true
      and (exists (select 1 from public.appointments a
                    where a.organization_id = p.organization_id and a.professional_id = p.id and a.client_id = clients.id)
           or (clients.registered_by_professional_id = p.id
               and private.salon_member_can(clients.organization_id, 'manage_own_clients')))));
