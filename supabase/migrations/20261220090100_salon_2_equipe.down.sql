-- DESFAZER da migração 20261220090100_salon_2_equipe.
-- Recusa rodar se já houver membros, convites ou profissionais com os valores novos.
do $$ begin
  if exists (select 1 from public.organization_members where role = 'professional')
     or exists (select 1 from public.organization_invites where role = 'professional')
     or exists (select 1 from public.professionals where professional_type = 'professional') then
    raise exception 'Existem membros do Salon com papel professional. Remova-os antes de desfazer.';
  end if;
end $$;

drop policy if exists "Salon professionals read own clients" on public.clients;
drop policy if exists "Salon professionals read own appointments" on public.appointments;
drop function if exists private.my_professional_id(uuid);
drop function if exists private.salon_member_can(uuid, text);
drop function if exists private.salon_default_permissions();
drop trigger if exists guard_member_role_segment on public.professionals;
drop trigger if exists guard_member_role_segment on public.organization_invites;
drop trigger if exists guard_member_role_segment on public.organization_members;
drop function if exists private.guard_member_role_segment();

drop index if exists public.clients_registered_by_professional_idx;
alter table public.clients drop constraint if exists clients_registered_by_professional_fkey;
alter table public.clients drop column if exists registered_by_professional_id;
alter table public.professionals drop constraint if exists professionals_specialties_check;
alter table public.professionals drop column if exists specialties;

alter table public.professionals drop constraint professionals_professional_type_check;
alter table public.professionals add constraint professionals_professional_type_check
  CHECK ((professional_type = ANY (ARRAY['barber'::text, 'manager'::text])));
alter table public.organization_invites drop constraint organization_invites_role_check;
alter table public.organization_invites add constraint organization_invites_role_check
  CHECK ((role = 'barber'::text));
alter table public.organization_members drop constraint organization_members_role_check;
alter table public.organization_members add constraint organization_members_role_check
  CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'barber'::text])));
