-- Desfaz o rascunho gestao_e_sheets.sql (apaga as tabelas da gestão e a fila do Sheets).
-- ATENÇÃO: apaga os dados de gestão. Exportar antes, se já houver dados reais.
-- select cron.unschedule('sheets-sync');
drop function if exists public.mgmt_sync_status_v1(uuid), public.sheets_connection_status_v1(uuid), public.sheets_save_connection_v1(uuid,uuid,text,text,text), public.sheets_get_connection_v1(uuid), public.sheets_set_connection_state_v1(uuid,text,text,boolean), public.sheets_claim_batch_v1(int), public.sheets_finish_v1(bigint,boolean,text), public.sheets_enqueue_all_v1(uuid);
drop function if exists private.sheets_claim_batch(int);
drop function if exists private.sheets_finish(bigint, boolean, text);
drop table if exists public.mgmt_stock_moves, public.mgmt_stock_products, public.mgmt_package_uses,
  public.mgmt_order_items, public.mgmt_goals, public.mgmt_cash_days, public.mgmt_expenses,
  public.mgmt_client_balance_moves cascade;
alter table if exists public.mgmt_orders drop constraint if exists mgmt_orders_package_id_organization_id_fkey;
drop table if exists public.mgmt_packages, public.mgmt_orders, public.mgmt_items, public.mgmt_professional_rates, public.mgmt_settings cascade;
drop table if exists private.sheets_outbox, private.sheets_connections, private.mgmt_audit;
drop function if exists private.mgmt_track(), private.mgmt_touch_order(), private.mgmt_guard_cash(), private.mgmt_cash_is_closed(uuid, date), private.my_professional_id(uuid);
