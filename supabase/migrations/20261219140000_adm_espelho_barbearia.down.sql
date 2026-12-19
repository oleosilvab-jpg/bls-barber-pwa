-- Desfaz o espelho do ADM: volta as funções para private.is_org_manager e remove as políticas do admin BLS.
do $$
declare f record;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname, p.proname) in (('private','guard_appointment_management'), ('public','list_team_v1'),
      ('public','create_invite_link_v1'), ('public','revoke_invite_v1'), ('public','set_account_kind_v1'),
      ('public','set_member_permissions_v1'), ('public','set_member_status_v1'))
  loop
    execute replace(pg_get_functiondef(f.oid), 'private.can_manage_org(', 'private.is_org_manager(');
  end loop;
end $$;
drop function if exists public.admin_get_organization_v1(uuid);
drop policy if exists "BLS admin reads organizations" on public.organizations;
drop policy if exists "BLS admin updates organizations" on public.organizations;
drop policy if exists "BLS admin manages services" on public.services;
drop policy if exists "BLS admin manages availability" on public.availability;
drop policy if exists "BLS admin manages blocked dates" on public.blocked_dates;
drop policy if exists "BLS admin reads appointments" on public.appointments;
drop policy if exists "BLS admin updates appointment status" on public.appointments;
drop policy if exists "BLS admin reads professionals" on public.professionals;
drop policy if exists "BLS admin manages settings" on public.app_settings;
drop policy if exists "BLS admin reads branding" on public.organization_branding;
drop policy if exists "BLS admin manages areas" on public.organization_service_areas;
drop policy if exists "BLS admin reads subscriptions" on public.organization_subscriptions;
drop policy if exists "BLS admin reads clients" on public.clients;
drop function if exists private.can_manage_org(uuid);
