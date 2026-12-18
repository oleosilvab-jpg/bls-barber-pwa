-- Atenção: apaga o histórico de pagamentos. Exporte a planilha antes.
drop function if exists public.admin_finance_overview_v1();
drop function if exists public.admin_list_payments_v1(uuid);
drop function if exists public.admin_void_payment_v1(uuid);
drop function if exists public.admin_record_payment_v1(uuid, integer, text, date, integer, text);
drop function if exists public.admin_set_plan_price_v1(text, integer);
drop table if exists public.subscription_payments;
alter table public.plans drop column if exists price_cents;
