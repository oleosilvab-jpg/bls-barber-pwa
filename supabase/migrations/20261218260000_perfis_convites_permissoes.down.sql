drop function if exists public.search_public_organizations_v2(text, text);
drop function if exists public.get_my_organizations_v2();
drop function if exists public.register_organization_v2(text, text, text, text, text, boolean, jsonb);
drop function if exists public.set_account_kind_v1(uuid, text, boolean);
drop function if exists public.set_member_status_v1(uuid, text);
drop function if exists public.set_member_permissions_v1(uuid, jsonb);
drop function if exists public.list_team_v1(uuid);
drop function if exists public.revoke_invite_v1(uuid);
drop function if exists public.accept_invite_v1(text);
drop function if exists public.get_invite_v1(text);
drop function if exists public.create_invite_link_v1(uuid, text, text);
drop table if exists public.organization_service_areas;
drop table if exists public.organization_invites;
drop policy if exists "Barbers manage own availability" on public.availability;
drop policy if exists "Barbers manage own blocked dates" on public.blocked_dates;
create or replace function private.barber_can_manage(p_organization_id uuid, p_professional_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_own_professional_appointment(p_organization_id, p_professional_id)
     and coalesce((select s.barbers_manage_own_appointments from public.app_settings s
                   where s.organization_id = p_organization_id limit 1), true);
$$;
drop function if exists private.member_can(uuid, text);
drop function if exists private.my_permissions(uuid);
drop function if exists private.default_barber_permissions();
alter table public.organization_members drop column if exists permissions;
drop trigger if exists sync_account_kind on public.organizations;
drop function if exists private.sync_account_kind();
alter table public.organizations drop constraint if exists organizations_account_kind_check;
alter table public.organizations drop column if exists owner_attends;
alter table public.organizations drop column if exists account_kind;
