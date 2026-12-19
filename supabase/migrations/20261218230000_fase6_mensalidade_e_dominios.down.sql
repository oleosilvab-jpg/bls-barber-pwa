-- DESFAZER da Fase 6
drop function if exists public.resolve_organization_host_v1(text);
drop function if exists public.admin_set_organization_domain_v1(uuid, text, text, boolean);
drop function if exists public.admin_list_organizations_v4();
drop function if exists public.admin_renew_subscription_v1(uuid, int);
drop function if exists public.get_my_subscription_v1(uuid);
drop function if exists public.request_access_renewal_v1(uuid, text);
-- org_has_feature e create_default_subscription: recriar pela versão da Fase 4
-- drop function private.org_access_active(uuid);
-- Opcional (apaga dados): drop table public.organization_domains; drop table public.organization_access_requests;
