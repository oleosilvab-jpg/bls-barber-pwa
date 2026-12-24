-- Desfaz 20261222070000_importar_tudo. O que já foi importado continua (comandas, pacotes e produtos na Gestão,
-- agendamentos na agenda); só some o vínculo com a importação e as funções novas.
drop function if exists public.send_import_to_gestao_v1(uuid);
drop function if exists public.undo_import_v2(uuid);
drop function if exists public.import_rows_v2(uuid, jsonb);
drop function if exists public.start_import_v2(uuid, text, text, jsonb);
drop function if exists private.imp_sale_to_gestao(uuid, text, text);
drop function if exists private.imp_gestao_item(uuid, text);
drop function if exists private.imp_gestao_id(uuid, text, uuid);
drop function if exists private.imp_service(uuid, text);
drop function if exists private.imp_professional(uuid, text);
drop function if exists private.imp_client(uuid, text, text, text, boolean, uuid);
alter table public.imported_sales drop column if exists gestao_record_id;
drop index if exists public.appointments_import_idx;
alter table public.appointments drop column if exists import_id;
alter table public.data_imports drop column if exists options;
delete from public.data_imports where kind not in ('clients', 'services', 'sales');
alter table public.data_imports drop constraint if exists data_imports_kind_check;
alter table public.data_imports add constraint data_imports_kind_check check (kind in ('clients', 'services', 'sales'));
