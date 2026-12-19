-- Desfaz 20261219180000_importar_dados (os clientes e serviços importados continuam; só perdem o vínculo com a importação).
drop function if exists public.undo_import_v1(uuid);
drop function if exists public.import_rows_v1(uuid, jsonb);
drop function if exists public.start_import_v1(uuid, text, text);
drop table if exists public.imported_sales;
alter table public.services drop column if exists import_id;
alter table public.clients drop column if exists import_id;
drop table if exists public.data_imports;
