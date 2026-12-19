drop function if exists public.get_my_price_v1(uuid);
drop function if exists public.admin_finance_overview_v2();
drop function if exists public.admin_set_price_tier_v1(text, integer);
drop function if exists private.org_price(uuid);
drop table if exists public.price_tiers;
-- O preço do White Label (plans.price_cents) fica; zere pelo Financeiro se quiser.
