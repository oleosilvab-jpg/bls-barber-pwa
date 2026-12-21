-- Desfaz 20261220090600_bls_identidade_produto.sql (os vínculos são derivados das empresas; nada de cliente é apagado)
drop trigger if exists rebind_org_product on public.organizations;
drop trigger if exists guard_member_product on public.organization_members;
drop function if exists public.get_my_product_v1();
drop function if exists private.rebind_org_product();
drop function if exists private.guard_member_product();
drop function if exists private.bind_account_product(uuid, uuid, text);
drop function if exists private.is_bls_staff_user(uuid);
drop function if exists private.product_label(text);
drop function if exists private.org_product(uuid);
drop table if exists private.account_products;
