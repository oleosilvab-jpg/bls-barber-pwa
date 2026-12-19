drop function if exists public.admin_get_organization_v2(uuid);
revoke update (address, phone) on public.organizations from authenticated;
-- As colunas ficam (sem apagar dados). Para remover de vez: alter table public.organizations drop column address, drop column phone;
