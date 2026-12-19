-- DESFAZER da Fase 2 (20261218200000_fase2_aprovacao_e_barbeiro.sql)
-- Volta as funções ao corpo anterior; colunas novas são mantidas (não apagam dados) a menos que se rode o bloco final.

drop function if exists public.get_my_organizations_v1();
drop policy if exists "Barbers update own appointment status" on public.appointments;
drop trigger if exists guard_appointment_insert on public.appointments;
drop function if exists private.guard_appointment_insert();
drop function if exists public.admin_list_organizations_v2();
drop function if exists public.admin_set_organization_approval_v1(uuid, text);

-- Restaurar os corpos anteriores (cópia exata registrada em supabase/snapshots/20261218_antes_fase2.sql):
--   private.is_bls_public_org, private.guard_appointment_management,
--   public.get_public_booking_catalog, public.get_public_available_slots,
--   public.search_public_organizations, public.admin_set_organization_listing_v1
\ir ../snapshots/20261218_antes_fase2.sql

drop function if exists private.barber_can_manage(uuid, uuid);
drop function if exists private.is_own_professional_appointment(uuid, uuid);
drop function if exists private.is_org_bookable(uuid);

-- Opcional (remove colunas novas):
-- revoke insert (barbers_manage_own_appointments), update (barbers_manage_own_appointments) on public.app_settings from authenticated;
-- alter table public.app_settings drop column barbers_manage_own_appointments;
-- alter table public.organizations drop constraint organizations_approval_status_check;
-- alter table public.organizations drop column approved_by, drop column approved_at, drop column approval_status;
