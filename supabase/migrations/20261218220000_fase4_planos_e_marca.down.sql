-- DESFAZER da Fase 4 (não apaga logotipos enviados; o bucket fica)
drop function if exists public.admin_list_organizations_v3();
-- get_public_booking_catalog: recriar pela versão da Fase 2 (sem a chave branding)
drop policy if exists "Org managers upload logo" on storage.objects;
drop policy if exists "Org managers update logo" on storage.objects;
drop policy if exists "Org managers delete logo" on storage.objects;
drop function if exists private.can_manage_org_logo(text);
drop trigger if exists create_default_subscription on public.organizations;
drop function if exists private.create_default_subscription();
drop function if exists public.admin_set_organization_plan_v1(uuid, text, text);
-- Opcional (apaga dados de plano/marca): drop table public.organization_branding; drop table public.organization_subscriptions; drop table public.plans; drop function private.org_has_feature(uuid, text);
